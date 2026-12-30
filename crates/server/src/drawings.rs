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
use tv_core::{Minute, Symbol, Timeframe};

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
    archive: Arc<crate::archive::Archive>,
    db: Mutex<Connection>,
    blocks: Mutex<Blocks>,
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

// Use the full previously read value as a compare-and-swap token. Retrying an
// already committed request after a lost response is harmless.
fn check_base(db: &Connection, body: &Map<String, Value>, symbol: &str, id: &str, next: &Value) -> Result<(), Problem> {
    let base = body.get("base").ok_or_else(|| {
        Problem(StatusCode::PRECONDITION_REQUIRED, "Reload to update drawings with revision checks.".into())
    })?;
    let expected = base.get(id).ok_or_else(|| format!("Missing drawing revision for {id}."))?;
    let current: Option<String> = db
        .query_row("SELECT drawing FROM drawings WHERE symbol=?1 AND id=?2", params![symbol, id], |r| r.get(0))
        .optional()?;
    let value = current
        .as_deref()
        .map(serde_json::from_str::<Value>)
        .transpose()
        .map_err(|e| e.to_string())?
        .unwrap_or(Value::Null);
    if &value != expected && &value != next {
        return Err(Problem(StatusCode::PRECONDITION_FAILED, format!("Drawing {id} changed in another window.")));
    }
    Ok(())
}

impl Drawings {
    pub fn open(file: &Path, prices: Prices, archive: Arc<crate::archive::Archive>) -> Result<Drawings, String> {
        let db = Connection::open(file)
            .and_then(|db| db.execute_batch(TABLE).map(|()| db))
            .map_err(|e| format!("can't use {}: {e}", file.display()))?;
        Ok(Drawings { prices, archive, db: Mutex::new(db), blocks: Mutex::default() })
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
        api::known_only(body.keys(), &["symbol", "drawings", "base"])?;
        let (symbol, _) = api::find_symbol(&self.prices, needed_text(&body, "symbol")?)?;
        let list = body.get("drawings").and_then(Value::as_array);
        let list = list.ok_or("\"drawings\" must be a list.".to_string())?;
        let ids = list.iter().map(check).collect::<Result<Vec<_>, _>>()?;
        let db = self.db();
        let db = db.unchecked_transaction()?;
        for (id, drawing) in ids.iter().zip(list) {
            check_base(&db, &body, symbol.id, id, drawing)?;
            let row = params![symbol.id, id, drawing.to_string()];
            db.execute("INSERT OR REPLACE INTO drawings (symbol, id, drawing) VALUES (?1, ?2, ?3)", row)?;
        }
        db.commit()?;
        Ok(json!({ "saved": ids.len() }))
    }

    /// `{symbol, ids: [...]}`. One that is already gone is no mistake.
    fn delete(&self, body: Result<Json<Value>, JsonRejection>) -> Result<Value, Problem> {
        let body = object(body)?;
        api::known_only(body.keys(), &["symbol", "ids", "base"])?;
        let (symbol, _) = api::find_symbol(&self.prices, needed_text(&body, "symbol")?)?;
        let ids = body.get("ids").and_then(Value::as_array).map(|ids| ids.iter().map(Value::as_str));
        let ids: Option<Vec<_>> = ids.and_then(Iterator::collect);
        let ids = ids.ok_or("\"ids\" must be a list of texts.".to_string())?;
        let db = self.db();
        let db = db.unchecked_transaction()?;
        let mut deleted = 0;
        for id in ids {
            check_base(&db, &body, symbol.id, id, &Value::Null)?;
            deleted += db.execute("DELETE FROM drawings WHERE symbol = ?1 AND id = ?2", [symbol.id, id])?;
        }
        db.commit()?;
        Ok(json!({ "deleted": deleted }))
    }

