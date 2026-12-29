//! The orders call and moves with trades, through the real program. Everything is saved in a temporary folder.
//! The fill rules themselves are tested in `crates/sim`.

use std::{
    fs::{self, File},
    io::{BufRead, BufReader},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicUsize, Ordering::SeqCst},
};

use serde_json::{Value, json};
use tv_core::{Minute, SYMBOLS, Symbol};

/// Wednesday 14 February 2024, 13:30 UTC.
const START: u32 = 1_707_917_400;

/// Two hours: the bid stays at 1.10000 for an hour, falls to 1.09800 in minute 61 and rises to 1.10500 in minute 91.
/// The ask is 1 pip higher. Gold has the same shape, at 2000.00 with a spread of $0.10.
struct App {
    folder: PathBuf,
    child: Option<Child>,
    url: String,
    web: ureq::Agent,
}

/// See `App`.
fn usual(s: &Symbol) -> Vec<Minute> {
    let base = if s.id == "EUR_USD" { 110_000 } else { 2_000_000 };
    let minute = |i: u32| {
        let p = |up| [base + up; 4];
        let bid = match i {
            ..60 => p(0),
            60 => [base, base, base - 200, base - 200],
            61..90 => p(-200),
            90 => [base - 200, base + 500, base - 200, base + 500],
            _ => p(500),
        };
        let spread = if s.id == "EUR_USD" { 10 } else { 100 };
        Minute { time: START + i * 60, bid, ask: bid.map(|p| p + spread), volume: 1 }
    };
    (0..120).map(minute).collect()
}

impl App {
    fn version(&self) -> String {
        let bytes = fs::read(self.folder.join("history/EUR_USD_M1.csv.gz")).unwrap();
        ring::digest::digest(&ring::digest::SHA256, &bytes).as_ref().iter().map(|b| format!("{b:02x}")).collect()
    }
    fn new() -> App {
        App::with(usual)
    }

    fn with(prices: impl Fn(&Symbol) -> Vec<Minute>) -> App {
        static COUNT: AtomicUsize = AtomicUsize::new(0);
        let name = format!("chronex-orders-{}-{}", std::process::id(), COUNT.fetch_add(1, SeqCst));
        let folder = std::env::temp_dir().join(name);
        fs::create_dir_all(folder.join("history")).unwrap();
        fs::write(folder.join("index.html"), "").unwrap();
        for s in SYMBOLS {
            let file = File::create(folder.join("history").join(s.file_name())).unwrap();
            tv_core::write(file, &prices(&s), s.decimals).unwrap();
        }
        let web = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let mut app = App { folder, child: None, url: String::new(), web };
        app.start();
        app
    }

    /// Kills it if it runs, as a power cut would, and starts it again on the same folder.
    fn start(&mut self) {
        self.stop();
        let mut child = Command::new(env!("CARGO_BIN_EXE_chronex"))
            .args(["serve", "--port", "0", "--data"])
            .arg(&self.folder)
            .arg("--web")
            .arg(&self.folder)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        self.url = line.trim().strip_prefix("Running at ").expect("the server didn't start").to_string();
        self.child = Some(child);
    }

    fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn try_post(&self, path: &str, body: Value) -> (u16, Value) {
        let request = self.web.post(format!("{}{path}", self.url)).header("content-type", "application/json");
        let mut reply = request.send(body.to_string()).unwrap();
        let text = reply.body_mut().read_to_string().unwrap();
        (reply.status().as_u16(), serde_json::from_str(&text).unwrap_or(Value::String(text)))
    }

    fn post(&self, path: &str, body: Value) -> Value {
        let (status, answer) = self.try_post(path, body);
        assert_eq!(status, 200, "{answer}");
        answer
    }

    fn try_get(&self, path: &str) -> (u16, String) {
        let mut reply = self.web.get(format!("{}{path}", self.url)).call().unwrap();
        (reply.status().as_u16(), reply.body_mut().read_to_string().unwrap())
    }

    fn get(&self, path: &str) -> Value {
        let (status, text) = self.try_get(path);
        assert_eq!(status, 200, "{text}");
        serde_json::from_str(&text).unwrap()
    }

    fn change(&self, how: &str, path: &str, body: Value) -> (u16, Value) {
        let url = format!("{}{path}", self.url);
        let request = if how == "PUT" { self.web.put(url) } else { self.web.patch(url) };
        let mut reply = request.header("content-type", "application/json").send(body.to_string()).unwrap();
        (reply.status().as_u16(), serde_json::from_str(&reply.body_mut().read_to_string().unwrap()).unwrap())
    }

    /// Session 1, at minute 10.
    fn session(&self, symbol: &str, commission: f64) {
        let body = json!({ "name": "T", "symbol": symbol, "start": START + 600, "commission": commission });
        assert_eq!(self.post("/api/sessions", body)["id"], 1);
    }

    fn go(&self, body: Value) -> Value {
        self.post("/api/sessions/1/move", body)
    }

    fn order(&self, body: Value) -> Value {
        self.post("/api/sessions/1/orders", body)
    }

    fn account(&self) -> Value {
        self.go(json!({ "step": "1m" }))["account"].clone()
    }
}

impl Drop for App {
    fn drop(&mut self) {
        self.stop();
        let _ = fs::remove_dir_all(&self.folder);
    }
}

fn after(minutes: u32) -> u32 {
    START + minutes * 60
}

