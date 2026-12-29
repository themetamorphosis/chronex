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
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use chrono::NaiveTime;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::{Map, Value, json};
use tv_core::{Minute, Symbol, Timeframe};
use tv_sim::{Account, Action, Terms};

use crate::{
    api::{self, FAR_FUTURE, MOST, Prices, Reply},
    orders,
    results::{self, Asked, Note, Notes},
};

const TABLES: &str = "
CREATE TABLE IF NOT EXISTS report_versions(session INTEGER PRIMARY KEY, edits INTEGER NOT NULL) STRICT;

CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    symbol TEXT NOT NULL,
    start INTEGER NOT NULL,
    now INTEGER NOT NULL,
    balance REAL NOT NULL,
    commission REAL NOT NULL,
    slippage REAL NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session INTEGER NOT NULL,
    time INTEGER NOT NULL,
    action TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS actions_of_session ON actions (session);
CREATE TABLE IF NOT EXISTS notes (
    session INTEGER NOT NULL,
    trade INTEGER NOT NULL,
    note TEXT NOT NULL,
    tags TEXT NOT NULL,
    PRIMARY KEY (session, trade)
) STRICT;
CREATE TRIGGER IF NOT EXISTS report_insert AFTER INSERT ON notes BEGIN
INSERT INTO report_versions VALUES(NEW.session,1) ON CONFLICT(session) DO UPDATE SET edits=edits+1; END;
CREATE TRIGGER IF NOT EXISTS report_update AFTER UPDATE ON notes BEGIN
INSERT INTO report_versions VALUES(NEW.session,1) ON CONFLICT(session) DO UPDATE SET edits=edits+1; END;
CREATE TRIGGER IF NOT EXISTS report_delete AFTER DELETE ON notes BEGIN
INSERT INTO report_versions VALUES(OLD.session,1) ON CONFLICT(session) DO UPDATE SET edits=edits+1; END;";

/// The furthest a jump to a price looks, ten years.
const MOST_DAYS: u64 = 3660;
/// In pips.
const MOST_SLIPPAGE: f64 = 1000.0;

pub struct Sessions {
    prices: Prices,
    archive: Arc<crate::archive::Archive>,
    db: Mutex<Connection>,
    /// What the sessions looked like last, with their revision. Working that out goes over every minute since the first
    /// order, which can be years.
    accounts: Mutex<HashMap<i64, (String, Arc<Account>)>>,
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

/// What went wrong: a mistake in the question (400), a move that needs a yes first (409), a session that isn't as the
/// browser has it (412), or the file with saved work failing (500).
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
    type Queried = Query<HashMap<String, String>>;

    let list = async |State(app): App| reply(app.list());
    let create = async |State(app): App, body: Body| reply(app.create(body));
    let open = async |State(app): App, UrlPath(id): UrlPath<String>| reply(app.show(&id));
    let delete = async |State(app): App, UrlPath(id): UrlPath<String>| reply(app.delete(&id));
    let candles =
        async |State(app): App, UrlPath(id): UrlPath<String>, Query(query): Queried| reply(app.candles(&id, &query));
    let migrate = async |State(app): App, UrlPath(id): UrlPath<String>, body: Body| reply(app.migrate(&id, body));
    let go = async |State(app): App, UrlPath(id): UrlPath<String>, body: Body| reply(app.go(&id, body));
    let account = async |State(app): App, UrlPath(id): UrlPath<String>| reply(app.account(&id));
    let order = async |State(app): App, UrlPath(id): UrlPath<String>, body: Body| reply(app.order(&id, body));
    let rename = async |State(app): App, UrlPath(id): UrlPath<String>, body: Body| reply(app.rename(&id, body));
    let results =
        async |State(app): App, UrlPath(id): UrlPath<String>, Query(query): Queried| reply(app.results(&id, &query));
    let csv = async |State(app): App, UrlPath(id): UrlPath<String>, Query(query): Queried| app.csv(&id, &query);
    let note = async |State(app): App, UrlPath((id, trade)): UrlPath<(String, String)>, body: Body| {
        reply(app.note(&id, &trade, body))
    };
    let change_note = async |State(app): App, UrlPath((id, trade)): UrlPath<(String, String)>, body: Body| {
        reply(app.change_note(&id, &trade, body))
    };
    Router::new()
        .route("/api/sessions", get(list).post(create))
        .route("/api/sessions/{id}", get(open).patch(rename).delete(delete))
        .route("/api/sessions/{id}/candles", get(candles))
        .route("/api/sessions/{id}/move", post(go))
        .route("/api/sessions/{id}/migrate", post(migrate))
        .route("/api/sessions/{id}/account", get(account))
        .route("/api/sessions/{id}/orders", post(order))
        .route("/api/sessions/{id}/results", get(results))
        .route("/api/sessions/{id}/trades.csv", get(csv))
        .route("/api/sessions/{id}/notes/{trade}", put(note).patch(change_note))
        .with_state(Arc::new(sessions))
}

