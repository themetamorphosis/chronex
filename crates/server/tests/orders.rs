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
use tv_core::{Minute, SYMBOLS};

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

impl App {
    fn new() -> App {
        static COUNT: AtomicUsize = AtomicUsize::new(0);
        let name = format!("chronex-orders-{}-{}", std::process::id(), COUNT.fetch_add(1, SeqCst));
        let folder = std::env::temp_dir().join(name);
        fs::create_dir_all(folder.join("history")).unwrap();
        fs::write(folder.join("index.html"), "").unwrap();
        for s in SYMBOLS {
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
            let file = File::create(folder.join("history").join(s.file_name())).unwrap();
            tv_core::write(file, &(0..120).map(minute).collect::<Vec<_>>(), s.decimals).unwrap();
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
    // Placed for real it is exactly what the preview told.
    assert_eq!(app.order(limit), preview);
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
    near(&results["drawdown"], 107.0);
    near(&results["drawdown_part"], 0.0107);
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
    assert_eq!(results["splits"][3]["groups"][0]["name"], "19:00");

    // 13:40 UTC is 19:40 in UTC+6.
    let (status, file) = app.try_get("/api/sessions/1/trades.csv?zone=Etc/GMT-6");
    let expected = "\
        Trade,Symbol,Side,Lots,Opened (UTC+6),Entry,First stop loss,Closed (UTC+6),Exit,Closed by,Commission,Profit,Pips,R,Unclear,Tags,Note\r\n\
        1,EUR/USD,Long,1,2024-02-14 19:40,1.10010,1.09910,2024-02-14 20:31,1.09910,Stop loss,7.00,-107.00,-10.0,-1.07,,,\r\n\
        2,EUR/USD,Short,1,2024-02-14 19:40,1.10000,,2024-02-14 20:31,1.09810,You,7.00,183.00,19.0,,,news; A+,\"Late, \"\"again\"\"\"\r\n";
    assert_eq!((status, file.as_str()), (200, expected));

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