#[test]
fn a_trade_from_order_to_stop_loss() {
    let app = App::new();
    app.session("EUR_USD", 7.0);
    let answer = app.order(json!({
        "place": "market", "side": "buy", "risk": 100, "stop_loss": { "pips": 10 }, "target": { "r": 3 },
    }));
    // Bought at the ask 1.10010. $100 / 0.0010 = 100,000 = 1 lot. 3 x 10 pips up is 1.10310.
    // Open: the spread of $10 and half of the $7.
    assert_eq!(
        answer,
        json!({
            "account": {
                "balance": 10000.0, "equity": 9986.5, "orders": [],
                "positions": [{
                    "id": 1, "side": "buy", "entry": 1.1001, "opened": after(10), "units": 100000, "lots": 1.0,
                    "stop_loss": 1.0991, "target": 1.1031, "risk": 100.0, "profit": -13.5,
                    // 1 pip of spread. At either end the whole $7 is paid: -$107 and $293.
                    "pips": -1.0, "r": -0.135,
                    "at_stop": { "profit": -107.0, "pips": -10.0, "r": -1.07 },
                    "at_target": { "profit": 293.0, "pips": 30.0, "r": 2.93 },
                }],
            },
            "now": after(10), "revision": format!("{}.1.{}", after(10), app.version()),
            "quotes": { "bid": 1.1, "ask": 1.1001, "spread": 1.0 },
            "filled": [{
                "time": after(10), "id": 1, "what": "market", "side": "buy", "price": 1.1001, "units": 100000,
                "lots": 1.0, "profit": null, "unclear": false,
            }],
        })
    );
    // A step doesn't stop halfway. The stop loss is hit in minute 61: -$100 and the $7.
    let answer = app.go(json!({ "step": "D" }));
    assert_eq!(answer["now"], after(120));
    assert_eq!(answer["stopped"], Value::Null);
    assert_eq!(answer["account"], json!({ "balance": 9893.0, "equity": 9893.0, "orders": [], "positions": [] }));
    assert_eq!(
        answer["filled"],
        json!([{
            "time": after(61), "id": 1, "what": "stop_loss", "side": "buy", "price": 1.0991, "units": 100000,
            "lots": 1.0, "profit": -107.0, "unclear": false,
        }])
    );
}

#[test]
fn every_kind_of_jump_stops_where_something_fills() {
    let app = App::new();
    app.session("EUR_USD", 0.0);
    app.order(json!({ "place": "limit", "side": "buy", "price": 1.099, "lots": 1, "target": { "pips": 40 } }));
    for jump in [
        json!({ "to": after(110) }),
        json!({ "step": "D", "jump": true }),
        json!({ "price": 1.104, "limit": 1 }),
        // Never reached within the prices there are, but the order fills on the way there.
        json!({ "price": 1.5, "limit": 1 }),
        json!({ "session": "asia" }),
    ] {
        let answer = app.go(jump.clone());
        assert_eq!(answer["now"], after(61), "{jump}");
        assert_eq!(answer["stopped"], "Limit order 1 filled at 1.09900.", "{jump}");
        assert_eq!((answer["filled"].as_array().unwrap().len(), &answer["filled"][0]["what"]), (1, &json!("limit")));
        // On from there: the target 1.10300 is hit in minute 91.
        let answer = app.go(json!({ "to": after(110) }));
        assert_eq!(
            (&answer["now"], &answer["stopped"]),
            (&json!(after(91)), &json!("Target of trade 1 filled at 1.10300."))
        );
        assert_eq!(answer["account"]["balance"], 10400.0);
        // Nothing left to stop for.
        let answer = app.go(json!({ "to": after(110) }));
        assert_eq!(
            (&answer["now"], &answer["stopped"], &answer["filled"]),
            (&json!(after(110)), &Value::Null, &json!([]))
        );
        // Back to the start. The order was placed there, so it stays.
        let answer = app.go(json!({ "to": after(10), "undo": true }));
        assert_eq!((&answer["now"], answer["account"]["orders"].as_array().unwrap().len()), (&json!(after(10)), 1));
    }
    // With nothing waiting, a price that is never reached still doesn't move the clock.
    app.order(json!({ "cancel": 1 }));
    let (status, answer) = app.try_post("/api/sessions/1/move", json!({ "price": 1.5, "limit": 1 }));
    assert!(status == 400 && answer["error"].as_str().unwrap().contains("not reach"), "{answer}");
    assert_eq!(app.go(json!({ "step": "1m" }))["now"], after(11));
}

#[test]
fn going_back_over_trades_asks_first() {
    let app = App::new();
    app.session("EUR_USD", 0.0);
    app.go(json!({ "to": after(20) }));
    app.order(json!({ "place": "market", "side": "buy", "lots": 1 }));
    app.order(json!({ "place": "market", "side": "sell", "lots": 1 }));
    app.go(json!({ "to": after(30) }));
    let before = app.order(json!({ "close": 2 }))["account"].clone();

    let back = |body: Value| app.try_post("/api/sessions/1/move", body);
    let (status, answer) = back(json!({ "to": after(25) }));
    assert_eq!((status, answer), (409, json!({ "error": "Going back to 2024-02-14 13:55 UTC undoes 1 trade." })));
    let (status, answer) = back(json!({ "back": "15m" }));
    assert_eq!((status, answer), (409, json!({ "error": "Going back to 2024-02-14 13:45 UTC undoes 2 trades." })));
    // Asking changed nothing.
    let answer = app.go(json!({ "to": after(30) }));
    assert_eq!((&answer["now"], &answer["account"]), (&json!(after(30)), &before));

    // To minute 25: the close is undone, both are open again. That needs no more asking until minute 20.
    let answer = app.go(json!({ "to": after(25), "undo": true }));
    assert_eq!(answer["account"]["positions"].as_array().unwrap().len(), 2);
    assert_eq!(app.go(json!({ "to": after(20) }))["account"]["positions"].as_array().unwrap().len(), 2);
    let answer = app.go(json!({ "back": "1m", "undo": true }));
    let nothing = json!({ "balance": 10000.0, "equity": 10000.0, "orders": [], "positions": [] });
    assert_eq!((&answer["now"], &answer["account"]), (&json!(after(19)), &nothing));
    // Gone for good, also when going forward again.
    assert_eq!(app.go(json!({ "to": after(110) }))["account"], nothing);
}

