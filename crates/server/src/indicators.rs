//! The values of indicators for candles that the browser shows. With a session they come only from minutes that have
//! ended by its `now`, cut off by `tv_sim::visible` before anything is worked out.

use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, Mutex, PoisonError},
};

use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::get,
};
use chrono::NaiveTime;
use chrono_tz::Tz;
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Map, Value, json};
use tv_core::{Checkpoints, Drawn, Study, Symbol, Timeframe, hours, moments};

use crate::api::{self, FAR_FUTURE, MOST, Prices, Reply};

const MOST_ASKED: usize = 50;
const MOST_LENGTH: u64 = 500;
const MOST_WIDTH: f64 = 50.0;

struct Indicators {
    prices: Prices,
    archive: Arc<crate::archive::Archive>,
    /// For each of the symbols, in the same order.
    notes: Vec<Checkpoints>,
    db: Mutex<Connection>,
}

/// One of the things that can be asked for.
enum Asked {
    Study(Study),
    Hours(Tz, NaiveTime, NaiveTime),
    Moment(Tz, NaiveTime),
}

pub fn router(file: &Path, prices: Prices, archive: Arc<crate::archive::Archive>) -> Result<Router, String> {
    let db = Connection::open(file).map_err(|e| format!("can't use {}: {e}", file.display()))?;
    let app = Arc::new(Indicators {
        notes: prices.iter().map(|_| Checkpoints::default()).collect(),
        prices,
        archive,
        db: Mutex::new(db),
    });
    let find = async |State(app): State<Arc<Indicators>>, Query(query): Query<HashMap<String, String>>| -> Reply {
        app.find(&query).map(Json).map_err(|(status, text)| (status, Json(json!({ "error": text }))))
    };
    Ok(Router::new().route("/api/indicators", get(find)).with_state(app))
}

impl Indicators {
    /// `?symbol&tf&from&until&ask=[...]`: for the candles from the one with `from` to the one with `until` in it.
    /// See `read` for what can be asked. `times` are the starts of those candles, and `results` has for each question
    /// a list as long as that with a list of values, or the boxes `[start, first, last, high, low]`, or times.
    /// With `candles=heikin` the values are of Heikin Ashi candles. Boxes always show real prices.
    fn find(&self, query: &HashMap<String, String>) -> Result<Value, (StatusCode, String)> {
        let wrong = |text: String| (StatusCode::BAD_REQUEST, text);
        api::known_only(query.keys(), &["symbol", "tf", "from", "until", "session", "ask", "candles"])
            .map_err(wrong)?;
        let drawn = match query.get("candles").map(String::as_str) {
            None => Drawn::Real,
            Some("heikin") => Drawn::Heikin,
            Some(other) => return Err(wrong(format!("\"candles\" can only be heikin, not \"{other}\"."))),
        };
        let needed = |name| api::needed(query, name).map_err(wrong);
        let name = needed("symbol")?;
        let source = match query.get("session").and_then(|s| s.parse().ok()) {
            Some(id) => {
                self.archive.prices(&self.db.lock().unwrap_or_else(PoisonError::into_inner), id, name).map_err(wrong)?
            }
            None => self.prices.clone(),
        };
        let (symbol, minutes) = api::find_symbol(&source, name).map_err(wrong)?;
        let tf: Timeframe = needed("tf")?.parse().map_err(wrong)?;
        let [from, until] = ["from", "until"].map(|name| {
            needed(name)?;
            api::time(query, name).map(Option::unwrap_or_default).map_err(wrong)
        });
        let (from, until) = (from?, until?);
        let asked = serde_json::from_str::<Vec<Value>>(needed("ask")?).ok().filter(|list| list.len() <= MOST_ASKED);
        let asked =
            asked.ok_or_else(|| wrong(format!("\"ask\" must be a list of at most {MOST_ASKED} indicators.")))?;
        let asked = asked.iter().map(read).collect::<Result<Vec<_>, _>>().map_err(wrong)?;

        let now = query.get("session").map(|id| self.now(id)).transpose()?;
        let minutes = tv_sim::visible(minutes, now.unwrap_or(FAR_FUTURE as u32));
        let page = tv_core::candles(minutes, tf, Some(until.saturating_add(1)), from.checked_sub(1), MOST + 1);
        if page.candles.len() > MOST {
            return Err(wrong(format!("Ask for at most {MOST} candles at once.")));
        }
        let list: Vec<_> = asked.iter().filter_map(|a| if let Asked::Study(s) = a { Some(*s) } else { None }).collect();
        let which = self.prices.iter().position(|(s, _)| s.id == symbol.id).unwrap_or_default();
        let temporary;
        let checkpoints = if Arc::ptr_eq(&source, &self.prices) {
            &self.notes[which]
        } else {
            temporary = Checkpoints::default();
            &temporary
        };
        let (times, values) = checkpoints.studies(minutes, tf, drawn, &list, from, until);
        let mut values = values.into_iter();
        let price = |points: i64| symbol.middle(points);
        let results: Vec<Value> = asked
            .iter()
            .map(|a| match *a {
                Asked::Study(study) => numbers(symbol, study, &values.next().unwrap_or_default()),
                Asked::Hours(zone, start, end) => hours(minutes, tf, zone, (start, end), from, until)
                    .iter()
                    .map(|h| json!([h.start, h.first, h.last, price(h.high), price(h.low)]))
                    .collect(),
                Asked::Moment(zone, at) => json!(moments(minutes, tf, zone, at, from, until)),
            })
            .collect();
        Ok(json!({ "times": times, "results": results, "now": now }))
    }

