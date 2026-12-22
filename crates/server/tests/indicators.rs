//! Runs the real program and asks it for indicators. Everything goes to a temporary folder, never to `data/`.

use std::{
    fs::{self, File},
    io::{BufRead, BufReader},
    path::PathBuf,
    process::{Child, Command, Stdio},
};

use serde_json::{Value, json};
use tv_core::{Minute, SYMBOLS};

/// Wednesday 14 February 2024, 07:00 UTC, which is also 07:00 in London.
const START: u32 = 1_707_894_000;

struct Server {
    folder: PathBuf,
    child: Child,
    url: String,
    web: ureq::Agent,
}

impl Server {
    /// Four hours of prices that rise by a tenth of a pip every minute.
    fn new(name: &str) -> Server {
        let folder = std::env::temp_dir().join(format!("chronex-indicators-{name}-{}", std::process::id()));
        fs::create_dir_all(folder.join("history")).unwrap();
        fs::write(folder.join("index.html"), "").unwrap();
        for s in SYMBOLS {
            let minutes: Vec<_> = (0..240)
                .map(|i| Minute {
                    time: START + i * 60,
                    bid: [107000 + i as i32; 4],
                    ask: [107000 + i as i32; 4],
                    volume: 1,
                })
                .collect();
            tv_core::write(File::create(folder.join("history").join(s.file_name())).unwrap(), &minutes, s.decimals)
                .unwrap();
        }
        let mut child = Command::new(env!("CARGO_BIN_EXE_chronex"))
            .args(["serve", "--port", "0", "--data"])
            .arg(&folder)
            .arg("--web")
            .arg(&folder)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let url = line.trim().strip_prefix("Running at ").expect("the server didn't start").to_string();
        let web = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        Server { folder, child, url, web }
    }

    fn ask(&self, ask: &Value, more: &[(&str, &str)]) -> (u16, Value) {
        let mut request = self.web.get(format!("{}/api/indicators", self.url)).query("ask", ask.to_string());
        for (name, value) in more {
            request = request.query(name, value);
        }
        let mut reply = request.call().unwrap();
        (reply.status().as_u16(), serde_json::from_str(&reply.body_mut().read_to_string().unwrap()).unwrap())
    }

    /// Everything from the first minute to long after the last.
    fn all(&self, ask: &Value, tf: &str, session: Option<&str>) -> Value {
        let (from, until) = (START.to_string(), (START + 864_000).to_string());
        let mut more = vec![("symbol", "EUR_USD"), ("tf", tf), ("from", &from), ("until", &until)];
        more.extend(session.map(|id| ("session", id)));
        let (status, body) = self.ask(ask, &more);
        assert_eq!(status, 200, "{body}");
        body
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = fs::remove_dir_all(&self.folder);
    }
}

#[test]
fn values_boxes_and_moments_in_prices() {
    let server = Server::new("values");
    let ask = json!([
        { "kind": "sma", "length": 2 },
        { "kind": "hours", "zone": "Europe/London", "start": "08:00", "end": "09:00" },
        { "kind": "moment", "zone": "Europe/London", "at": "08:00" },
        { "kind": "rsi", "length": 1 },
    ]);
    let body = server.all(&ask, "1h", None);
    let hour = |n: u32| START + n * 3600;
    assert_eq!(body["times"], json!([hour(0), hour(1), hour(2), hour(3)]));
    assert_eq!(body["now"], Value::Null);
    // The hours close at 1.07059, 1.07119, 1.07179 and 1.07239.
    assert_eq!(body["results"][0], json!([[null], [1.07089], [1.07149], [1.07209]]));
    assert_eq!(body["results"][1], json!([[hour(1), hour(1), hour(1), 1.07119, 1.0706]]));
    assert_eq!(body["results"][2], json!([hour(1)]));
    assert_eq!(body["results"][3], json!([[null], [100.0], [100.0], [100.0]]));
}