#[test]
fn change_part_close_reverse_and_a_restart() {
    let mut app = App::new();
    app.session("XAU_USD", 0.0);
    // Gold: in at the ask 2000.10, $5.00 to the stop loss. $100 / $5 = 20 ounces = 0.20 lots.
    let answer =
        app.order(json!({ "place": "market", "side": "buy", "risk_percent": 1, "stop_loss": { "price": 1995.1 } }));
    let p = &answer["account"]["positions"][0];
    assert_eq!((&p["lots"], &p["units"], &p["risk"]), (&json!(0.2), &json!(20), &json!(100.0)));
    // Half of it out at the bid: 10 ounces x -$0.10.
    let answer = app.order(json!({ "close": 1, "lots": 0.1 }));
    assert_eq!((&answer["account"]["balance"], &answer["filled"][0]["profit"]), (&json!(9999.0), &json!(-1.0)));
    let answer = app.order(json!({ "change": 1, "stop_loss": null, "target": { "price": 2050 } }));
    let p = &answer["account"]["positions"][0];
    assert_eq!((&p["stop_loss"], &p["target"], &answer["filled"]), (&Value::Null, &json!(2050.0), &json!([])));
    app.order(json!({ "place": "stop", "side": "sell", "price": 1990, "units": 5 }));

    let before = app.account();
    app.start();
    assert_eq!(app.go(json!({ "to": after(11) }))["account"], before);

    let answer = app.order(json!({ "reverse": 1 }));
    let what: Vec<_> = answer["filled"].as_array().unwrap().iter().map(|f| (&f["what"], &f["side"])).collect();
    assert_eq!(what, [(&json!("closed"), &json!("buy")), (&json!("market"), &json!("sell"))]);
    let answer = app.order(json!({ "close": "all" }));
    assert_eq!(answer["account"]["positions"], json!([]));
    assert_eq!(answer["account"]["orders"].as_array().unwrap().len(), 1);

    // A session made after deleting this one starts without its orders.
    app.web.delete(format!("{}/api/sessions/1", app.url)).call().unwrap();
    let body = json!({ "name": "T", "symbol": "XAU_USD", "start": START + 600 });
    let id = app.post("/api/sessions", body)["id"].clone();
    let answer = app.post(&format!("/api/sessions/{id}/move"), json!({ "step": "1m" }));
    assert_eq!(answer["account"]["orders"], json!([]));
}

#[test]
fn a_preview_tells_everything_and_changes_nothing() {
    let app = App::new();
    app.session("EUR_USD", 0.0);
    let limit = json!({
        "place": "limit", "side": "buy", "price": 1.099, "risk": 100, "stop_loss": { "pips": 30 }, "target": { "r": 2 },
    });
    let ask = |body: &Value| {
        let mut body = body.clone();
        body["preview"] = json!(true);
        app.order(body)
    };
    let preview = ask(&limit);
    // $100 / 0.0030 is 0.33 lots, so really $99. The ask 1.10010 is 11 pips above the limit.
    let o = &preview["account"]["orders"][0];
    assert_eq!((&o["lots"], &o["risk"], &o["away"]), (&json!(0.33), &json!(99.0), &json!(11.0)));
    assert_eq!(o["at_stop"], json!({ "profit": -99.0, "pips": -30.0, "r": -1.0 }));
    assert_eq!(o["at_target"], json!({ "profit": 198.0, "pips": 60.0, "r": 2.0 }));
    let session = || {
        let mut reply = app.web.get(format!("{}/api/sessions/1/account", app.url)).call().unwrap();
        serde_json::from_str::<Value>(&reply.body_mut().read_to_string().unwrap()).unwrap()
    };
    assert_eq!((&session()["account"]["orders"], &session()["filled"]), (&json!([]), &json!([])));
    // Placed for real it is exactly what the preview told. Only then the session is another one.
    let mut placed = app.order(limit);
    assert_eq!(
        (&preview["revision"], &placed["revision"]),
        (&json!(format!("{}.0.{}", after(10), app.version())), &session()["revision"])
    );
    assert_ne!(placed["revision"], preview["revision"]);
    placed["revision"] = preview["revision"].clone();
    assert_eq!(placed, preview);
    assert_eq!(session()["account"], preview["account"]);

    // A change that is refused is a normal answer here, and leaves the order as it was.
    let refused = ask(&json!({ "change": 1, "stop_loss": { "price": 1.1 } }));
    assert_eq!(
        refused,
        json!({ "refused": "The stop loss of a buy must be below the order's price, 1.09900. 1.10000 isn't." })
    );
    assert_eq!(ask(&json!({ "change": 1, "stop_loss": null }))["account"]["orders"][0]["at_stop"], Value::Null);
    assert_eq!(session()["account"], preview["account"]);
    assert_eq!(app.try_post("/api/sessions/1/orders", json!({ "close": "all", "preview": 1 })).0, 400);

    // After a fill, opening the session again also tells what filled.
    let moved = app.go(json!({ "to": after(110) }));
    let opened = session();
    assert_eq!((&opened["filled"], &opened["quotes"]), (&moved["filled"], &moved["quotes"]));
    assert_eq!(opened["filled"][0]["what"], "limit");
}

