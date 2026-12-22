//! Runs the real program and uses its session calls. Saved sessions go to a temporary folder, never to `data/`.

use std::{
    fs::{self, File},
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicUsize, Ordering::SeqCst},
};

use serde_json::{Value, json};
use tv_core::{Minute, SYMBOLS, Symbol, Timeframe};

const ALL: [&str; 18] =
    ["1m", "2m", "3m", "5m", "10m", "15m", "30m", "45m", "1h", "2h", "3h", "4h", "D", "W", "1M", "3M", "6M", "12M"];

/// Wednesday 14 February 2024, 13:30 UTC.
const START: u32 = 1_707_917_400;

/// A data folder of its own, gone at the end.
struct Folder(PathBuf);

impl Folder {
    fn new() -> Folder {
        static COUNT: AtomicUsize = AtomicUsize::new(0);
        let name = format!("chronex-sessions-{}-{}", std::process::id(), COUNT.fetch_add(1, SeqCst));
        let path = std::env::temp_dir().join(name);
        fs::create_dir_all(path.join("history")).unwrap();
        fs::write(path.join("index.html"), "").unwrap();
        Folder(path)
    }

    /// The real prices, only read.
    fn real() -> Folder {
        let folder = Folder::new();
        for s in SYMBOLS {
            std::os::unix::fs::symlink(real_file(s), folder.0.join("history").join(s.file_name())).unwrap();
        }
        folder
    }