impl Sessions {
    pub fn open(file: &Path, prices: Prices, archive: Arc<crate::archive::Archive>) -> Result<Sessions, String> {
        let db = Connection::open(file)
            .and_then(|db| db.execute_batch(TABLES).map(|()| db))
            .map_err(|e| format!("can't use {}: {e}", file.display()))?;
        archive.initialize(&db)?;
        Ok(Sessions { prices, archive, db: Mutex::new(db), accounts: Mutex::default() })
    }

    /// The account at the session's `now`. Whoever asks holds the database, so it can't change meanwhile.
    fn known(&self, db: &Connection, session: &Session) -> Result<Arc<Account>, Problem> {
        let revision = revision(db, session.id, session.now)?;
        if let Some((of, account)) = self.accounts().get(&session.id)
            && *of == revision
        {
            return Ok(account.clone());
        }
        let source = self.archive.prices(db, session.id, &session.symbol)?;
        let (symbol, minutes) = api::find_symbol(&source, &session.symbol)?;
        let account = tv_sim::play(&session.terms(symbol), minutes, &actions(db, session.id)?, session.now)?;
        Ok(self.remember(session.id, revision, account))
    }

    fn remember(&self, session: i64, revision: String, account: Account) -> Arc<Account> {
        let account = Arc::new(account);
        self.accounts().insert(session, (revision, account.clone()));
        account
    }