#[test]
fn mistakes_are_explained_and_change_nothing() {
    let app = App::new();
    app.session("EUR_USD", 0.0);
    app.order(json!({ "place": "market", "side": "buy", "lots": 1 }));
    let buy = |name: &str, value: Value| {
        let mut body = json!({ "place": "market", "side": "buy", "lots": 1 });
        body[name] = value;
        body
    };
    for (body, word) in [
        (json!([]), "object"),
        (json!({}), "exactly one"),
        (json!({ "close": 1, "cancel": 1 }), "exactly one"),
        (json!({ "place": "market", "lots": 1 }), "side"),
        (json!({ "place": "market", "side": "buy" }), "size"),
        (json!({ "place": "limit", "side": "buy", "lots": 1 }), "price"),
        (buy("place", json!("oco")), "oco"),
        (buy("side", json!("long")), "long"),
        (buy("lots", json!("1")), "number"),
        (buy("lots", json!(0)), "at least 1 unit"),
        (buy("units", json!(5)), "only one size"),
        (buy("price", json!(1.1)), "no price"),
        (buy("leverage", json!(30)), "leverage"),
        (buy("stop_loss", json!(1.09)), "pips"),
        (buy("stop_loss", json!({ "pips": 5, "price": 1.09 })), "pips"),
        (buy("stop_loss", json!({ "price": 1.2 })), "below the current price, 1.10000. 1.20000 isn't"),
        (buy("target", json!({ "price": 1.05 })), "above the entry"),
        (buy("target", json!({ "r": 2 })), "stop loss"),
        (json!({ "place": "limit", "side": "buy", "lots": 1, "price": 1.2 }), "below"),
        (json!({ "place": "market", "side": "buy", "risk": 100 }), "needs a stop loss"),
        (json!({ "cancel": 1 }), "no waiting order 1"),
        (json!({ "close": 2 }), "no open position 2"),
        (json!({ "close": "both" }), "both"),
        (json!({ "close": 1, "lots": 2 }), "can't be closed"),
        (json!({ "close": 1, "risk": 2 }), "risk"),
        (json!({ "change": 1, "price": 1.05 }), "already filled"),
        (json!({ "change": 9, "target": null }), "9"),
        (json!({ "break_even": 1 }), "below the current price"),
        (json!({ "reverse": 1.5 }), "1.5"),
    ] {
        let (status, answer) = app.try_post("/api/sessions/1/orders", body.clone());
        assert_eq!(status, 400, "{body}: {answer}");
        assert!(answer["error"].as_str().unwrap().contains(word), "{body}: {answer}");
    }
    assert_eq!(app.try_post("/api/sessions/7/orders", json!({ "close": "all" })).0, 400);
    for (body, word) in [
        (json!({ "to": after(20), "jump": true }), "jump"),
        (json!({ "back": "1m", "undo": "yes" }), "undo"),
        (json!({ "step": "1m", "jump": 1 }), "jump"),
    ] {
        let (status, answer) = app.try_post("/api/sessions/1/move", body);
        assert!(status == 400 && answer["error"].as_str().unwrap().contains(word), "{answer}");
    }
    let account = app.account();
    assert_eq!((account["positions"].as_array().unwrap().len(), &account["balance"]), (1, &json!(10000.0)));
}

