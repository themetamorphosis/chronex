//! What the user drew on the chart: saved in `data/app.db` per symbol, as real times and prices.
//! The browser decides what a drawing looks like. This only keeps it, and counts candles for lines that reach
//! further than the browser has loaded.

use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use axum::{
    Json, Router,
    extract::{Query, State, rejection::JsonRejection},
    http::StatusCode,
    routing::get,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use tv_core::{Minute, Timeframe};

use crate::{
    api::{self, FAR_FUTURE, Prices, Reply},
    sessions::{needed_text, object},
};

const TABLE: &str = "
CREATE TABLE IF NOT EXISTS drawings (
    symbol TEXT NOT NULL,
    id TEXT NOT NULL,
    drawing TEXT NOT NULL,
    PRIMARY KEY (symbol, id)
) STRICT;";

const PARTS: [&str; 6] = ["id", "tool", "points", "style", "locked", "order"];
const MOST_POINTS: usize = 10_000;
const MOST_TIMES: usize = 1000;

pub struct Drawings {
    prices: Prices,
    db: Mutex<Connection>,
}

/// A mistake in the question (400), or the file with saved work failing (500).
struct Problem(StatusCode, String);

impl From<String> for Problem {
    fn from(text: String) -> Problem {
        Problem(StatusCode::BAD_REQUEST, text)
    }
}

impl From<rusqlite::Error> for Problem {
    fn from(e: rusqlite::Error) -> Problem {
        Problem(StatusCode::INTERNAL_SERVER_ERROR, format!("The saved drawings can't be read or written: {e}"))
    }
}

fn reply(result: Result<Value, Problem>) -> Reply {
    result.map(Json).map_err(|Problem(status, text)| (status, Json(json!({ "error": text }))))
}

pub fn router(drawings: Drawings) -> Router {
    type App = State<Arc<Drawings>>;
    type Body = Result<Json<Value>, JsonRejection>;
    type Queried = Query<HashMap<String, String>>;

    let list = async |State(app): App, Query(query): Queried| reply(app.list(&query));
    let save = async |State(app): App, body: Body| reply(app.save(body));
    let delete = async |State(app): App, body: Body| reply(app.delete(body));
    let places = async |State(app): App, Query(query): Queried| reply(app.places(&query));
    Router::new()
        .route("/api/drawings", get(list).put(save).delete(delete))
        .route("/api/drawings/places", get(places))
        .with_state(Arc::new(drawings))
}

impl Drawings {
    pub fn open(file: &Path, prices: Prices) -> Result<Drawings, String> {
        let db = Connection::open(file)
            .and_then(|db| db.execute_batch(TABLE).map(|()| db))
            .map_err(|e| format!("can't use {}: {e}", file.display()))?;
        Ok(Drawings { prices, db: Mutex::new(db) })
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn list(&self, query: &HashMap<String, String>) -> Result<Value, Problem> {
        api::known_only(query.keys(), &["symbol"])?;
        let (symbol, _) = api::find_symbol(&self.prices, api::needed(query, "symbol")?)?;
        let db = self.db();
        let mut query = db.prepare("SELECT drawing FROM drawings WHERE symbol = ?1 ORDER BY id")?;
        let rows = query.query_map([symbol.id], |row| row.get::<_, String>(0))?;
        let damaged = |e| Problem(StatusCode::INTERNAL_SERVER_ERROR, format!("A saved drawing is damaged: {e}"));
        rows.map(|text| serde_json::from_str::<Value>(&text?).map_err(damaged)).collect()
    }

    /// `{symbol, drawings: [{id, tool, points: [{time, price}], style, locked, order}]}`: adds these or takes the
    /// place of the ones with the same id. All of them or, after a mistake, none.
    fn save(&self, body: Result<Json<Value>, JsonRejection>) -> Result<Value, Problem> {
        let body = object(body)?;
        api::known_only(body.keys(), &["symbol", "drawings"])?;
        let (symbol, _) = api::find_symbol(&self.prices, needed_text(&body, "symbol")?)?;
        let list = body.get("drawings").and_then(Value::as_array);
        let list = list.ok_or("\"drawings\" must be a list.".to_string())?;
        let ids = list.iter().map(check).collect::<Result<Vec<_>, _>>()?;
        let db = self.db();
        let db = db.unchecked_transaction()?;
        for (id, drawing) in ids.iter().zip(list) {
            let row = params![symbol.id, id, drawing.to_string()];
            db.execute("INSERT OR REPLACE INTO drawings (symbol, id, drawing) VALUES (?1, ?2, ?3)", row)?;
        }
        db.commit()?;
        Ok(json!({ "saved": ids.len() }))
    }

    /// `{symbol, ids: [...]}`. One that is already gone is no mistake.
    fn delete(&self, body: Result<Json<Value>, JsonRejection>) -> Result<Value, Problem> {
        let body = object(body)?;
        api::known_only(body.keys(), &["symbol", "ids"])?;
        let (symbol, _) = api::find_symbol(&self.prices, needed_text(&body, "symbol")?)?;
        let ids = body.get("ids").and_then(Value::as_array).map(|ids| ids.iter().map(Value::as_str));
        let ids: Option<Vec<_>> = ids.and_then(Iterator::collect);
        let ids = ids.ok_or("\"ids\" must be a list of texts.".to_string())?;
        let db = self.db();
        let db = db.unchecked_transaction()?;
        let mut deleted = 0;
        for id in ids {
            deleted += db.execute("DELETE FROM drawings WHERE symbol = ?1 AND id = ?2", [symbol.id, id])?;
        }
        db.commit()?;
        Ok(json!({ "deleted": deleted }))
    }

    /// `?symbol&tf&times=1,2,3`: for each time how many candles start at or before it. With `session`, times after
    /// its `now` count as `now`, so nothing can be learned about later candles. With `around=true` also when the last
    /// of those candles and the one after it start, or null.
    fn places(&self, query: &HashMap<String, String>) -> Result<Value, Problem> {
        api::known_only(query.keys(), &["symbol", "tf", "times", "session", "around"])?;
        let (_, minutes) = api::find_symbol(&self.prices, api::needed(query, "symbol")?)?;
        let tf: Timeframe = api::needed(query, "tf")?.parse()?;
        let times = api::needed(query, "times")?.split(',').map(|t| t.parse::<i64>()).collect::<Result<Vec<_>, _>>();
        let times = times.ok().filter(|times| times.len() <= MOST_TIMES);
        let times =
            times.ok_or_else(|| format!("\"times\" must be at most {MOST_TIMES} unix seconds with commas between."))?;
        let last = match query.get("session") {
            None => FAR_FUTURE,
            Some(id) => self.now(id)? - 1,
        };
        let times: Vec<u32> = times.into_iter().map(|t| t.clamp(0, last) as u32).collect();
        // Every candle that has a price by then counts, also if its first price came after the time that was asked.
        let starts = starts(&minutes[..minutes.partition_point(|m| m.time as i64 <= last)], tf);
        let places: Vec<_> = times.iter().map(|t| starts.partition_point(|start| start <= t)).collect();
        match query.get("around").map(String::as_str) {
            None => Ok(json!({ "places": places })),
            Some("true") => {
                let around = places.iter().map(|n| (n.checked_sub(1).and_then(|i| starts.get(i)), starts.get(*n)));
                Ok(json!({ "places": places, "around": around.collect::<Vec<_>>() }))
            }
            Some(_) => Err("\"around\" can only be true.".to_string().into()),
        }
    }

    fn now(&self, session: &str) -> Result<i64, Problem> {
        let missing = || Problem::from(format!("There is no session \"{session}\"."));
        let id: i64 = session.parse().map_err(|_| missing())?;
        let db = self.db();
        db.query_row("SELECT now FROM sessions WHERE id = ?1", [id], |row| row.get(0)).optional()?.ok_or_else(missing)
    }
}

/// When each candle starts. Asking for the trading day of every minute would be slow, so that is asked once a day.
fn starts(minutes: &[Minute], tf: Timeframe) -> Vec<u32> {
    let mut starts = Vec::new();
    let mut rest = minutes;
    while let Some(first) = rest.first() {
        let (begin, end) = match tf {
            Timeframe::Minutes(_) => Timeframe::Day.candle_at(first.time),
            longer => longer.candle_at(first.time),
        };
        let (inside, later) = rest.split_at(rest.partition_point(|m| m.time < end));
        match tf {
            Timeframe::Minutes(n) => starts.extend(inside.iter().map(|m| m.time - (m.time - begin) % (n * 60))),
            _ => starts.push(begin),
        }
        rest = later;
    }
    starts.dedup();
    starts
}

/// Gives the id of a drawing that can be kept.
fn check(drawing: &Value) -> Result<&str, String> {
    let drawing = drawing.as_object().ok_or("Every drawing must be a JSON object.")?;
    api::known_only(drawing.keys(), &PARTS)?;
    let id = short_text(drawing, "id")?;
    short_text(drawing, "tool")?;
    let points = drawing.get("points").and_then(Value::as_array).filter(|p| (1..=MOST_POINTS).contains(&p.len()));
    for point in points.ok_or_else(|| format!("\"points\" must be a list of 1 to {MOST_POINTS} points."))? {
        let time = point["time"].as_i64().filter(|t| (0..=FAR_FUTURE).contains(t));
        let price = point["price"].as_f64().filter(|p| *p > 0.0);
        if time.is_none() || price.is_none() || point.as_object().is_none_or(|p| p.len() != 2) {
            return Err(format!("A point needs a \"time\" in unix seconds and a \"price\" above 0, not {point}."));
        }
    }
    if !drawing.get("style").is_some_and(Value::is_object) {
        return Err("\"style\" must be a JSON object.".to_string());
    }
    if !drawing.get("locked").is_some_and(Value::is_boolean) {
        return Err("\"locked\" must be true or false.".to_string());
    }
    if !drawing.get("order").is_some_and(Value::is_number) {
        return Err("\"order\" must be a number.".to_string());
    }
    Ok(id)
}

fn short_text<'a>(drawing: &'a Map<String, Value>, name: &str) -> Result<&'a str, String> {
    let text = needed_text(drawing, name)?;
    if (1..=64).contains(&text.len()) { Ok(text) } else { Err(format!("\"{name}\" must have 1 to 64 characters.")) }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Three weeks of every third minute, with a hole of two days and closed weekends.
    fn minutes() -> Vec<Minute> {
        let start = 1_707_917_400;
        let open = |t: &u32| tv_core::market_open("EUR_USD", *t) && !(start + 400_000..start + 572_800).contains(t);
        let minute = |time| Minute { time, bid: [107112; 4], ask: [107113; 4], volume: 1 };
        (0..10_080).map(|i| start + i * 180).filter(open).map(minute).collect()
    }

    #[test]
    fn starts_are_those_of_the_real_candles() {
        let minutes = minutes();
        for tf in ["1m", "2m", "7m", "15m", "45m", "4h", "1440m", "D", "W", "1M", "3M"] {
            let tf: Timeframe = tf.parse().unwrap();
            let page = tv_core::candles(&minutes, tf, None, None, usize::MAX);
            let expected: Vec<_> = page.candles.iter().map(|c| c.time).collect();
            assert_eq!(starts(&minutes, tf), expected, "{tf:?}");
        }
        assert!(starts(&[], Timeframe::Day).is_empty());
    }
}
