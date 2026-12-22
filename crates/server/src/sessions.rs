//! Replay sessions: saved in `data/app.db`, moved by the clock in `tv_sim`.
//! Prices leave this file only through `tv_sim`, which cuts them off at the session's `now`.

use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use axum::{
    Json, Router,
    extract::{Path as UrlPath, Query, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, post},
};
use chrono::NaiveTime;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::{Map, Value, json};
use tv_core::{Minute, Symbol, Timeframe};

use crate::api::{self, FAR_FUTURE, MOST, Prices, Reply};

const TABLES: &str = "
CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    symbol TEXT NOT NULL,
    start INTEGER NOT NULL,
    now INTEGER NOT NULL,
    balance REAL NOT NULL,
    commission REAL NOT NULL,
    slippage REAL NOT NULL
) STRICT;";

/// The furthest a jump to a price looks, ten years.
const MOST_DAYS: u64 = 3660;

pub struct Sessions {
    prices: Prices,
    db: Mutex<Connection>,
}

struct Session {
    id: i64,
    name: String,
    symbol: String,
    /// `now` when the session was made.
    start: u32,
    now: u32,
    balance: f64,
    commission: f64,
    slippage: f64,
}

/// What went wrong: a mistake in the question (400), or the file with saved work failing (500).
struct Problem(StatusCode, String);

impl From<String> for Problem {
    fn from(text: String) -> Problem {
        Problem(StatusCode::BAD_REQUEST, text)
    }
}

impl From<rusqlite::Error> for Problem {
    fn from(e: rusqlite::Error) -> Problem {
        Problem(StatusCode::INTERNAL_SERVER_ERROR, format!("The saved sessions can't be read or written: {e}"))
    }
}

fn reply(result: Result<Value, Problem>) -> Reply {
    result.map(Json).map_err(|Problem(status, text)| (status, Json(json!({ "error": text }))))
}

pub fn router(sessions: Sessions) -> Router {
    type App = State<Arc<Sessions>>;
    type Body = Result<Json<Value>, JsonRejection>;
    type Asked = Query<HashMap<String, String>>;

    let list = async |State(app): App| reply(app.list());
    let create = async |State(app): App, body: Body| reply(app.create(body));
    let open = async |State(app): App, UrlPath(id): UrlPath<String>| reply(app.show(&id));
    let delete = async |State(app): App, UrlPath(id): UrlPath<String>| reply(app.delete(&id));
    let candles =
        async |State(app): App, UrlPath(id): UrlPath<String>, Query(query): Asked| reply(app.candles(&id, &query));
    let go = async |State(app): App, UrlPath(id): UrlPath<String>, body: Body| reply(app.go(&id, body));
    Router::new()
        .route("/api/sessions", get(list).post(create))
        .route("/api/sessions/{id}", get(open).delete(delete))
        .route("/api/sessions/{id}/candles", get(candles))
        .route("/api/sessions/{id}/move", post(go))
        .with_state(Arc::new(sessions))
}

impl Sessions {
    pub fn open(file: &Path, prices: Prices) -> Result<Sessions, String> {
        let db = Connection::open(file)
            .and_then(|db| db.execute_batch(TABLES).map(|()| db))
            .map_err(|e| format!("can't use {}: {e}", file.display()))?;
        Ok(Sessions { prices, db: Mutex::new(db) })
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn prices(&self, symbol: &str) -> Result<&(Symbol, Vec<Minute>), String> {
        api::find_symbol(&self.prices, symbol)
    }

    /// Newest first.
    fn list(&self) -> Result<Value, Problem> {
        let db = self.db();
        let mut query = db.prepare("SELECT * FROM sessions ORDER BY id DESC")?;
        let list = query.query_map([], |row| Session::read(row).map(|s| s.json()))?.collect::<Result<_, _>>()?;
        Ok(Value::Array(list))
    }

    fn create(&self, body: Result<Json<Value>, JsonRejection>) -> Result<Value, Problem> {
        let body = object(body)?;
        api::known_only(body.keys(), &["name", "symbol", "start", "balance", "commission", "slippage"])?;
        let name = needed_text(&body, "name")?.trim();
        if name.is_empty() {
            return Err("Give the session a name.".to_string().into());
        }
        let (symbol, minutes) = self.prices(needed_text(&body, "symbol")?)?;
        let start = time(&body, "start")?.ok_or("\"start\" is missing.".to_string())?;
        let start = self.reach(symbol, minutes, start)?;
        let end = minutes[minutes.len() - 1].time + 60;
        if start == end {
            return Err(format!("{} prices end at {}. Start earlier than that.", symbol.name, date(end)).into());
        }
        let balance = amount(&body, "balance", 10_000.0)?;
        if balance == 0.0 {
            return Err("\"balance\" must be more than 0.".to_string().into());
        }
        let session = Session {
            id: 0,
            name: name.to_string(),
            symbol: symbol.id.to_string(),
            start,
            now: start,
            balance,
            commission: amount(&body, "commission", 0.0)?,
            slippage: amount(&body, "slippage", 0.0)?,
        };
        let db = self.db();
        db.execute(
            "INSERT INTO sessions (name, symbol, start, now, balance, commission, slippage)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                session.name,
                session.symbol,
                session.start,
                session.now,
                session.balance,
                session.commission,
                session.slippage
            ],
        )?;
        Ok(Session { id: db.last_insert_rowid(), ..session }.json())
    }