#[test]
fn results_notes_and_the_file_survive_a_restart() {
    let mut app = App::new();
    app.session("EUR_USD", 7.0);
    let url = "/api/sessions/1/results?zone=Etc/GMT-6";
    let empty = app.get(url);
    assert_eq!((&empty["trades"], &empty["statistics"]["win_rate"]), (&json!([]), &Value::Null));
    assert_eq!((&empty["drawdown"], &empty["return"]), (&Value::Null, &json!(0.0)));

    // 1 lot from 1.10010, stopped at 1.09910 in minute 61: -$100 - $7. 1R is $100.
    app.order(json!({ "place": "market", "side": "buy", "lots": 1, "stop_loss": { "pips": 10 } }));
    // 1 lot sold at 1.10000, closed at the ask 1.09810 after minute 61: $190 - $7.
    app.order(json!({ "place": "market", "side": "sell", "lots": 1 }));
    app.go(json!({ "step": "1h" }));
    app.go(json!({ "to": after(61) }));
    app.order(json!({ "close": 2 }));
    let note = json!({ "note": " Late, \"again\" ", "tags": ["news", " ", "A+", "news "] });
    let (status, saved) = app.change("PUT", "/api/sessions/1/notes/2", note);
    assert_eq!((status, saved), (200, json!({ "id": 2, "note": "Late, \"again\"", "tags": ["news", "A+"] })));
    assert_eq!(app.change("PATCH", "/api/sessions/1", json!({ "name": " Öl: May/1 " })).1["name"], "Öl: May/1");

    app.start();
    assert_eq!(app.get("/api/sessions")[0]["name"], "Öl: May/1");
    assert_eq!(app.get("/api/sessions/1")["now"], after(61));
    let results = app.get(url);
    let near = |found: &Value, expected: f64| assert!((found.as_f64().unwrap() - expected).abs() < 1e-9, "{found}");
    near(&results["statistics"]["net"], 76.0);
    near(&results["return"], 0.0076);
    near(&results["statistics"]["profit_factor"], 183.0 / 107.0);
    // Both opened at the wrong side of a spread of $10 and paid half of $7: $27 under the $10,000. When the first was
    // stopped the second was already far ahead, so the $107 were never missing.
    near(&results["drawdown"], 27.0);
    near(&results["drawdown_part"], 0.0027);
    let equity: Vec<f64> = results["equity"].as_array().unwrap().iter().map(|p| p[1].as_f64().unwrap()).collect();
    let expected = [10_000.0, 9_986.5, 9_973.0, 9_973.0, 10_079.5, 10_076.0];
    assert!(equity.len() == 6 && equity.iter().zip(expected).all(|(a, b)| (a - b).abs() < 1e-9), "{equity:?}");
    near(&results["curve"][2][1], 10_076.0);
    assert_eq!(results["curve"][0], json!([after(10), 10_000.0]));
    let first = &results["trades"][0];
    assert_eq!(
        (&first["id"], &first["exit"], &first["why"], &first["r"]),
        (&json!(1), &json!(1.0991), &json!("stop_loss"), &json!(-1.07))
    );
    let second = &results["trades"][1];
    assert_eq!(
        (&second["note"], &second["tags"], &second["r"]),
        (&json!("Late, \"again\""), &json!(["news", "A+"]), &Value::Null)
    );
    // What the report shows of a trade.
    assert_eq!(
        (&first["first_stop"], &first["target"], &first["session"]),
        (&json!(1.0991), &Value::Null, &json!("New York"))
    );
    assert_eq!(first["worst"], json!({ "profit": -107.0, "r": -1.07 }));
    assert!(first["best"]["profit"].as_f64().unwrap() >= -7.0 - 10.0, "{first}");
    assert_eq!((&second["first_stop"], &second["best"]["r"]), (&Value::Null, &Value::Null));
    near(&second["best"]["profit"], 183.0);
    assert_eq!(results["splits"][3]["groups"][0]["name"], "19:00");

    // 13:40 UTC is 19:40 in UTC+6.
    let (status, file) = app.try_get("/api/sessions/1/trades.csv?zone=Etc/GMT-6");
    let expected = "\
        Trade,Symbol,Side,Lots,Opened (UTC+6),Entry,First stop loss,Closed (UTC+6),Exit,Closed by,Commission,Profit,Pips,R,Unclear,Tags,Note\r\n\
        1,EUR/USD,Long,1,2024-02-14 19:40,1.10010,1.09910,2024-02-14 20:31,1.09910,Stop loss,7.00,-107.00,-10.0,-1.07,,,\r\n\
        2,EUR/USD,Short,1,2024-02-14 19:40,1.10000,,2024-02-14 20:31,1.09810,You,7.00,183.00,19.0,,,news; A+,\"Late, \"\"again\"\"\"\r\n";
    assert_eq!((status, file.as_str()), (200, expected));

    let snapshot = results["snapshot"].as_str().unwrap();
    let chart = format!("/api/sessions/1/candles?tf=1m&snapshot={snapshot}");
    assert_eq!(app.try_get(&chart).0, 200);
    let formula = json!({"note":"=1+1", "tags":["@cmd"]});
    assert_eq!(app.change("PUT", "/api/sessions/1/notes/2", formula).0, 200);
    assert_eq!(app.try_get(&chart).0, 412);
    assert_eq!(app.try_get(&format!("/api/sessions/1/trades.csv?snapshot={snapshot}")).0, 412);
    let (_, safe) = app.try_get("/api/sessions/1/trades.csv");
    assert!(safe.contains(",183.00,19.0,,,'@cmd,'=1+1"), "{safe}");

    // Undone, and the next trade with that number starts without a note.
    app.go(json!({ "to": after(5), "undo": true }));
    app.order(json!({ "place": "market", "side": "buy", "lots": 1 }));
    app.order(json!({ "place": "market", "side": "buy", "lots": 1 }));
    app.order(json!({ "close": "all" }));
    assert_eq!(app.get(url)["trades"][1]["note"], "");

    let note = |body| app.change("PUT", "/api/sessions/1/notes/1", body);
    let missing = app.change("PUT", "/api/sessions/1/notes/9", json!({ "note": "", "tags": [] }));
    let unnamed = app.change("PATCH", "/api/sessions/1", json!({ "name": " " }));
    let bad = [
        (note(json!({ "note": "a", "tags": "b" })), "list"),
        (note(json!({ "note": "a" })), "tags"),
        (missing, "9"),
        (unnamed, "name"),
    ];
    for ((status, answer), word) in bad {
        assert!(status == 400 && answer["error"].as_str().unwrap().contains(word), "{answer}");
    }
    for (query, word) in [("zone=Mars", "Mars"), ("asia=25:00", "25:00"), ("berlin=08:00", "berlin")] {
        for path in ["results", "trades.csv"] {
            let (status, answer) = app.try_get(&format!("/api/sessions/1/{path}?{query}"));
            assert!(status == 400 && answer.contains(word), "{answer}");
        }
    }
}

/// The answer to a move got lost, or another tab made it: the browser still shows an older time.
#[test]
fn nothing_happens_to_a_session_that_is_not_as_the_browser_has_it() {
    let app = App::new();
    app.session("EUR_USD", 0.0);
    let state = || app.get("/api/sessions/1/account");
    let old = state()["revision"].clone();
    let buy = |revision: &Value, preview: bool| {
        let body = json!({ "place": "market", "side": "buy", "lots": 1, "revision": revision, "preview": preview });
        app.try_post("/api/sessions/1/orders", body)
    };
    let new = app.go(json!({ "step": "1m", "revision": old }))["revision"].clone();
    let before = state();
    assert_eq!((&before["now"], &before["revision"]), (&json!(after(11)), &new));
    for (status, answer) in [
        buy(&old, false),
        buy(&old, true),
        app.try_post("/api/sessions/1/move", json!({ "step": "1m", "revision": old })),
        app.try_post("/api/sessions/1/move", json!({ "to": after(5), "revision": old })),
    ] {
        assert!(status == 412 && answer["error"].as_str().unwrap().contains("changed"), "{status} {answer}");
    }
    assert_eq!(state(), before);

    // As it is now, both work, and each makes it another one. Also an order that fills nothing.
    let (status, bought) = buy(&new, false);
    assert_eq!((status, &bought["now"]), (200, &json!(after(11))));
    assert_ne!(bought["revision"], new);
    let limit = json!({ "place": "limit", "side": "buy", "price": 1.05, "lots": 1, "revision": bought["revision"] });
    let placed = app.order(limit);
    assert_ne!(placed["revision"], bought["revision"]);
    assert_eq!(state()["revision"], placed["revision"]);
    // Undone and done again at the same time: it looks the same, but isn't.
    app.go(json!({ "to": after(10), "undo": true }));
    app.go(json!({ "to": after(11) }));
    app.order(json!({ "place": "market", "side": "sell", "lots": 1 }));
    assert_eq!(buy(&bought["revision"], false).0, 412);
    let (status, answer) = app.try_post("/api/sessions/1/move", json!({ "step": "1m", "revision": 5 }));
    assert!(status == 400 && answer["error"].as_str().unwrap().contains("revision"), "{answer}");
}

