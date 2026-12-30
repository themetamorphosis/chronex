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

fn version(file: &Path) -> String {
    let bytes = fs::read(file).unwrap();
    ring::digest::digest(&ring::digest::SHA256, &bytes).as_ref().iter().map(|b| format!("{b:02x}")).collect()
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

    let versions = SYMBOLS.map(|symbol| version(&real_file(symbol)));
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
        let revision = format!("{now}.0.{}", versions[pick % 2]);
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
            "now": START + 60, "revision": format!("{}.0.{}", START + 60,version(&folder.0.join("history/EUR_USD_M1.csv.gz"))), "candles": null, "account": untouched(), "filled": [], "stopped": null,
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

/// Twelve days of prices that jump around, over a weekend and the change to summer time in New York.
fn random_prices(symbol: &Symbol) -> Vec<Minute> {
    let (mut price, size) = if symbol.id == "EUR_USD" { (110_000, 15) } else { (2_000_000, 300) };
    // Monday 4 March 2024.
    let first = 1_709_510_400;
    let open = |time: &u32| tv_core::market_open(symbol.id, *time) && fastrand::u32(..20) > 0;
    let times: Vec<u32> = (0..12 * 1440).map(|i| first + i * 60).filter(open).collect();
    let mut minute = |time| {
        let open = price;
        let close = open + fastrand::i32(-size..=size);
        let (high, low) = (open.max(close) + fastrand::i32(0..size), open.min(close) - fastrand::i32(0..size));
        price = close;
        let (bid, spread) = ([open, high, low, close], fastrand::i32(1..size));
        Minute { time, bid, ask: bid.map(|p| p + spread), volume: 1 + time % 7 }
    };
    times.into_iter().map(&mut minute).collect()
}

/// Random moves and trades. After each one, everything about the session is also asked from a server that has the same
/// saved work and no price at all after `now`. It can't know what comes later, so the answers have to be the same.
fn no_answer_knows_what_comes_later(seed: u64, moves: usize) -> [usize; 3] {
    fastrand::seed(seed);
    let folder = Folder::new();
    let prices = SYMBOLS.map(|s| (s, random_prices(&s)));
    let write = |folder: &Folder, s: &Symbol, minutes: &[Minute]| {
        let file = File::create(folder.0.join("history").join(s.file_name())).unwrap();
        tv_core::write(file, minutes, s.decimals).unwrap();
    };
    prices.iter().for_each(|(s, minutes)| write(&folder, s, minutes));
    let server = Server::start(&folder);
    let (symbol, minutes) = &prices[seed as usize % 2];
    let random_time = || fastrand::u32(minutes[3000].time..minutes[minutes.len() - 1].time);
    let body = json!({
        "name": "Test", "symbol": symbol.id, "start": random_time(), "commission": 7, "slippage": 0.3,
    });
    let id = ok(server.post("/api/sessions", &body))["id"].clone();
    let url = format!("/api/sessions/{id}");
    let (mut trades, mut undone, mut values) = (0, 0, 0);
    for _ in 0..moves {
        let step = ["1m", "7m", "15m", "1h", "4h", "D"][fastrand::usize(..6)];
        let mut body = match fastrand::u32(..8) {
            0..=4 => json!({ "step": step, "jump": fastrand::bool() }),
            5 | 6 => json!({ "back": step }),
            _ => json!({ "to": random_time() }),
        };
        let chart = ["1m", "5m", "45m", "4h", "D", "W"][fastrand::usize(..6)];
        body["tf"] = json!(chart);
        let (status, mut moved) = server.post(&format!("{url}/move"), &body);
        if status == 409 {
            body["undo"] = json!(true);
            moved = ok(server.post(&format!("{url}/move"), &body));
            undone += 1;
        }
        let side = ["buy", "sell"][fastrand::usize(..2)];
        let pips = || json!({ "pips": fastrand::u32(10..400) as f64 / 10.0 });
        let near = moved["quotes"]["bid"].as_f64().unwrap() * (1.0 + fastrand::i32(-9..10) as f64 / 10_000.0);
        let place =
            |how: &str| json!({ "place": how, "side": side, "lots": 0.3, "stop_loss": pips(), "target": pips() });
        let order = match fastrand::u32(..9) {
            0..=2 => place("market"),
            3 | 4 => {
                let mut order = place(["limit", "stop"][fastrand::usize(..2)]);
                order["price"] = json!((near * 1000.0).round() / 1000.0);
                order
            }
            5 => json!({ "close": "all" }),
            6 => json!({ "close": fastrand::u32(1..9), "lots": 0.1 }),
            7 => json!({ "reverse": fastrand::u32(1..9) }),
            _ => json!({ "break_even": fastrand::u32(1..9) }),
        };
        // Some aren't possible, which is fine: then nothing happens.
        assert!([200, 400].contains(&server.post(&format!("{url}/orders"), &order).0), "{order}");

        let now = ok(server.get(&url))["now"].as_u64().unwrap() as u32;
        let short = Folder::new();
        for (s, minutes) in &prices {
            write(&short, s, &minutes[..minutes.partition_point(|m| m.time + 60 <= now)]);
        }
        fs::copy(folder.0.join("app.db"), short.0.join("app.db")).unwrap();
        // Pin the independent control server to the truncated fixture, never the complete file.
        rusqlite::Connection::open(short.0.join("app.db")).unwrap().execute("DELETE FROM replay_versions", []).unwrap();
        let full_hash = version(&folder.0.join("history").join(symbol.file_name()));
        let short_hash = version(&short.0.join("history").join(symbol.file_name()));
        let short = (Server::start(&short), short);
        let zone = ["UTC", "Asia/Tokyo", "America/New_York"][fastrand::usize(..3)];
        let ask = [
            json!({ "kind": "ema", "length": 9 }),
            json!({ "kind": "rsi", "length": 14 }),
            json!({ "kind": "atr", "length": 14 }),
            json!({ "kind": "macd", "fast": 3, "slow": 7, "signal": 4 }),
            json!({ "kind": "bollinger", "length": 5, "width": 2 }),
            json!({ "kind": "vwap" }),
            json!({ "kind": "previous" }),
            json!({ "kind": "hours", "zone": "Asia/Tokyo", "start": "08:00", "end": "14:00" }),
            json!({ "kind": "moment", "zone": "Europe/London", "at": "07:00" }),
        ];
        let ask = Value::from(ask.to_vec()).to_string().replace('"', "%22");
        let from = now - fastrand::u32(60..200_000);
        let until = now + fastrand::u32(0..200_000);
        let times: Vec<_> = (0..20).map(|_| (now - 200_000 + fastrand::u32(..400_000)).to_string()).collect();
        let times = times.join(",");
        let about = format!("symbol={}&tf={chart}&session={id}", symbol.id);
        for path in [
            format!("{url}/account"),
            format!("{url}/results?zone={zone}"),
            format!("{url}/trades.csv?zone={zone}"),
            format!("{url}/candles?tf={chart}&limit=300"),
            format!("/api/indicators?{about}&from={from}&until={until}&ask={ask}"),
            format!("/api/indicators?{about}&from={from}&until={until}&ask={ask}&candles=heikin"),
            format!("/api/drawings/places?{about}&times={times}"),
            format!("/api/drawings/places?{about}&times={times}&around=true"),
            format!("/api/drawings/places?{about}&times={times}&back={}", fastrand::u32(..5000)),
        ] {
            let found = ok(server.get(&path));
            let mut control = ok(short.0.get(&path));
            for key in ["revision", "snapshot"] {
                if let Some(token) = control[key].as_str() {
                    assert!(token.contains(&short_hash));
                    control[key] = json!(token.replace(&short_hash, &full_hash));
                }
            }
            assert!(found == control, "seed {seed}: {path} at {now} knows something later: {found}");
            values += found["times"].as_array().map_or(0, Vec::len);
        }
        trades = trades.max(ok(server.get(&format!("{url}/results")))["trades"].as_array().unwrap().len());
    }
    [trades, undone, values]
}

#[test]
fn results_the_file_indicators_and_drawings_know_nothing_later_either() {
    let found = std::thread::scope(|scope| {
        let jobs: Vec<_> =
            (0..4).map(|seed| scope.spawn(move || no_answer_knows_what_comes_later(seed, 250))).collect();
        jobs.into_iter().map(|job| job.join().unwrap()).collect::<Vec<_>>()
    });
    for [trades, undone, values] in &found {
        assert!(*trades > 3 && *undone > 5 && *values > 5000, "too little happened: {found:?}");
    }
}

/// What a position went through is worked out once, not for every preview and step.
#[test]
fn an_old_position_makes_nothing_slower() {
    let folder = Folder::real();
    let server = Server::start(&folder);
    let session = |start: u32| server.create("EUR_USD", start)["id"].clone();
    let end = START + 2 * 365 * 86400;
    let (old, new) = (session(START), session(end));
    let order = json!({ "place": "market", "side": "buy", "units": 1 });
    ok(server.post(&format!("/api/sessions/{old}/orders"), &order));
    ok(server.post(&format!("/api/sessions/{old}/move"), &json!({ "step": "12M" })));
    ok(server.post(&format!("/api/sessions/{old}/move"), &json!({ "to": end })));
    ok(server.post(&format!("/api/sessions/{new}/orders"), &order));
    let mut preview = order.clone();
    preview["preview"] = json!(true);
    // The quickest of many, so that whatever else the computer does isn't counted.
    let quickest = |id: &Value, what: &str, body: &Value| {
        let once = |_| {
            let start = std::time::Instant::now();
            ok(server.post(&format!("/api/sessions/{id}/{what}"), body));
            start.elapsed()
        };
        (0..40).map(once).min().unwrap()
    };
    for (what, body) in [("orders", &preview), ("move", &json!({ "step": "1m" }))] {
        let [old, new] = [&old, &new].map(|id| quickest(id, what, body));
        assert!(old < new * 3, "{what} takes {old:?} with an old position and {new:?} with a new one");
    }
}