    fn now(&self, session: &str) -> Result<u32, (StatusCode, String)> {
        let missing = || (StatusCode::BAD_REQUEST, format!("There is no session \"{session}\"."));
        let id: i64 = session.parse().map_err(|_| missing())?;
        let db = self.db.lock().unwrap_or_else(PoisonError::into_inner);
        let found = db.query_row("SELECT now FROM sessions WHERE id = ?1", [id], |row| row.get(0)).optional();
        let failed = |e| (StatusCode::INTERNAL_SERVER_ERROR, format!("The saved sessions can't be read: {e}"));
        found.map_err(failed)?.ok_or_else(missing)
    }
}

/// Points become prices. Rounded far below what anybody can see, so the last digits of a sum never show.
fn numbers(symbol: &Symbol, study: Study, rows: &[Vec<Option<f64>>]) -> Value {
    let size = if matches!(study, Study::Rsi(_)) { 1.0 } else { 1.0 / (2 * 10i64.pow(symbol.decimals)) as f64 };
    let number = |v: &Option<f64>| v.map(|v| (v * size * 1e8).round() / 1e8);
    rows.iter().map(|row| row.iter().map(number).collect::<Value>()).collect()
}

/// `{kind: "ema" | "sma" | "rsi" | "atr", length}`, `{kind: "macd", fast, slow, signal}`,
/// `{kind: "bollinger", length, width}`, `{kind: "vwap"}`, `{kind: "previous"}`,
/// `{kind: "hours", zone, start: "08:00", end: "14:00"}` or `{kind: "moment", zone, at: "07:00"}`.
fn read(asked: &Value) -> Result<Asked, String> {
    let asked = asked.as_object().ok_or("Every indicator must be an object.")?;
    let kind = text(asked, "kind")?;
    let known: &[&str] = match kind {
        "ema" | "sma" | "rsi" | "atr" => &["kind", "length"],
        "macd" => &["kind", "fast", "slow", "signal"],
        "bollinger" => &["kind", "length", "width"],
        "vwap" | "previous" => &["kind"],
        "hours" => &["kind", "zone", "start", "end"],
        "moment" => &["kind", "zone", "at"],
        _ => return Err(format!("Unknown indicator \"{kind}\".")),
    };
    api::known_only(asked.keys(), known)?;
    Ok(match kind {
        "ema" => Asked::Study(Study::Ema(length(asked, "length")?)),
        "sma" => Asked::Study(Study::Sma(length(asked, "length")?)),
        "rsi" => Asked::Study(Study::Rsi(length(asked, "length")?)),
        "atr" => Asked::Study(Study::Atr(length(asked, "length")?)),
        "macd" => {
            let [fast, slow, signal] = ["fast", "slow", "signal"].map(|name| length(asked, name));
            Asked::Study(Study::Macd { fast: fast?, slow: slow?, signal: signal? })
        }
        "bollinger" => {
            let width = asked.get("width").and_then(Value::as_f64).filter(|w| *w > 0.0 && *w <= MOST_WIDTH);
            let width = width.ok_or_else(|| format!("\"width\" must be more than 0 and at most {MOST_WIDTH}."))?;
            Asked::Study(Study::Bollinger { length: length(asked, "length")?, width })
        }
        "vwap" => Asked::Study(Study::Vwap),
        "previous" => Asked::Study(Study::Previous),
        "hours" => Asked::Hours(zone(asked)?, clock(asked, "start")?, clock(asked, "end")?),
        _ => Asked::Moment(zone(asked)?, clock(asked, "at")?),
    })
}

fn text<'a>(asked: &'a Map<String, Value>, name: &str) -> Result<&'a str, String> {
    asked.get(name).and_then(Value::as_str).ok_or_else(|| format!("\"{name}\" must be a text."))
}

fn length(asked: &Map<String, Value>, name: &str) -> Result<usize, String> {
    let length = asked.get(name).and_then(Value::as_u64).filter(|n| (1..=MOST_LENGTH).contains(n));
    length.map(|n| n as usize).ok_or_else(|| format!("\"{name}\" must be a whole number from 1 to {MOST_LENGTH}."))
}

fn zone(asked: &Map<String, Value>) -> Result<Tz, String> {
    let name = text(asked, "zone")?;
    name.parse().map_err(|_| format!("Unknown timezone \"{name}\"."))
}

fn clock(asked: &Map<String, Value>, name: &str) -> Result<NaiveTime, String> {
    let text = text(asked, name)?;
    NaiveTime::parse_from_str(text, "%H:%M")
        .map_err(|_| format!("\"{name}\" must be a time like 08:00, not \"{text}\"."))
}