/// Another tab moved the session on: the results of that later time aren't for a browser that still shows the old one.
#[test]
fn results_and_the_file_are_only_given_for_the_time_on_screen() {
    let app = App::new();
    app.session("EUR_USD", 0.0);
    app.order(json!({ "place": "market", "side": "buy", "lots": 1, "target": { "pips": 30 } }));
    let shown = app.get("/api/sessions/1/account")["revision"].as_str().unwrap().to_string();
    let later = app.go(json!({ "to": after(100) }));
    assert_eq!(later["filled"].as_array().unwrap().len(), 1);
    let ask = |path: &str, revision: &str| app.try_get(&format!("/api/sessions/1/{path}?revision={revision}"));
    for path in ["results", "trades.csv"] {
        let (status, answer) = ask(path, &shown);
        assert_eq!(status, 412, "{path}: {answer}");
        assert!(answer.contains("changed") && !answer.contains("1.1031"), "{answer}");
        let (status, answer) = ask(path, later["revision"].as_str().unwrap());
        assert!(status == 200 && answer.contains("1.1031"), "{path}: {answer}");
    }
}

#[test]
fn a_yes_to_undoing_one_trade_does_not_undo_two() {
    let app = App::new();
    app.session("EUR_USD", 0.0);
    let trade = json!({ "place": "market", "side": "buy", "lots": 1 });
    let asked = app.order(trade.clone())["revision"].clone();
    let back = |revision: &Value, undo: bool| {
        let body = json!({ "to": after(9), "revision": revision, "undo": undo });
        app.try_post("/api/sessions/1/move", body)
    };
    let (status, answer) = back(&asked, false);
    assert!(status == 409 && answer["error"].as_str().unwrap().ends_with("undoes 1 trade."), "{answer}");
    // Before the yes, another tab trades at the same time.
    let now = app.order(trade)["revision"].clone();
    assert_eq!(back(&asked, true).0, 412);
    assert_eq!(app.get("/api/sessions/1/account")["account"]["positions"].as_array().unwrap().len(), 2);
    let (status, answer) = back(&now, false);
    assert!(status == 409 && answer["error"].as_str().unwrap().ends_with("undoes 2 trades."), "{answer}");
    let (status, answer) = back(&now, true);
    assert_eq!((status, &answer["now"], &answer["account"]["positions"]), (200, &json!(after(9)), &json!([])));
}

#[test]
fn a_jump_that_ends_right_where_something_fills_says_so() {
    let app = App::new();
    app.session("EUR_USD", 0.0);
    app.order(json!({ "place": "limit", "side": "buy", "price": 1.099, "lots": 1, "target": { "pips": 40 } }));
    for jump in [json!({ "to": after(61) }), json!({ "price": 1.09805, "limit": 1 })] {
        let answer = app.go(jump.clone());
        assert_eq!((&answer["now"], answer["filled"].as_array().unwrap().len()), (&json!(after(61)), 1), "{jump}");
        assert_eq!(answer["stopped"], "Limit order 1 filled at 1.09900.", "{jump}");
        app.go(json!({ "to": after(10), "undo": true }));
    }
    // A step that isn't a jump still says nothing.
    app.go(json!({ "to": after(60) }));
    let answer = app.go(json!({ "step": "1m" }));
    assert_eq!((answer["filled"].as_array().unwrap().len(), &answer["stopped"]), (1, &Value::Null));
}

/// Slippage as the session was started with it, in pips: a point is 0.1 pip on both symbols.
#[test]
fn slippage_in_fills_and_in_what_a_waiting_stop_order_would_bring() {
    let near = |found: &Value, expected: f64| {
        assert!((found.as_f64().unwrap() - expected).abs() < 1e-6, "{found} is not {expected}");
    };
    let start = |symbol: &str, slippage: f64| {
        let app = App::new();
        let body = json!({ "name": "T", "symbol": symbol, "start": START + 600, "slippage": slippage });
        app.post("/api/sessions", body);
        app
    };
    // 0.2 pips. Euro: in at the ask 1.10010 + 0.00002, out at the bid 1.10000 - 0.00002. Gold: a pip is $0.01, so
    // $0.002: in at 2000.100 + 0.002, out at 2000.000 - 0.002. $0.104 x 100 ounces.
    for (symbol, entry, exit, profit) in [("EUR_USD", 1.10012, 1.09998, -14.0), ("XAU_USD", 2000.102, 1999.998, -10.4)]
    {
        let app = start(symbol, 0.2);
        let bought = app.order(json!({ "place": "market", "side": "buy", "lots": 1 }));
        near(&bought["filled"][0]["price"], entry);
        let closed = app.order(json!({ "close": 1 }));
        near(&closed["filled"][0]["price"], exit);
        near(&closed["filled"][0]["profit"], profit);
    }

    // One pip. Every order is 0.50 lots with 10 or 20 pips to its stop loss, so $5 a pip.
    let app = start("EUR_USD", 1.0);
    let place = |kind: &str, side: &str, price: f64, stop: f64, target: f64| {
        let answer = app.order(json!({
            "place": kind, "side": side, "price": price, "lots": 0.5,
            "stop_loss": { "price": stop }, "target": { "price": target },
        }));
        answer["account"]["orders"].as_array().unwrap().last().unwrap().clone()
    };
    // Bought at 1.10310. The stop loss 1.10100 fills at 1.10090: 22 pips. The target 1.10700 is 39 pips away.
    let buy = place("stop", "buy", 1.103, 1.101, 1.107);
    near(&buy["at_stop"]["profit"], -110.0);
    near(&buy["at_target"]["profit"], 195.0);
    near(&buy["at_stop"]["pips"], -21.0);
    near(&buy["at_target"]["pips"], 39.0);
    // The size still counts from the order's own price: 20 pips.
    near(&buy["risk"], 100.0);
    // Sold at 1.09890: the stop loss 1.10100 fills at 1.10110, 22 pips, and the target 1.09810 is 8 pips away.
    let sell = place("stop", "sell", 1.099, 1.101, 1.0981);
    near(&sell["at_stop"]["profit"], -110.0);
    near(&sell["at_target"]["profit"], 40.0);
    // A limit order never slips on the way in: 20 pips and 1 on the way out, and 40 pips.
    let limit = place("limit", "sell", 1.12, 1.122, 1.116);
    near(&limit["at_stop"]["profit"], -105.0);
    near(&limit["at_target"]["profit"], 200.0);

    // And that is what really happens. Minute 61 fills the sell stop and minute 62 opens at its target. Minute 91 goes
    // through the buy stop and its stop loss.
    let filled = app.go(json!({ "step": "D" }))["filled"].clone();
    let found: Vec<_> = filled.as_array().unwrap().iter().filter(|f| !f["profit"].is_null()).collect();
    assert_eq!([&found[0]["what"], &found[1]["what"]], ["target", "stop_loss"]);
    near(&found[0]["profit"], 40.0);
    near(&found[1]["profit"], -110.0);
}