    /// `?symbol&tf&times=1,2,3`: for each time how many candles start at or before it. With `session`, times after
    /// its `now` count as `now`, so nothing can be learned about later candles. With `around=true` also when the last
    /// of those candles and the one after it start, or null. With `back=100` also the start of the candle that has 100
    /// newer ones, or of the oldest if there are fewer, and how many it really has.
    fn places(&self, query: &HashMap<String, String>) -> Result<Value, Problem> {
        api::known_only(query.keys(), &["symbol", "tf", "times", "session", "around", "back"])?;
        let name = api::needed(query, "symbol")?;
        let source = match query.get("session").and_then(|s| s.parse().ok()) {
            Some(id) => self.archive.prices(&self.db(), id, name)?,
            None => self.prices.clone(),
        };
        let (symbol, minutes) = api::find_symbol(&source, name)?;
        let tf: Timeframe = api::needed(query, "tf")?.parse()?;
        let back = query.get("back").map(|n| n.parse::<usize>()).transpose();
        let back = back.map_err(|_| "\"back\" must be a whole number of candles.".to_string())?;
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
        let seen = &minutes[..minutes.partition_point(|m| m.time as i64 <= last)];
        let blocks = self.blocks(symbol, minutes, tf);
        let found: Vec<_> = times.iter().map(|t| place(seen, &blocks, tf, *t)).collect();
        let places: Vec<_> = found.iter().map(|(count, ..)| count).collect();
        let mut answer = json!({ "places": places });
        match query.get("around").map(String::as_str) {
            None => {}
            Some("true") => {
                let around: Vec<_> = found.iter().map(|(_, last, next)| (last, next)).collect();
                answer["around"] = json!(around);
            }
            Some(_) => return Err("\"around\" can only be true.".to_string().into()),
        }
        if let Some(back) = back {
            answer["back"] = json!(back_from_newest(seen, &blocks, tf, back));
        }
        Ok(answer)
    }

    /// Made once for each timeframe: that goes over years of minutes.
    fn blocks(&self, symbol: &Symbol, minutes: &[Minute], tf: Timeframe) -> Arc<Vec<Block>> {
        let mut known = self.blocks.lock().unwrap_or_else(PoisonError::into_inner);
        known.entry((symbol.id, tf, minutes.as_ptr() as usize)).or_insert_with(|| Arc::new(blocks(minutes, tf))).clone()
    }

    fn now(&self, session: &str) -> Result<i64, Problem> {
        let missing = || Problem::from(format!("There is no session \"{session}\"."));
        let id: i64 = session.parse().map_err(|_| missing())?;
        let db = self.db();
        db.query_row("SELECT now FROM sessions WHERE id = ?1", [id], |row| row.get(0)).optional()?.ok_or_else(missing)
    }
}