#[test]
fn a_session_gets_nothing_from_after_its_now() {
    let server = Server::new("session");
    // 08:30: in the middle of an hourly candle and of the box.
    let now = START + 5400;
    let body = json!({ "name": "Test", "symbol": "EUR_USD", "start": now }).to_string();
    let request = server.web.post(format!("{}/api/sessions", server.url)).header("content-type", "application/json");
    let mut reply = request.send(body).unwrap();
    let made: Value = serde_json::from_str(&reply.body_mut().read_to_string().unwrap()).unwrap();
    assert_eq!(made["now"], now);
    let ask = json!([
        { "kind": "ema", "length": 1 },
        { "kind": "hours", "zone": "Europe/London", "start": "08:00", "end": "09:00" },
        { "kind": "moment", "zone": "Europe/London", "at": "09:00" },
        { "kind": "vwap" },
    ]);
    let id = made["id"].to_string();
    let body = server.all(&ask, "1h", Some(&id));
    assert_eq!(body["now"], now);
    assert_eq!(body["times"], json!([START, START + 3600]));
    // The last minute that may be seen is number 89.
    assert_eq!(body["results"][0], json!([[1.07059], [1.07089]]));
    assert_eq!(body["results"][1], json!([[START + 3600, START + 3600, START + 3600, 1.07089, 1.0706]]));
    assert_eq!(body["results"][2], json!([]));
    // Also in a symbol that isn't the session's own.
    let gold = [("symbol", "XAU_USD"), ("tf", "1m"), ("from", "0"), ("until", "4102444800"), ("session", &id)];
    let (_, body) = server.ask(&json!([{ "kind": "sma", "length": 1 }]), &gold);
    assert_eq!(body["times"].as_array().unwrap().len(), 90);
}

#[test]
fn mistakes_are_explained() {
    let server = Server::new("mistakes");
    let good = [("symbol", "EUR_USD"), ("tf", "1h"), ("from", "0"), ("until", "1")];
    for (ask, word) in [
        (json!({}), "list"),
        (json!([5]), "object"),
        (json!([{ "kind": "magic" }]), "magic"),
        (json!([{ "kind": "ema" }]), "length"),
        (json!([{ "kind": "ema", "length": 501 }]), "500"),
        (json!([{ "kind": "ema", "length": 9, "width": 1 }]), "width"),
        (json!([{ "kind": "bollinger", "length": 20, "width": 0 }]), "width"),
        (json!([{ "kind": "moment", "zone": "Mars", "at": "07:00" }]), "Mars"),
        (json!([{ "kind": "hours", "zone": "Asia/Tokyo", "start": "08:00", "end": "25:00" }]), "25:00"),
    ] {
        let (status, body) = server.ask(&ask, &good);
        assert_eq!(status, 400, "{ask}");
        assert!(body["error"].as_str().unwrap().contains(word), "{ask}: {body}");
    }
    let ask = json!([{ "kind": "vwap" }]);
    for (more, word) in [
        (vec![("symbol", "EUR_USD"), ("tf", "1h"), ("from", "0")], "until"),
        (vec![("symbol", "EUR_USD"), ("tf", "1h"), ("from", "0"), ("until", "1"), ("session", "7")], "7"),
        (vec![("symbol", "GBP_USD"), ("tf", "1h"), ("from", "0"), ("until", "1")], "GBP_USD"),
    ] {
        let (status, body) = server.ask(&ask, &more);
        assert_eq!(status, 400);
        assert!(body["error"].as_str().unwrap().contains(word), "{body}");
    }
}

#[test]
fn heikin_ashi_values_are_of_the_candles_that_are_drawn() {
    let server = Server::new("heikin");
    let ask = json!([{ "kind": "sma", "length": 1 }, { "kind": "hours", "zone": "Europe/London", "start": "08:00", "end": "09:00" }]);
    let from = START.to_string();
    let get = |candles| {
        server
            .ask(&ask, &[("symbol", "EUR_USD"), ("tf", "1h"), ("from", &from), ("until", &from), ("candles", candles)])
    };
    // The first hour goes from 1.07000 up to 1.07059: open and low, high and close.
    let (status, body) = get("heikin");
    assert_eq!((status, &body["results"][0]), (200, &json!([[1.070295]])));
    let (status, body) = get("round");
    assert!(status == 400 && body["error"].as_str().unwrap().contains("round"), "{body}");
}