/// Prices that jump around, with holes in time. The same ones for the same number.
fn random_prices(symbol: &Symbol) -> Vec<Minute> {
    let (mut price, size) = if symbol.id == "EUR_USD" { (110_000, 15) } else { (2_000_000, 300) };
    let mut time = START;
    let minute = |_| {
        let open = price;
        let close = open + fastrand::i32(-size..=size);
        let (high, low) = (open.max(close) + fastrand::i32(0..size), open.min(close) - fastrand::i32(0..size));
        price = close + if fastrand::u32(..15) == 0 { fastrand::i32(-8 * size..=8 * size) } else { 0 };
        let bid = [open, high, low, close];
        let spread = fastrand::i32(1..size);
        let made = Minute { time, bid, ask: bid.map(|p| p + spread), volume: 1 };
        time += if fastrand::u32(..25) == 0 { 60 * fastrand::u32(2..600) } else { 60 };
        made
    };
    (0..400).map(minute).collect()
}

/// Two sessions get the same orders at the same times. One goes there minute by minute, the other jumps. At each of
/// those times, everything about them must be the same.
#[test]
fn jumping_and_walking_give_the_same_trades() {
    fastrand::seed(11);
    let (mut fills, mut stops) = (0, 0);
    for round in 0..12 {
        let app = App::with(random_prices);
        let symbol = &SYMBOLS[round % 2];
        let file = File::open(app.folder.join("history").join(symbol.file_name())).unwrap();
        let ends: Vec<u32> = tv_core::read(file, symbol.decimals).unwrap().iter().map(|m| m.time + 60).collect();
        for _ in 0..2 {
            let body = json!({ "name": "T", "symbol": symbol.id, "start": ends[0], "commission": 7, "slippage": 0.3 });
            app.post("/api/sessions", body);
        }
        let mut at = 0;
        while at + 1 < ends.len() {
            let end = (at + fastrand::usize(1..40)).min(ends.len() - 1);
            for end in &ends[at + 1..=end] {
                let answer = app.post("/api/sessions/1/move", json!({ "step": "1m" }));
                assert_eq!(answer["now"], *end);
            }
            loop {
                let answer = app.post("/api/sessions/2/move", json!({ "to": ends[end] }));
                let filled = answer["filled"].as_array().unwrap();
                assert_eq!(filled.is_empty(), answer["stopped"].is_null(), "{answer}");
                assert!(filled.iter().all(|f| f["time"] == answer["now"]), "a fill was passed: {answer}");
                stops += !filled.is_empty() as usize;
                if answer["now"] == ends[end] {
                    break;
                }
            }
            at = end;
            let [walked, jumped] = [1, 2].map(|id| {
                let mut state = app.get(&format!("/api/sessions/{id}/account"));
                state.as_object_mut().unwrap().remove("revision");
                state
            });
            assert_eq!(walked, jumped, "round {round}");

            let quotes = &walked["quotes"];
            let side = if fastrand::bool() { "buy" } else { "sell" };
            let price = quotes[if side == "buy" { "ask" } else { "bid" }].as_f64().unwrap();
            let pips = || fastrand::u32(1..=80) as f64 / 10.0 * if symbol.id == "EUR_USD" { 1.0 } else { 20.0 };
            let (kind, up) = [("limit", side == "sell"), ("stop", side == "buy")][fastrand::usize(..2)];
            let away = pips() * symbol.pip * if up { 1.0 } else { -1.0 };
            let level = |r: bool| if r { json!({ "r": 1.5 }) } else { json!({ "pips": pips() }) };
            let order = match fastrand::u32(..6) {
                0..=2 => json!({
                    "place": kind, "side": side, "price": price + away, "risk_percent": 1,
                    "stop_loss": level(false), "target": level(true),
                }),
                3 | 4 => {
                    json!({ "place": "market", "side": side, "lots": 0.37, "stop_loss": level(false), "target": level(false) })
                }
                _ => json!({ "close": "all" }),
            };
            let [one, two] = [1, 2].map(|id| app.try_post(&format!("/api/sessions/{id}/orders"), order.clone()));
            assert_eq!((one.0, &one.1["account"], &one.1["filled"]), (two.0, &two.1["account"], &two.1["filled"]));
        }
        fills += app.get("/api/sessions/1/account")["filled"].as_array().unwrap().len();
    }
    assert!(fills > 150 && stops > 80, "{fills} fills, {stops} stops");
}