    fn accounts(&self) -> MutexGuard<'_, HashMap<i64, (String, Arc<Account>)>> {
        self.accounts.lock().unwrap_or_else(PoisonError::into_inner)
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
        let name = session_name(&body)?;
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
        let slippage = amount(&body, "slippage", 0.0)?;
        let points = slippage * pip_points(symbol);
        if slippage > MOST_SLIPPAGE || (points - points.round()).abs() > 1e-6 {
            let text = format!("\"slippage\" must be from 0 to {MOST_SLIPPAGE} pips, in steps of 0.1.");
            return Err(text.into());
        }
        let session = Session {
            id: 0,
            name: name.to_string(),
            symbol: symbol.id.to_string(),
            start,
            now: start,
            balance,
            commission: amount(&body, "commission", 0.0)?,
            slippage,
        };
        let version = self.archive.pin(*symbol)?;
        let db = self.db();
        let db = db.unchecked_transaction()?;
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
        let id = db.last_insert_rowid();
        db.execute("INSERT INTO replay_versions VALUES (?1,?2)", params![id, version])?;
        db.commit()?;
        Ok(Session { id, ..session }.json())
    }

    // Replay on the updated prices in a new session. Never overwrite the original.
    fn migrate(&self, id: &str, body: Result<Json<Value>, JsonRejection>) -> Result<Value, Problem> {
        let body = object(body)?;
        api::known_only(body.keys(), &["name", "revision"])?;
        let name = session_name(&body)?;
        let db = self.db();
        let db = db.unchecked_transaction()?;
        let session = find(&db, id)?;
        unchanged(&db, &session, body.get("revision"))?;
        let (symbol, minutes) = self.prices(&session.symbol)?;
        if self.reach(symbol, minutes, session.now)? != session.now {
            return Err("The updated data does not cover the replay time.".to_string().into());
        }
        tv_sim::play(&session.terms(symbol), minutes, &actions(&db, session.id)?, session.now)?;
        db.execute(
            "INSERT INTO sessions(name,symbol,start,now,balance,commission,slippage)
             SELECT ?1,symbol,start,now,balance,commission,slippage FROM sessions WHERE id=?2",
            params![name, session.id],
        )?;
        let copy = db.last_insert_rowid();
        db.execute("INSERT INTO replay_versions VALUES(?1,?2)", params![copy, self.archive.pin(*symbol)?])?;
        db.execute(
            "INSERT INTO actions(session,time,action) SELECT ?1,time,action FROM actions WHERE session=?2 ORDER BY id",
            params![copy, session.id],
        )?;
        db.commit()?;
        Ok(Session { id: copy, name: name.to_string(), ..session }.json())
    }

    fn show(&self, id: &str) -> Result<Value, Problem> {
        Ok(find(&self.db(), id)?.json())
    }

    fn rename(&self, id: &str, body: Result<Json<Value>, JsonRejection>) -> Result<Value, Problem> {
        let body = object(body)?;
        api::known_only(body.keys(), &["name"])?;
        let name = session_name(&body)?;
        let db = self.db();
        let session = find(&db, id)?;
        db.execute("UPDATE sessions SET name = ?1 WHERE id = ?2", params![name, session.id])?;
        Ok(Session { name: name.to_string(), ..session }.json())
    }

    /// The session at its `now`, with the notes on its trades. With a `revision` only if it still has that one: whoever
    /// shows an earlier time must not get what happened after it.
    fn played(
        &self,
        db: &Connection,
        id: &str,
        query: &HashMap<String, String>,
    ) -> Result<(Session, Arc<Account>, Notes), Problem> {
        let session = find(db, id)?;
        unchanged(db, &session, query.get("revision").map(|text| json!(text)).as_ref())?;
        check_snapshot(db, &session, query)?;
        let account = self.known(db, &session)?;
        let notes = notes(db, session.id)?;
        Ok((session, account, notes))
    }

    /// `zone` is the clock for weekdays and hours. `asia`, `london` and `new_york` are the user's own session starts.
    /// See `played` for `revision`.
    fn results(&self, id: &str, query: &HashMap<String, String>) -> Result<Value, Problem> {
        let asked = Asked::read(query)?;
        // Held for both, so an order from another tab can't come in between and shift the openings.
        let db = self.db();
        let (session, account, notes) = self.played(&db, id, query)?;
        let openings = openings(&db, session.id)?;
        let version = snapshot(&db, &session)?;
        let revision = revision(&db, session.id, session.now)?;
        drop(db);
        let mut result = results::json(&account, session.start, &notes, &openings, &asked);
        result["snapshot"] = json!(version);
        result["revision"] = json!(revision);
        result["now"] = json!(session.now);
        Ok(result)
    }

    /// The trade list as a file. Mistakes are answered like everywhere else.
    fn csv(&self, id: &str, query: &HashMap<String, String>) -> Response {
        let made = Asked::read(query).map_err(Problem::from).and_then(|asked| {
            let (session, account, notes) = self.played(&self.db(), id, query)?;
            Ok((results::file_name(&session.name), results::csv(&account, &notes, &asked)))
        });
        match made {
            Ok((name, text)) => {
                let file = format!("attachment; filename=\"{name}.csv\"");
                let kind = "text/csv; charset=utf-8".to_string();
                ([(header::CONTENT_TYPE, kind), (header::CONTENT_DISPOSITION, file)], text).into_response()
            }
            Err(problem) => reply(Err(problem)).into_response(),
        }
    }

    /// `{note: "text", tags: ["one", "two"]}` takes the place of what was there.
    fn note(&self, id: &str, trade: &str, body: Result<Json<Value>, JsonRejection>) -> Result<Value, Problem> {
        let body = object(body)?;
        api::known_only(body.keys(), &["note", "tags"])?;
        let text = needed_text(&body, "note")?.trim();
        let tags = results::tags(body.get("tags").ok_or("\"tags\" is missing.".to_string())?)?;
        // Held until it is saved, so the trade can't be undone in between.
        let db = self.db();
        let session = find(&db, id)?;
        let account = self.known(&db, &session)?;
        let number = trade.parse().ok().filter(|id| account.fills.iter().any(|f| f.id == *id));
        let number: u32 = number.ok_or_else(|| format!("There is no trade \"{trade}\"."))?;
        save_note(&db, session.id, number, text, &tags)
    }

    /// `{opening, note}`, `{opening, tags}` or both: what isn't given stays as it is. `opening` is the one that the
    /// results gave with the trade. After an undo its number can belong to another trade, and then this is refused.
    fn change_note(&self, id: &str, trade: &str, body: Result<Json<Value>, JsonRejection>) -> Result<Value, Problem> {
        let body = object(body)?;
        api::known_only(body.keys(), &["opening", "note", "tags"])?;
        let text = body.get("note").map(|_| needed_text(&body, "note")).transpose()?.map(str::trim);
        let tags = body.get("tags").map(results::tags).transpose()?;
        if text.is_none() && tags.is_none() {
            return Err("Give a \"note\" or \"tags\".".to_string().into());
        }
        let db = self.db();
        let session = find(&db, id)?;
        let number = trade.parse().ok().filter(|id: &u32| *id > 0);
        let opening =
            number.and_then(|id| openings(&db, session.id).map(|all| all.get(id as usize - 1).copied()).transpose());
        let opening = opening.transpose()?;
        let (Some(number), Some(opening)) = (number, opening) else {
            return Err(format!("There is no trade \"{trade}\".").into());
        };
        if body.get("opening").and_then(Value::as_i64) != Some(opening) {
            let text = format!("Trade {number} was undone, so what you wrote about it wasn't saved.");
            return Err(Problem(StatusCode::PRECONDITION_FAILED, text));
        }
        let before = notes(&db, session.id)?.remove(&number).unwrap_or_default();
        let (text, tags) = (text.map_or(before.text, str::to_string), tags.unwrap_or(before.tags));
        save_note(&db, session.id, number, &text, &tags)
    }

    /// The trades as they are now, with everything that filled so far. The `revision` stands for the session exactly
    /// like this. Sent along with a move or an order, that is refused with 412 if the session has changed since.
    fn account(&self, id: &str) -> Result<Value, Problem> {
        let db = self.db();
        let session = find(&db, id)?;
        let account = self.known(&db, &session)?;
        Ok(json!({
            "now": session.now,
            "revision": revision(&db, session.id, session.now)?,
            "account": orders::account(&account),
            "quotes": orders::quotes(&account),
            "filled": orders::fills(&account.terms.symbol, &account.fills),
        }))
    }

    fn delete(&self, id: &str) -> Result<Value, Problem> {
        let db = self.db();
        let session = find(&db, id)?;
        let db = db.unchecked_transaction()?;
        db.execute("DELETE FROM actions WHERE session = ?1", [session.id])?;
        db.execute("DELETE FROM notes WHERE session = ?1", [session.id])?;
        db.execute("DELETE FROM report_versions WHERE session=?1", [session.id])?;
        db.execute("DELETE FROM replay_versions WHERE session=?1", [session.id])?;
        db.execute("DELETE FROM sessions WHERE id = ?1", [session.id])?;
        db.commit()?;
        self.accounts().remove(&session.id);
        Ok(json!({ "deleted": session.id }))
    }

    /// With `symbol`, another symbol at the session's `now`, for the watchlist.
    fn candles(&self, id: &str, query: &HashMap<String, String>) -> Result<Value, Problem> {
        api::known_only(query.keys(), &["symbol", "tf", "before", "limit", "snapshot"])?;
        let db = self.db();
        let session = find(&db, id)?;
        check_snapshot(&db, &session, query)?;
        let name = query.get("symbol").unwrap_or(&session.symbol);
        let source = self.archive.prices(&db, session.id, name)?;
        drop(db);
        let (symbol, minutes) = api::find_symbol(&source, name)?;
        let tf: Timeframe = api::needed(query, "tf")?.parse()?;
        let page = tv_sim::candles(minutes, session.now, tf, api::time(query, "before")?, api::limit(query)?);
        Ok(json!({
            "candles": api::rows(symbol, &page.candles),
            "more_before": page.more_before,
            "more_after": page.more_after,
            "now": session.now,
        }))
    }

    /// `{step: "5m"}`, `{back: "5m"}`, `{to: time}`, `{session: "london"}` (with `at: "08:00"` for an own start
    /// time) or `{price, limit}` with the limit in days. With `tf`, the chart's timeframe, the answer has the
    /// changed candles for that chart; without it they are for the step size. After `to`, `session` or `price`
    /// without `tf`, or when more than 5000 changed, `candles` is null and the browser loads them again.
    ///
    /// Jumps stop where an order fills or a position closes, and `stopped` says why. Those are `session`, `price`,
    /// `to`, and a `step` with `jump: true`. Going back takes away what the user did after the new time. If that
    /// undoes trades, the answer is 409 with their number until the call is repeated with `undo: true`.
    fn go(&self, id: &str, body: Result<Json<Value>, JsonRejection>) -> Result<Value, Problem> {
        let body = object(body)?;
        api::known_only(
            body.keys(),
            &["step", "back", "to", "session", "at", "price", "limit", "tf", "jump", "undo", "revision"],
        )?;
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
        if body.contains_key("jump") && !body.contains_key("step") {
            return Err("\"jump\" only goes with \"step\".".to_string().into());
        }
        let (jump, undo) = (yes(&body, "jump")?, yes(&body, "undo")?);
        let (step, back, to) = (timeframe(&body, "step")?, timeframe(&body, "back")?, time(&body, "to")?);
        let tf = timeframe(&body, "tf")?.or(step).or(back);

        // Held until the new time is saved, so two moves at once can't both start from the same place.
        let db = self.db();
        let session = find(&db, id)?;
        unchanged(&db, &session, body.get("revision"))?;
        let source = self.archive.prices(&db, session.id, &session.symbol)?;
        let (symbol, minutes) = api::find_symbol(&source, &session.symbol)?;
        // A jump that finds nothing still has to look for fills on the way, as far as it searched.
        let (mut now, missed) = if let Some(step) = step {
            (tv_sim::step_forward(minutes, session.now, step), None)
        } else if let Some(back) = back {
            (tv_sim::step_back(minutes, session.now, back), None)
        } else if let Some(time) = to {
            (self.reach(symbol, minutes, time)?, None)
        } else if body.contains_key("session") {
            next_session(&body, symbol, minutes, session.now)?
        } else {
            reach_price(&body, symbol, minutes, session.now)?
        };
        let terms = session.terms(symbol);
        let before = self.known(&db, &session)?;
        let at = |now| {
            if now < session.now {
                return Ok(tv_sim::play(&terms, minutes, &actions(&db, session.id)?, now)?);
            }
            let mut account = Account::clone(&before);
            account.advance(minutes, now);
            Ok::<_, Problem>(account)
        };
        let mut stopped = None;
        if now < session.now {
            let trades = before.trades_after(now);
            let discarded = actions(&db, session.id)?
                .iter()
                .filter(|(time, action)| {
                    *time > now
                        && matches!(action, Action::Place { .. } | Action::Change { .. } | Action::Cancel { .. })
                })
                .count();
            if !undo && (trades > 0 || discarded > 0) {
                let mut text = format!("Going back to {}", date(now));
                if trades > 0 {
                    let suffix = if trades == 1 { "" } else { "s" };
                    text += &format!(" undoes {trades} trade{suffix}.");
                }
                if discarded > 0 {
                    if trades > 0 {
                        text += " This";
                    }
                    let suffix = if discarded == 1 { "" } else { "s" };
                    text += &format!(" discards {discarded} order action{suffix}.");
                }
                return Err(Problem(StatusCode::CONFLICT, text));
            }
        }
        let mut account = at(now)?;
        if (jump || step.is_none())
            && let Some(time) = account.first_fill_after(session.now)
        {
            if time < now || missed.is_some() {
                now = time;
                account = at(now)?;
            }
            let reasons = account.fills.iter().filter(|f| f.time == time);
            stopped = Some(reasons.map(|f| orders::reason(symbol, f)).collect::<Vec<_>>().join(" "));
        } else if let Some(text) = missed {
            return Err(text.into());
        }
        let filled: Vec<_> = account.fills.iter().filter(|f| f.time > session.now).collect();

        let db = db.unchecked_transaction()?;
        db.execute("DELETE FROM actions WHERE session = ?1 AND time > ?2", params![session.id, now])?;
        // The number of an undone trade is given to the next one, which must not get its note.
        if now < session.now {
            for trade in notes(&db, session.id)?.into_keys().filter(|id| !account.fills.iter().any(|f| f.id == *id)) {
                db.execute("DELETE FROM notes WHERE session = ?1 AND trade = ?2", params![session.id, trade])?;
            }
        }
        db.execute("UPDATE sessions SET now = ?1 WHERE id = ?2", params![now, session.id])?;
        let revision = revision(&db, session.id, now)?;
        db.commit()?;
        let filled = orders::fills(symbol, filled);
        let account = self.remember(session.id, revision.clone(), account);
        let changed = tf.and_then(|tf| tv_sim::changed(minutes, session.now, now, tf, MOST));
        Ok(json!({
            "now": now,
            "revision": revision,
            "candles": changed.map(|c| api::rows(symbol, &c)),
            "account": orders::account(&account),
            "quotes": orders::quotes(&account),
            "filled": filled,
            "stopped": stopped,
        }))
    }

    /// See `orders::read` for what can be asked. Answers with the account and what filled at once.
    /// With `preview: true` the answer is the same but nothing is saved, and a refusal is `{refused: "why"}`.
    fn order(&self, id: &str, body: Result<Json<Value>, JsonRejection>) -> Result<Value, Problem> {
        let mut body = object(body)?;
        let preview = yes(&body, "preview")?;
        body.remove("preview");
        let expected = body.remove("revision");
        match self.place(id, &body, expected.as_ref(), preview) {
            Err(Problem(StatusCode::BAD_REQUEST, text)) if preview => Ok(json!({ "refused": text })),
            result => result,
        }
    }

    fn place(
        &self,
        id: &str,
        body: &Map<String, Value>,
        expected: Option<&Value>,
        preview: bool,
    ) -> Result<Value, Problem> {
        let ask = orders::read(body)?;
        // Held until it is saved, so the clock can't move in between.
        let db = self.db();
        let session = find(&db, id)?;
        unchanged(&db, &session, expected)?;
        let before = self.known(&db, &session)?;
        let new = before.actions(&ask)?;
        let mut account = Account::clone(&before);
        for action in &new {
            account.act(session.now, action)?;
        }
        let answer = |revision: &str| {
            json!({
                "now": session.now,
                "revision": revision,
                "account": orders::account(&account),
                "quotes": orders::quotes(&account),
                "filled": orders::fills(&account.terms.symbol, &account.fills[before.fills.len()..]),
            })
        };

        if preview {
            return Ok(answer(&revision(&db, session.id, session.now)?));
        }
        {
            let db = db.unchecked_transaction()?;
            for action in &new {
                let text = serde_json::to_string(action).map_err(|e| e.to_string())?;
                let row = params![session.id, session.now, text];
                db.execute("INSERT INTO actions (session, time, action) VALUES (?1, ?2, ?3)", row)?;
            }
            db.commit()?;
        }
        let revision = revision(&db, session.id, session.now)?;
        let answer = answer(&revision);
        self.remember(session.id, revision, account);
        Ok(answer)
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

    fn terms(&self, symbol: &Symbol) -> Terms {
        let slippage = (self.slippage * pip_points(symbol)).round() as i64;
        Terms { symbol: *symbol, balance: self.balance, commission: self.commission, slippage }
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

/// What the user did in this session, oldest first.
fn actions(db: &Connection, session: i64) -> Result<Vec<(u32, Action)>, Problem> {
    let mut query = db.prepare("SELECT time, action FROM actions WHERE session = ?1 ORDER BY id")?;
    let rows = query.query_map([session], |row| Ok((row.get(0)?, row.get::<_, String>(1)?)))?;
    rows.map(|row| {
        let (time, text) = row?;
        let damaged = |e| Problem(StatusCode::INTERNAL_SERVER_ERROR, format!("A saved order is damaged: {e}"));
        Ok((time, serde_json::from_str(&text).map_err(damaged)?))
    })
    .collect()
}

/// Its time and its last action. Actions are only added at the end or removed from it, and the number of a removed one
/// is never used again. So the last one tells which ones there are.
fn revision(db: &Connection, session: i64, now: u32) -> Result<String, Problem> {
    let query = "SELECT COALESCE(MAX(id), 0) FROM actions WHERE session = ?1";
    let last: i64 = db.query_row(query, [session], |row| row.get(0))?;
    let version: String =
        db.query_row("SELECT version FROM replay_versions WHERE session=?1", [session], |r| r.get(0))?;
    Ok(format!("{now}.{last}.{version}"))
}

fn snapshot(db: &Connection, session: &Session) -> Result<String, Problem> {
    let edits: i64 = db
        .query_row("SELECT edits FROM report_versions WHERE session=?1", [session.id], |r| r.get(0))
        .optional()?
        .unwrap_or_default();
    Ok(format!("{}.{edits}", revision(db, session.id, session.now)?))
}

fn check_snapshot(db: &Connection, session: &Session, query: &HashMap<String, String>) -> Result<(), Problem> {
    if let Some(expected) = query.get("snapshot")
        && *expected != snapshot(db, session)?
    {
        return Err(Problem(
            StatusCode::PRECONDITION_FAILED,
            "The replay or its notes changed. Refresh the report before exporting.".into(),
        ));
    }
    Ok(())
}

/// Refuses if the browser sent the revision it knows and the session has another one by now.
fn unchanged(db: &Connection, session: &Session, expected: Option<&Value>) -> Result<(), Problem> {
    let Some(expected) = expected else { return Ok(()) };
    let expected = expected.as_str().ok_or_else(|| format!("\"revision\" must be text, not {expected}."))?;
    if expected == revision(db, session.id, session.now)? {
        return Ok(());
    }
    let text = "This session was changed somewhere else, so nothing was done. This is how it is now.";
    Err(Problem(StatusCode::PRECONDITION_FAILED, text.to_string()))
}

fn save_note(db: &Connection, session: i64, trade: u32, text: &str, tags: &[String]) -> Result<Value, Problem> {
    let saved = serde_json::to_string(tags).map_err(|e| e.to_string())?;
    let row = params![session, trade, text, saved];
    db.execute("INSERT OR REPLACE INTO notes (session, trade, note, tags) VALUES (?1, ?2, ?3, ?4)", row)?;
    Ok(json!({ "id": trade, "note": text, "tags": tags }))
}

/// For each trade and order, beginning with number 1, the action that made it. The number of an action is never used
/// again, unlike that of a trade.
fn openings(db: &Connection, session: i64) -> Result<Vec<i64>, Problem> {
    let mut query = db.prepare("SELECT id FROM actions WHERE session = ?1 ORDER BY id")?;
    let ids = query.query_map([session], |row| row.get(0))?.collect::<Result<Vec<i64>, _>>()?;
    let made =
        |action: &Action| matches!(action, Action::Market { .. } | Action::Place { .. } | Action::Reverse { .. });
    Ok(ids.into_iter().zip(actions(db, session)?).filter(|(_, (_, action))| made(action)).map(|(id, _)| id).collect())
}

fn notes(db: &Connection, session: i64) -> Result<Notes, Problem> {
    let mut query = db.prepare("SELECT trade, note, tags FROM notes WHERE session = ?1")?;
    let rows = query.query_map([session], |row| Ok((row.get(0)?, row.get(1)?, row.get::<_, String>(2)?)))?;
    rows.map(|row| {
        let (trade, text, tags) = row?;
        let damaged = |e| Problem(StatusCode::INTERNAL_SERVER_ERROR, format!("A saved note is damaged: {e}"));
        Ok((trade, Note { text, tags: serde_json::from_str(&tags).map_err(damaged)? }))
    })
    .collect()
}

fn session_name(body: &Map<String, Value>) -> Result<&str, String> {
    let name = needed_text(body, "name")?.trim();
    if name.is_empty() { Err("Give the session a name.".to_string()) } else { Ok(name) }
}

pub fn pip_points(symbol: &Symbol) -> f64 {
    (symbol.pip * 10f64.powi(symbol.decimals as i32)).round()
}

pub fn object(body: Result<Json<Value>, JsonRejection>) -> Result<Map<String, Value>, String> {
    match body {
        Ok(Json(Value::Object(map))) => Ok(map),
        Ok(_) => Err("Send one JSON object.".to_string()),
        Err(e) => Err(format!("Send one JSON object. {}", e.body_text())),
    }
}

fn yes(body: &Map<String, Value>, name: &str) -> Result<bool, String> {
    let Some(value) = body.get(name) else { return Ok(false) };
    value.as_bool().ok_or_else(|| format!("\"{name}\" must be true or false, not {value}."))
}

pub fn needed_text<'a>(body: &'a Map<String, Value>, name: &str) -> Result<&'a str, String> {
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

/// Where a jump ends. If what it looks for never comes: how far it looked, and what to tell the user.
type Target = Result<(u32, Option<String>), String>;

fn next_session(body: &Map<String, Value>, symbol: &Symbol, minutes: &[Minute], now: u32) -> Target {
    let which: tv_sim::Session = needed_text(body, "session")?.parse()?;
    let at = if body.contains_key("at") {
        let text = needed_text(body, "at")?;
        NaiveTime::parse_from_str(text, "%H:%M")
            .map_err(|_| format!("\"at\" must be a time like 08:00, not \"{text}\"."))?
    } else {
        which.usual_start()
    };
    Ok(match tv_sim::next_session(minutes, now, which, at) {
        Some(time) => (time, None),
        None => {
            let text = format!("The {} prices end before that session starts again.", symbol.name);
            (tv_sim::move_to(minutes, FAR_FUTURE as u32).unwrap_or(now), Some(text))
        }
    })
}

/// The error must not tell anything about later prices: only what was asked.
fn reach_price(body: &Map<String, Value>, symbol: &Symbol, minutes: &[Minute], now: u32) -> Target {
    let price = amount(body, "price", 0.0)?;
    let days = &body["limit"];
    let days = days.as_u64().filter(|d| (1..=MOST_DAYS).contains(d));
    let days = days.ok_or_else(|| format!("\"limit\" must be a number of days from 1 to {MOST_DAYS}."))?;
    let points = (price * 2.0 * 10f64.powi(symbol.decimals as i32)).round() as i64;
    let until = now.saturating_add(days as u32 * 86400);
    Ok(tv_sim::reach_price(minutes, now, points, until).map(|time| (time, None)).unwrap_or_else(|| {
        let span = if days == 1 { "1 day".to_string() } else { format!("{days} days") };
        let price = format!("{price:.*}", symbol.decimals as usize);
        let text = format!("{} did not reach {price} within {span}. The clock has not moved.", symbol.name);
        (tv_sim::move_to(minutes, until).unwrap_or(now), Some(text))
    }))
}

fn date(time: u32) -> String {
    let time = chrono::DateTime::from_timestamp(time as i64, 0).unwrap_or_default();
    time.format("%Y-%m-%d %H:%M UTC").to_string()
}