    fn show(&self, id: &str) -> Result<Value, Problem> {
        Ok(find(&self.db(), id)?.json())
    }

    fn delete(&self, id: &str) -> Result<Value, Problem> {
        let db = self.db();
        let session = find(&db, id)?;
        db.execute("DELETE FROM sessions WHERE id = ?1", [session.id])?;
        Ok(json!({ "deleted": session.id }))
    }

    /// With `symbol`, another symbol at the session's `now`, for the watchlist.
    fn candles(&self, id: &str, query: &HashMap<String, String>) -> Result<Value, Problem> {
        api::known_only(query.keys(), &["symbol", "tf", "before", "limit"])?;
        let session = find(&self.db(), id)?;
        let (symbol, minutes) = self.prices(query.get("symbol").unwrap_or(&session.symbol))?;
        let tf: Timeframe = api::needed(query, "tf")?.parse()?;
        let page = tv_sim::candles(minutes, session.now, tf, api::time(query, "before")?, api::limit(query)?);
        Ok(json!({
            "candles": api::rows(symbol, &page.candles),
            "more_before": page.more_before,
            "more_after": page.more_after,
        }))
    }

    /// `{step: "5m"}`, `{back: "5m"}`, `{to: time}`, `{session: "london"}` (with `at: "08:00"` for an own start
    /// time) or `{price, limit}` with the limit in days. With `tf`, the chart's timeframe, the answer has the
    /// changed candles for that chart; without it they are for the step size. After `to`, `session` or `price`
    /// without `tf`, or when more than 5000 changed, `candles` is null and the browser loads them again.
    fn go(&self, id: &str, body: Result<Json<Value>, JsonRejection>) -> Result<Value, Problem> {
        let body = object(body)?;
        api::known_only(body.keys(), &["step", "back", "to", "session", "at", "price", "limit", "tf"])?;
        let ways = ["step", "back", "to", "session", "price"].into_iter().filter(|way| body.contains_key(*way));
        if ways.count() != 1 {
            let text = "Give exactly one of \"step\", \"back\", \"to\", \"session\" or \"price\".";
            return Err(text.to_string().into());
        }
        if body.contains_key("at") && !body.contains_key("session") {
            return Err("\"at\" only goes with \"session\".".to_string().into());
        }
        if body.contains_key("limit") != body.contains_key("price") {
            return Err("Give \"price\" and \"limit\" together.".to_string().into());
        }
        let (step, back, to) = (timeframe(&body, "step")?, timeframe(&body, "back")?, time(&body, "to")?);
        let tf = timeframe(&body, "tf")?.or(step).or(back);

        // Held until the new time is saved, so two moves at once can't both start from the same place.
        let db = self.db();
        let session = find(&db, id)?;
        let (symbol, minutes) = self.prices(&session.symbol)?;
        let now = if let Some(step) = step {
            tv_sim::step_forward(minutes, session.now, step)
        } else if let Some(back) = back {
            tv_sim::step_back(minutes, session.now, back)
        } else if let Some(time) = to {
            self.reach(symbol, minutes, time)?
        } else if body.contains_key("session") {
            next_session(&body, symbol, minutes, session.now)?
        } else {
            reach_price(&body, symbol, minutes, session.now)?
        };
        db.execute("UPDATE sessions SET now = ?1 WHERE id = ?2", params![now, session.id])?;
        let changed = tf.and_then(|tf| tv_sim::changed(minutes, session.now, now, tf, MOST));
        Ok(json!({ "now": now, "candles": changed.map(|c| api::rows(symbol, &c)) }))
    }

    fn reach(&self, symbol: &Symbol, minutes: &[Minute], time: u32) -> Result<u32, String> {
        tv_sim::move_to(minutes, time)
            .ok_or_else(|| format!("{} prices begin at {}. Choose a later time.", symbol.name, date(minutes[0].time)))
    }
}