type Blocks = HashMap<(&'static str, Timeframe, usize), Arc<Vec<Block>>>;

/// A trading day, or for a longer timeframe one candle.
struct Block {
    begin: u32,
    /// How many minutes and candles there are before it.
    minutes: usize,
    candles: usize,
}

/// Asking for the trading day of every minute would be slow, so that is asked once a day.
fn blocks(minutes: &[Minute], tf: Timeframe) -> Vec<Block> {
    let (mut blocks, mut at, mut candles) = (Vec::new(), 0, 0);
    while let Some(first) = minutes.get(at) {
        let (begin, end) = match tf {
            Timeframe::Minutes(_) => Timeframe::Day.candle_at(first.time),
            longer => longer.candle_at(first.time),
        };
        let inside = minutes[at..].partition_point(|m| m.time < end);
        blocks.push(Block { begin, minutes: at, candles });
        candles += match tf {
            // Every minute is a candle.
            Timeframe::Minutes(1) => inside,
            _ => starts(&minutes[at..at + inside], begin, tf).count(),
        };
        at += inside;
    }
    blocks
}

/// When the candles in one block start.
fn starts(minutes: &[Minute], begin: u32, tf: Timeframe) -> impl Iterator<Item = u32> {
    let mut last = None;
    minutes.iter().filter_map(move |m| {
        let start = match tf {
            Timeframe::Minutes(n) => m.time - (m.time - begin) % (n * 60),
            _ => begin,
        };
        (last.replace(start) != Some(start)).then_some(start)
    })
}

/// When the candle with `back` newer ones starts, or the oldest if there are fewer, and how many newer ones it has.
fn back_from_newest(minutes: &[Minute], blocks: &[Block], tf: Timeframe, back: usize) -> Option<(u32, usize)> {
    let all = place(minutes, blocks, tf, minutes.last()?.time).0;
    let before = (all - 1).saturating_sub(back);
    let own = blocks.partition_point(|b| b.candles <= before).checked_sub(1)?;
    let to = blocks.get(own + 1).map_or(minutes.len(), |next| next.minutes.min(minutes.len()));
    let start = starts(&minutes[blocks[own].minutes..to], blocks[own].begin, tf).nth(before - blocks[own].candles)?;
    Some((start, all - 1 - before))
}

/// How many of the candles start at or before `time`, and when the last of those and the next one start.
/// `minutes` can end earlier than the ones that the blocks were made from.
fn place(minutes: &[Minute], blocks: &[Block], tf: Timeframe, time: u32) -> (usize, Option<u32>, Option<u32>) {
    let inside = |i: usize| {
        let to = blocks.get(i + 1).map_or(minutes.len(), |next| next.minutes.min(minutes.len()));
        blocks.get(i).map(|b| starts(&minutes[b.minutes.min(to)..to], b.begin, tf))
    };
    let next = blocks.partition_point(|b| b.begin <= time);
    let (mut count, mut last, mut later) = (0, None, None);
    if let Some(own) = next.checked_sub(1) {
        count = blocks[own].candles;
        for start in inside(own).into_iter().flatten() {
            if start > time {
                later = Some(start);
                break;
            }
            count += 1;
            last = Some(start);
        }
        last = last.or_else(|| inside(own.checked_sub(1)?)?.last());
    }
    (count, last, later.or_else(|| inside(next)?.next()))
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
            assert_eq!(all(&minutes, tf), expected, "{tf:?}");
        }
        assert!(all(&[], Timeframe::Day).is_empty());
    }

    #[test]
    fn a_million_minutes_need_no_list_of_them() {
        let minutes: Vec<_> = (0..1_000_000)
            .map(|i| Minute { time: 1_704_146_400 + i * 60, bid: [107112; 4], ask: [107113; 4], volume: 1 })
            .collect();
        for tf in ["1m", "2m", "4h"] {
            let tf: Timeframe = tf.parse().unwrap();
            let most = crate::memory::most(|| {
                let blocks = blocks(&minutes, tf);
                assert_eq!(place(&minutes, &blocks, tf, minutes[0].time + 60).1, Some(starts_with(&minutes, tf)));
            });
            assert!(most < 100_000, "{tf:?} needs {most} bytes");
        }
    }

    fn starts_with(minutes: &[Minute], tf: Timeframe) -> u32 {
        tf.candle_at(minutes[0].time + 60).0
    }

    /// Every candle's start, one block after the other.
    fn all(minutes: &[Minute], tf: Timeframe) -> Vec<u32> {
        let list = blocks(minutes, tf);
        let end = |i: usize| list.get(i + 1).map_or(minutes.len(), |b| b.minutes);
        list.iter().enumerate().flat_map(|(i, b)| starts(&minutes[b.minutes..end(i)], b.begin, tf)).collect()
    }

    #[test]
    fn places_are_counted_right_wherever_the_prices_end() {
        let minutes = minutes();
        for tf in ["1m", "2m", "7m", "15m", "4h", "D", "W", "1M"] {
            let tf: Timeframe = tf.parse().unwrap();
            let blocks = blocks(&minutes, tf);
            for cut in (0..=minutes.len()).step_by(97) {
                let seen = &minutes[..cut];
                let starts = all(seen, tf);
                let end = seen.last().map_or(minutes[0].time, |m| m.time);
                for back in [0, 1, 7, 100, starts.len().saturating_sub(1), starts.len(), 1_000_000] {
                    let newer = back.min(starts.len().saturating_sub(1));
                    let expected = starts.iter().rev().nth(newer).map(|start| (*start, newer));
                    assert_eq!(
                        back_from_newest(seen, &blocks, tf, back),
                        expected,
                        "{tf:?}, {cut} minutes, {back} back"
                    );
                }
                for time in (minutes[0].time - 90_000..=end).step_by(23 * 3600 + 420).chain([end]) {
                    let count = starts.partition_point(|start| *start <= time);
                    let last = count.checked_sub(1).map(|i| starts[i]);
                    let expected = (count, last, starts.get(count).copied());
                    assert_eq!(place(seen, &blocks, tf, time), expected, "{tf:?} at {time}, {cut} minutes");
                }
            }
        }
    }
}