    /// Two hours of made-up prices, which load at once.
    fn small() -> Folder {
        let folder = Folder::new();
        for s in SYMBOLS {
            let minutes: Vec<_> = (0..120)
                .map(|i| Minute { time: START + i * 60, bid: [107112; 4], ask: [107113; 4], volume: 1 })
                .collect();
            let file = File::create(folder.0.join("history").join(s.file_name())).unwrap();
            tv_core::write(file, &minutes, s.decimals).unwrap();
        }
        folder
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn real_file(symbol: Symbol) -> PathBuf {
    let data = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/history");
    data.canonicalize().unwrap().join(symbol.file_name())
}

struct Server {
    child: Child,
    url: String,
    web: ureq::Agent,
}

impl Drop for Server {
    /// Stops it the hard way, as a crash or a power cut would.
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Server {
    fn start(folder: &Folder) -> Server {
        let mut child = Command::new(env!("CARGO_BIN_EXE_chronex"))
            .args(["serve", "--port", "0", "--data"])
            .arg(&folder.0)
            .arg("--web")
            .arg(&folder.0)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let url = line.trim().strip_prefix("Running at ").expect("the server didn't start").to_string();
        let web = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        Server { child, url, web }
    }

    fn get(&self, path: &str) -> (u16, Value) {
        read(self.web.get(format!("{}{path}", self.url)).call())
    }

    fn delete(&self, path: &str) -> (u16, Value) {
        read(self.web.delete(format!("{}{path}", self.url)).call())
    }

    fn post(&self, path: &str, body: &Value) -> (u16, Value) {
        let request = self.web.post(format!("{}{path}", self.url)).header("content-type", "application/json");
        read(request.send(body.to_string()))
    }

    fn create(&self, symbol: &str, start: u32) -> Value {
        ok(self.post("/api/sessions", &json!({ "name": "Test", "symbol": symbol, "start": start })))
    }
}

fn read(reply: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> (u16, Value) {
    let mut reply = reply.unwrap();
    let text = reply.body_mut().with_config().limit(1 << 26).read_to_string().unwrap();
    (reply.status().as_u16(), serde_json::from_str(&text).unwrap_or(Value::String(text)))
}

fn ok((status, body): (u16, Value)) -> Value {
    assert_eq!(status, 200, "{body}");
    body
}

/// The account of a session without any orders.
fn untouched() -> Value {
    json!({ "balance": 10000.0, "equity": 10000.0, "orders": [], "positions": [] })
}

fn rows(symbol: &Symbol, candles: &[tv_core::Candle]) -> Vec<Value> {
    let p = |price| symbol.middle(price);
    candles.iter().map(|c| json!([c.time, p(c.open), p(c.high), p(c.low), p(c.close), c.volume])).collect()
}

/// 1000 random moves on both symbols. Every answer must be what a server would give whose price file
/// really stopped at `now`, so a single later minute in any candle, or in `more_after`, fails the test.
#[test]
fn no_answer_has_a_minute_after_now() {
    let folder = Folder::real();
    let (server, prices) = std::thread::scope(|scope| {
        let server = scope.spawn(|| Server::start(&folder));
        let load = |s: Symbol| tv_core::read(File::open(real_file(s)).unwrap(), s.decimals).unwrap();
        let jobs = SYMBOLS.map(|s| scope.spawn(move || (s, load(s))));
        (server.join().unwrap(), jobs.map(|job| job.join().unwrap()))
    });
    fastrand::seed(6);
    let random_time = |minutes: &[Minute]| fastrand::u32(minutes[0].time + 60..minutes[minutes.len() - 1].time);

    let mut sessions: Vec<Value> = Vec::new();
    for i in 0..6 {
        let (symbol, minutes) = &prices[i % 2];
        let start = random_time(minutes);
        let session = server.create(symbol.id, start);
        let now = session["now"].as_u64().unwrap() as u32;
        assert!(now <= start && session["start"] == session["now"]);
        sessions.push(session);
    }

    let (mut moves_with_candles, mut compared) = (0, 0);
    for _ in 0..1000 {
        let pick = fastrand::usize(..sessions.len());
        let session = &mut sessions[pick];
        let url = format!("/api/sessions/{}", session["id"]);
        let (symbol, minutes) = prices.iter().find(|(s, _)| session["symbol"] == s.id).unwrap();
        let old = session["now"].as_u64().unwrap() as u32;
        let seen = minutes.iter().take_while(|m| m.time + 60 <= old).count();

        // Where the clock must end up, worked out by walking over the minutes.
        let step = ALL[fastrand::usize(..ALL.len())];
        let step_tf: Timeframe = step.parse().unwrap();
        let (mut body, seen) = match fastrand::u32(..5) {
            0 | 1 => {
                let end = minutes.get(seen).map_or(0, |m| step_tf.candle_at(m.time).1);
                let more = minutes[seen..].iter().take_while(|m| m.time < end).count();
                (json!({ "step": step }), seen + more)
            }
            2 | 3 => {
                let start = step_tf.candle_at(minutes[seen - 1].time).0;
                let less = minutes[..seen].iter().rev().take_while(|m| m.time >= start).count();
                (json!({ "back": step }), if less == seen { seen } else { seen - less })
            }
            _ => {
                let time = random_time(minutes);
                (json!({ "to": time }), minutes.iter().take_while(|m| m.time + 60 <= time).count())
            }
        };
        let past = &minutes[..seen];
        let now = past[seen - 1].time + 60;
        let chart = ALL[fastrand::usize(..ALL.len())];
        body["tf"] = json!(chart);
        let whole = |limit| tv_core::candles(past, chart.parse().unwrap(), None, None, limit);

        let moved = ok(server.post(&format!("{url}/move"), &body));
        assert_eq!(moved["now"], now, "{body} from {old}");
        let last = past[seen - 1];
        let quotes = [last.bid, last.ask].map(|p| p[3] as f64 / 10f64.powi(symbol.decimals as i32));
        assert_eq!([&moved["quotes"]["bid"], &moved["quotes"]["ask"]], [&json!(quotes[0]), &json!(quotes[1])]);
        assert_eq!(moved["quotes"].as_object().unwrap().len(), 3);
        let account = ok(server.get(&format!("{url}/account")));
        let revision = format!("{now}.0");
        let known = json!({
            "now": now, "account": untouched(), "quotes": moved["quotes"], "filled": [], "revision": revision,
        });
        assert_eq!(account, known);
        assert_eq!(moved["revision"], revision);
        assert_eq!(moved.as_object().unwrap().len(), 7, "something new in the answer: check it here too");
        assert_eq!((&moved["account"], &moved["filled"], &moved["stopped"]), (&untouched(), &json!([]), &Value::Null));
        let expected = rows(symbol, &whole(5000).candles);
        match moved["candles"].as_array() {
            Some(changed) => {
                assert!(!changed.is_empty() && expected.ends_with(changed), "{body} from {old}");
                moves_with_candles += 1;
            }
            None => assert_eq!(expected.len(), 5000, "{body} from {old}"),
        }

        session["now"] = json!(now);
        assert_eq!(ok(server.get(&url)), *session);

        let limit = fastrand::usize(1..400);
        // Sometimes a page further back, sometimes one that asks for later times.
        let before = (fastrand::u32(..3) == 0).then(|| random_time(minutes));
        let page = tv_core::candles(past, chart.parse().unwrap(), before, None, limit);
        let before = before.map_or(String::new(), |t| format!("&before={t}"));
        let found = ok(server.get(&format!("{url}/candles?tf={chart}&limit={limit}{before}")));
        let expected = json!({
            "candles": rows(symbol, &page.candles),
            "more_before": page.more_before,
            "more_after": page.more_after,
            "now": now,
        });
        assert!(found == expected, "{chart}{before} at {now}");
        compared += page.candles.len();
    }
    assert!(moves_with_candles > 500 && compared > 50_000, "{moves_with_candles} moves, {compared} candles");

    sessions.reverse();
    assert_eq!(ok(server.get("/api/sessions")), Value::Array(sessions));

    // The golden unfinished candles once more, as the browser gets them.
    let golden: Value = serde_json::from_str(include_str!("../../../docs/golden.json")).unwrap();
    let mut passed = 0;
    for g in golden["partial"].as_array().unwrap() {
        let time = g["now"].as_str().unwrap().replace('Z', ":00Z");
        let now = chrono::DateTime::parse_from_rfc3339(&time).unwrap().timestamp() as u32;
        let session = server.create(g["symbol"].as_str().unwrap(), now);
        let tf = g["tf"].as_str().unwrap();
        let page = ok(server.get(&format!("/api/sessions/{}/candles?tf={tf}&limit=1", session["id"])));
        for (i, key) in ["open", "high", "low", "close"].iter().enumerate() {
            assert_eq!(page["candles"][0][i + 1].as_f64(), g[key].as_f64(), "{g}");
        }
        passed += 1;
    }
    assert_eq!(passed, 14);
}

/// The watchlist shows the other symbol too, at the time of the session.
#[test]
fn the_other_symbol_is_cut_off_at_the_same_time() {
    let folder = Folder::real();
    let server = Server::start(&folder);
    let gold = SYMBOLS.into_iter().find(|s| s.id == "XAU_USD").unwrap();
    let minutes = tv_core::read(File::open(real_file(gold)).unwrap(), gold.decimals).unwrap();
    server.create("EUR_USD", START + 17 * 60);
    fastrand::seed(7);
    for _ in 0..50 {
        let time = fastrand::u32(minutes[0].time + 86_400..minutes[minutes.len() - 1].time);
        let now = ok(server.post("/api/sessions/1/move", &json!({ "to": time })))["now"].as_u64().unwrap() as u32;
        let past: Vec<_> = minutes.iter().take_while(|m| m.time + 60 <= now).copied().collect();
        for tf in ["1m", "4h", "D"] {
            let page = tv_core::candles(&past, tf.parse().unwrap(), None, None, 400);
            let expected = json!({
                "candles": rows(&gold, &page.candles), "more_before": page.more_before, "more_after": page.more_after,
                "now": now,
            });
            let found = ok(server.get(&format!("/api/sessions/1/candles?symbol=XAU_USD&tf={tf}&limit=400")));
            assert!(found == expected, "{tf} at {now}");
        }
    }
    let (status, answer) = server.get("/api/sessions/1/candles?symbol=GBP_USD&tf=D");
    assert!(status == 400 && answer["error"].as_str().unwrap().contains("GBP_USD"), "{answer}");
}

#[test]
fn a_restart_keeps_the_sessions() {
    let folder = Folder::small();
    let server = Server::start(&folder);
    let body = json!({
        "name": " London ", "symbol": "XAU_USD", "start": START + 630, "balance": 2500.5, "commission": 7, "slippage": 0.2,
    });
    let mut session = ok(server.post("/api/sessions", &body));
    let expected = json!({
        "id": 1, "name": "London", "symbol": "XAU_USD", "start": START + 600, "now": START + 600,
        "balance": 2500.5, "commission": 7.0, "slippage": 0.2,
    });
    assert_eq!(session, expected);
    let moved = ok(server.post("/api/sessions/1/move", &json!({ "step": "15m" })));
    assert_eq!(moved["now"], START + 900);
    drop(server);

    let server = Server::start(&folder);
    session["now"] = json!(START + 900);
    assert_eq!(ok(server.get("/api/sessions")), json!([session]));
    let candles = ok(server.get("/api/sessions/1/candles?tf=15m"));
    assert_eq!(candles["candles"].as_array().unwrap().len(), 1);
    let moved = ok(server.post("/api/sessions/1/move", &json!({ "back": "5m" })));
    assert_eq!(moved["now"], START + 600);

    // A deleted session stays deleted, and its number isn't used again.
    let other = server.create("EUR_USD", START + 600);
    assert_eq!(other["id"], 2);
    assert_eq!(
        (&other["balance"], &other["commission"], &other["slippage"]),
        (&json!(10000.0), &json!(0.0), &json!(0.0))
    );
    assert_eq!(ok(server.delete("/api/sessions/2")), json!({ "deleted": 2 }));
    drop(server);
    let server = Server::start(&folder);
    assert_eq!(server.get("/api/sessions/2").0, 400);
    assert_eq!(server.create("EUR_USD", START + 600)["id"], 3);
}

#[test]
fn moving_past_the_ends() {
    let folder = Folder::small();
    let server = Server::start(&folder);
    server.create("EUR_USD", START + 600);
    let go = |body: Value| ok(server.post("/api/sessions/1/move", &body));
    let end = START + 7200;
    assert_eq!(go(json!({ "to": 9_999_999_999_999i64, "tf": "1h" }))["now"], end);
    assert_eq!(go(json!({ "step": "1h" }))["now"], end);
    // Without a timeframe there is no saying which candles changed.
    assert_eq!(
        go(json!({ "to": START + 60 })),
        json!({
            "now": START + 60, "revision": format!("{}.0", START + 60), "candles": null, "account": untouched(), "filled": [], "stopped": null,
            "quotes": { "bid": 1.07112, "ask": 1.07113, "spread": 0.1 },
        })
    );
    assert_eq!(go(json!({ "back": "1h" }))["now"], START + 60);
}

#[test]
fn mistakes_are_explained() {
    let folder = Folder::small();
    let server = Server::start(&folder);
    server.create("EUR_USD", START + 600);
    let new = |name: &str, value: Value| {
        let mut body = json!({ "name": "Test", "symbol": "EUR_USD", "start": START + 600 });
        body[name] = value;
        body
    };
    let sessions = "/api/sessions";
    let go = "/api/sessions/1/move";
    for (path, body, word) in [
        (sessions, json!([]), "object"),
        (sessions, json!({ "name": "Test", "symbol": "EUR_USD" }), "start"),
        (sessions, json!({ "name": "Test", "start": START + 600 }), "symbol"),
        (sessions, new("name", json!("  ")), "name"),
        (sessions, new("name", json!(5)), "text"),
        (sessions, new("symbol", json!("GBP_USD")), "GBP_USD"),
        (sessions, new("start", json!("today")), "today"),
        (sessions, new("start", json!(START)), "begin at 2024-02-14 13:30 UTC"),
        (sessions, new("start", json!(START + 7200)), "end at 2024-02-14 15:30 UTC"),
        (sessions, new("balance", json!(0)), "balance"),
        (sessions, new("commission", json!(-1)), "commission"),
        (sessions, new("slippage", json!("a lot")), "slippage"),
        (sessions, new("slippage", json!(0.25)), "0.1"),
        (sessions, new("leverage", json!(30)), "leverage"),
        (go, json!({}), "exactly one"),
        (go, json!({ "step": "5m", "back": "5m" }), "exactly one"),
        (go, json!({ "step": "5x" }), "5x"),
        (go, json!({ "step": "5m", "tf": 5 }), "tf"),
        (go, json!({ "to": START }), "begin at"),
        (go, json!({ "price": 1.1 }), "price"),
        ("/api/sessions/9/move", json!({ "step": "5m" }), "no session"),
    ] {
        let (status, answer) = server.post(path, &body);
        assert_eq!(status, 400, "{path} {body}: {answer}");
        assert!(answer["error"].as_str().unwrap().contains(word), "{path} {body}: {answer}");
    }
    for (path, word) in [
        ("/api/sessions/9", "no session"),
        ("/api/sessions/first", "first"),
        ("/api/sessions/1/candles", "tf"),
        ("/api/sessions/1/candles?tf=5m&after=1", "after"),
        ("/api/sessions/1/candles?tf=5m&limit=5001", "5000"),
    ] {
        let (status, answer) = server.get(path);
        assert_eq!(status, 400, "{path}: {answer}");
        assert!(answer["error"].as_str().unwrap().contains(word), "{path}: {answer}");
    }
    assert_eq!(server.delete("/api/sessions/9").0, 400);
    // No mistake moved or removed anything.
    let session = ok(server.get("/api/sessions/1"));
    assert_eq!(session["now"], START + 600);
}

#[test]
fn jumps_to_a_session_and_to_a_price() {
    let folder = Folder::real();
    let server = Server::start(&folder);
    let at = |text: &str| chrono::DateTime::parse_from_rfc3339(text).unwrap().timestamp() as u32;
    let id = server.create("EUR_USD", at("2024-06-12T03:00:00Z"))["id"].as_i64().unwrap();
    let go = |body: Value| server.post(&format!("/api/sessions/{id}/move"), &body);
    let now = || ok(server.get(&format!("/api/sessions/{id}")))["now"].as_u64().unwrap() as u32;

    let answer = ok(go(json!({ "session": "london", "tf": "1h" })));
    assert_eq!(answer["now"], at("2024-06-12T07:00:00Z"));
    assert_eq!(answer["candles"].as_array().unwrap().last().unwrap()[0], at("2024-06-12T06:00:00Z"));
    assert_eq!(ok(go(json!({ "session": "new_york" })))["now"], at("2024-06-12T12:00:00Z"));
    assert_eq!(ok(go(json!({ "session": "london", "at": "09:30" })))["now"], at("2024-06-13T08:30:00Z"));

    // Never reached: it says so, and nothing moves.
    let before = now();
    let (status, body) = go(json!({ "price": 2.5, "limit": 7 }));
    assert_eq!(status, 400);
    assert_eq!(body["error"], "EUR/USD did not reach 2.50000 within 7 days. The clock has not moved.");
    assert_eq!(now(), before);

    let last = ok(server.get(&format!("/api/sessions/{id}/candles?tf=1m&limit=1")))["candles"][0][4].as_f64().unwrap();
    let target = last + 0.0030;
    let after = ok(go(json!({ "price": target, "limit": 30 })));
    let candles = ok(server.get(&format!("/api/sessions/{id}/candles?tf=1m&limit=5000")));
    let candles = candles["candles"].as_array().unwrap();
    // The last minute reaches it and none before it does.
    let (reached, earlier) = candles.split_last().unwrap();
    assert!(reached[2].as_f64().unwrap() >= target - 1e-9);
    assert!(
        earlier.iter().filter(|c| c[0].as_u64().unwrap() as u32 >= before).all(|c| c[2].as_f64().unwrap() < target)
    );
    assert_eq!(after["now"].as_u64().unwrap(), reached[0].as_u64().unwrap() + 60);

    for (body, word) in [
        (json!({ "session": "paris" }), "paris"),
        (json!({ "session": "asia", "at": "25:00" }), "25:00"),
        (json!({ "step": "1m", "at": "08:00" }), "at"),
        (json!({ "price": 1.1 }), "limit"),
        (json!({ "price": 1.1, "limit": 0 }), "limit"),
        (json!({ "price": "high", "limit": 1 }), "price"),
        (json!({ "session": "asia", "price": 1.1, "limit": 1 }), "exactly one"),
    ] {
        let (status, reply) = go(body.clone());
        assert_eq!(status, 400, "{body}");
        assert!(reply["error"].as_str().unwrap().contains(word), "{body}: {reply}");
    }
}