impl Session {
    fn read(row: &Row) -> rusqlite::Result<Session> {
        Ok(Session {
            id: row.get("id")?,
            name: row.get("name")?,
            symbol: row.get("symbol")?,
            start: row.get("start")?,
            now: row.get("now")?,
            balance: row.get("balance")?,
            commission: row.get("commission")?,
            slippage: row.get("slippage")?,
        })
    }

    fn json(&self) -> Value {
        json!({
            "id": self.id,
            "name": self.name,
            "symbol": self.symbol,
            "start": self.start,
            "now": self.now,
            "balance": self.balance,
            "commission": self.commission,
            "slippage": self.slippage,
        })
    }
}

fn find(db: &Connection, id: &str) -> Result<Session, Problem> {
    let missing = || Problem::from(format!("There is no session \"{id}\"."));
    let number: i64 = id.parse().map_err(|_| missing())?;
    db.query_row("SELECT * FROM sessions WHERE id = ?1", [number], Session::read).optional()?.ok_or_else(missing)
}

fn object(body: Result<Json<Value>, JsonRejection>) -> Result<Map<String, Value>, String> {
    match body {
        Ok(Json(Value::Object(map))) => Ok(map),
        Ok(_) => Err("Send one JSON object.".to_string()),
        Err(e) => Err(format!("Send one JSON object. {}", e.body_text())),
    }
}

fn needed_text<'a>(body: &'a Map<String, Value>, name: &str) -> Result<&'a str, String> {
    let value = body.get(name).ok_or_else(|| format!("\"{name}\" is missing."))?;
    value.as_str().ok_or_else(|| format!("\"{name}\" must be text, not {value}."))
}

fn timeframe(body: &Map<String, Value>, name: &str) -> Result<Option<Timeframe>, String> {
    if body.contains_key(name) { needed_text(body, name)?.parse().map(Some) } else { Ok(None) }
}

fn time(body: &Map<String, Value>, name: &str) -> Result<Option<u32>, String> {
    let Some(value) = body.get(name) else { return Ok(None) };
    let time = value.as_i64().ok_or_else(|| format!("\"{name}\" must be a time in unix seconds, not {value}."))?;
    Ok(Some(time.clamp(0, FAR_FUTURE) as u32))
}

/// Money and the like: 0 or more.
fn amount(body: &Map<String, Value>, name: &str, default: f64) -> Result<f64, String> {
    let Some(value) = body.get(name) else { return Ok(default) };
    let number = value.as_f64().filter(|n| *n >= 0.0);
    number.ok_or_else(|| format!("\"{name}\" must be a number, 0 or more, not {value}."))
}

fn next_session(body: &Map<String, Value>, symbol: &Symbol, minutes: &[Minute], now: u32) -> Result<u32, String> {
    let which: tv_sim::Session = needed_text(body, "session")?.parse()?;
    let at = if body.contains_key("at") {
        let text = needed_text(body, "at")?;
        NaiveTime::parse_from_str(text, "%H:%M")
            .map_err(|_| format!("\"at\" must be a time like 08:00, not \"{text}\"."))?
    } else {
        which.usual_start()
    };
    tv_sim::next_session(minutes, now, which, at)
        .ok_or_else(|| format!("The {} prices end before that session starts again.", symbol.name))
}

/// The error must not tell anything about later prices: only what was asked.
fn reach_price(body: &Map<String, Value>, symbol: &Symbol, minutes: &[Minute], now: u32) -> Result<u32, String> {
    let price = amount(body, "price", 0.0)?;
    let days = &body["limit"];
    let days = days.as_u64().filter(|d| (1..=MOST_DAYS).contains(d));
    let days = days.ok_or_else(|| format!("\"limit\" must be a number of days from 1 to {MOST_DAYS}."))?;
    let points = (price * 2.0 * 10f64.powi(symbol.decimals as i32)).round() as i64;
    let until = now.saturating_add(days as u32 * 86400);
    tv_sim::reach_price(minutes, now, points, until).ok_or_else(|| {
        let span = if days == 1 { "1 day".to_string() } else { format!("{days} days") };
        let price = format!("{price:.*}", symbol.decimals as usize);
        format!("{} did not reach {price} within {span}. The clock has not moved.", symbol.name)
    })
}

fn date(time: u32) -> String {
    let time = chrono::DateTime::from_timestamp(time as i64, 0).unwrap_or_default();
    time.format("%Y-%m-%d %H:%M UTC").to_string()
}