/// A note and tags are saved on their own, and only for the trade they were written about.
#[test]
fn a_note_stays_with_its_own_trade() {
    let app = App::new();
    app.session("EUR_USD", 0.0);
    let buy = || app.order(json!({ "place": "market", "side": "buy", "lots": 1 }));
    let url = "/api/sessions/1/results";
    let write = |trade: u32, body| app.change("PATCH", &format!("/api/sessions/1/notes/{trade}"), body);
    buy();
    // Also with an order that never filled between them.
    app.order(json!({ "place": "limit", "side": "buy", "price": 1.05, "lots": 1 }));
    buy();
    app.order(json!({ "close": "all" }));
    let trades = app.get(url)["trades"].clone();
    let (first, third) = (&trades[0], &trades[1]);
    assert_eq!((&first["id"], &third["id"]), (&json!(1), &json!(3)));
    let (one, three) = (&first["opening"], &third["opening"]);
    assert_eq!(write(1, json!({ "opening": one, "note": " Late " })).1, json!({ "id": 1, "note": "Late", "tags": [] }));
    let (status, saved) = write(1, json!({ "opening": one, "tags": ["news", "news"] }));
    assert_eq!((status, saved), (200, json!({ "id": 1, "note": "Late", "tags": ["news"] })), "the note is still there");
    assert_eq!(write(3, json!({ "opening": three, "note": "C" })).0, 200);
    for (trade, body) in [
        (1, json!({ "opening": three, "note": "a" })),
        (1, json!({ "note": "a" })),
        (1, json!({ "opening": one })),
        (9, json!({ "opening": one, "note": "a" })),
        (0, json!({ "opening": one, "note": "a" })),
        (1, json!({ "opening": one, "tags": "a" })),
    ] {
        let (status, answer) = write(trade, body);
        assert!(status == 412 || status == 400, "{status} {answer}");
    }

    // Undone, and another trade gets the number.
    app.go(json!({ "to": after(5), "undo": true }));
    buy();
    app.order(json!({ "close": "all" }));
    let (status, answer) = write(1, json!({ "opening": one, "note": "Late" }));
    assert!(status == 412 && answer["error"].as_str().unwrap().contains("undone"), "{status} {answer}");
    let now = &app.get(url)["trades"][0];
    assert_eq!((&now["id"], &now["note"], &now["tags"]), (&json!(1), &json!(""), &json!([])));
    assert_eq!(write(1, json!({ "opening": now["opening"], "note": "New" })).0, 200);
}

/// Adding up the file gives what the account has, also when a trade brings less than a cent.
#[test]
fn the_file_has_every_part_of_a_cent() {
    let app = App::new();
    app.session("EUR_USD", 7.0);
    // 40 euros over the spread of a pip: -$0.004, and $7 a lot is $0.0028.
    for _ in 0..3 {
        app.order(json!({ "place": "market", "side": "buy", "units": 40 }));
        app.order(json!({ "close": "all" }));
    }
    // A third closes at 1.10000 and the rest at 1.09800.
    app.order(json!({ "place": "market", "side": "buy", "units": 3000 }));
    app.order(json!({ "close": 4, "units": 1000 }));
    app.go(json!({ "to": after(70) }));
    app.order(json!({ "close": "all" }));
    let (_, file) = app.try_get("/api/sessions/1/trades.csv");
    let rows: Vec<Vec<&str>> = file.lines().skip(1).map(|line| line.split(',').collect()).collect();
    assert_eq!(rows.len(), 4);
    assert_eq!((rows[0][10], rows[0][11]), ("0.0028", "-0.0068"));
    assert_eq!((rows[3][8], rows[3][10]), ("1.09866667", "0.21"));
    let sum: f64 = rows.iter().map(|row| row[11].parse::<f64>().unwrap()).sum();
    let net = app.get("/api/sessions/1/results")["statistics"]["net"].as_f64().unwrap();
    assert!((sum - net).abs() < 1e-7, "{sum} {net}");
}

#[test]
fn pending_order_without_a_fill_needs_rewind_confirmation() {
    let app = App::new();
    app.session("EUR_USD", 0.0);
    let placed = app.order(json!({"place":"limit","side":"buy","lots":1,"price":1.05}));
    let (status, answer) = app.try_post("/api/sessions/1/move", json!({"to":after(9),"revision":placed["revision"]}));
    assert_eq!(status, 409);
    assert!(answer["error"].as_str().unwrap().contains("1 order action"));
    assert_eq!(app.get("/api/sessions/1/account")["revision"], placed["revision"]);
}

#[test]
fn backfill_keeps_the_original_replay_and_migration_is_explicit() {
    let mut app = App::with(|s| usual(s).into_iter().filter(|m| m.time != START + 15 * 60).collect());
    app.session("EUR_USD", 0.0);
    app.order(json!({"place":"market","side":"buy","lots":1,"stop_loss":{"pips":10}}));
    app.go(json!({"to":after(20)}));
    app.order(json!({"close":1}));
    let original = app.get("/api/sessions/1/account");
    app.stop();
    let s = Symbol::find("EUR_USD").unwrap();
    let mut data = usual(&s);
    data[15].bid[2] -= 500;
    tv_core::write(File::create(app.folder.join("history").join(s.file_name())).unwrap(), &data, s.decimals).unwrap();
    app.start();
    assert_eq!(app.get("/api/sessions/1/account"), original);
    assert_eq!(app.try_post("/api/sessions/1/migrate", json!({"name":"Updated"})).0, 400);
    assert_eq!(app.get("/api/sessions/1/account"), original);
}

#[test]
fn compatible_migration_copies_actions_without_changing_the_source() {
    let app = App::new();
    app.session("EUR_USD", 0.0);
    app.order(json!({"place":"market","side":"buy","lots":1}));
    let original = app.get("/api/sessions/1/account");
    let copy = app.post("/api/sessions/1/migrate", json!({"name":"Copy","revision":original["revision"]}));
    assert_eq!(copy["id"], 2);
    let updated = app.get("/api/sessions/2/account");
    assert_eq!(updated["account"], original["account"]);
    assert_eq!(app.get("/api/sessions/1/account"), original);
}
