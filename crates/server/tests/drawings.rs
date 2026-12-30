//! Runs the real program and uses its drawing calls. Everything goes to a temporary folder, never to `data/`.

use std::{
    fs::{self, File},
    io::{BufRead, BufReader},
    path::PathBuf,
    process::{Child, Command, Stdio},
};

use serde_json::{Value, json};
use tv_core::{Minute, SYMBOLS};

/// Wednesday 14 February 2024, 13:30 UTC.
const START: u32 = 1_707_917_400;

struct Server {
    folder: PathBuf,
    child: Option<Child>,
    url: String,
    web: ureq::Agent,
}

impl Server {
    /// Two hours of made-up prices.
    fn new(name: &str) -> Server {
        Server::with(name, (0..120).map(|i| START + i * 60).collect())
    }

    /// With a price in each of these minutes.
    fn with(name: &str, times: Vec<u32>) -> Server {
        let folder = std::env::temp_dir().join(format!("chronex-drawings-{name}-{}", std::process::id()));
        fs::create_dir_all(folder.join("history")).unwrap();
        fs::write(folder.join("index.html"), "").unwrap();
        for s in SYMBOLS {
            let minutes: Vec<_> =
                times.iter().map(|&time| Minute { time, bid: [107112; 4], ask: [107113; 4], volume: 1 }).collect();
            tv_core::write(File::create(folder.join("history").join(s.file_name())).unwrap(), &minutes, s.decimals)
                .unwrap();
        }
        let web = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let mut server = Server { folder, child: None, url: String::new(), web };
        server.start();
        server
    }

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

    /// The hard way, as a crash or a power cut would.
    fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn get(&self, path: &str) -> (u16, Value) {
        read(self.web.get(format!("{}{path}", self.url)).call())
    }

    fn put(&self, body: Value) -> (u16, Value) {
        let request = self.web.put(format!("{}/api/drawings", self.url)).header("content-type", "application/json");
        read(request.send(body.to_string()))
    }

    fn delete(&self, body: Value) -> (u16, Value) {
        let request = self.web.delete(format!("{}/api/drawings", self.url)).header("content-type", "application/json");
        read(request.force_send_body().send(body.to_string()))
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop();
        let _ = fs::remove_dir_all(&self.folder);
    }
}

fn read(reply: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> (u16, Value) {
    let mut reply = reply.unwrap();
    let text = reply.body_mut().read_to_string().unwrap();
    (reply.status().as_u16(), serde_json::from_str(&text).unwrap_or(Value::String(text)))
}

fn line(id: &str, price: f64) -> Value {
    json!({
        "id": id,
        "tool": "trend-line",
        "points": [{ "time": START, "price": price }, { "time": START + 9_000_000, "price": 1.071125 }],
        "style": { "color": "#464646", "width": 1, "dash": "solid" },
        "locked": false,
        "order": 1,
    })
}

#[test]
fn drawings_are_kept_per_symbol_exactly_as_they_were() {
    let mut server = Server::new("kept");
    let of = |server: &Server, symbol: &str| server.get(&format!("/api/drawings?symbol={symbol}"));
    assert_eq!(of(&server, "EUR_USD"), (200, json!([])));
    let save = |list: Value| json!({ "symbol": "EUR_USD", "drawings": list, "base":{"a":null,"b":null} });
    assert_eq!(server.put(save(json!([line("a", 1.1), line("b", 1.2)]))), (200, json!({ "saved": 2 })));
    assert_eq!(
        server.put(json!({"symbol":"EUR_USD","drawings":[line("a",1.071234567)],"base":{"a":line("a",1.1)}})),
        (200, json!({ "saved": 1 }))
    );
    let expected = (200, json!([line("a", 1.071234567), line("b", 1.2)]));
    assert_eq!(of(&server, "EUR_USD"), expected);
    server.start();
    assert_eq!(of(&server, "EUR_USD"), expected, "after a crash");
    assert_eq!(of(&server, "XAU_USD"), (200, json!([])));

    let gone = |symbol: &str, ids: Value| json!({ "symbol": symbol, "ids": ids, "base":{"a":line("a",1.071234567),"never":null} });
    assert_eq!(server.delete(gone("XAU_USD", json!(["a"]))), (200, json!({ "deleted": 0 })));
    assert_eq!(server.delete(gone("EUR_USD", json!(["a", "never"]))), (200, json!({ "deleted": 1 })));
    assert_eq!(of(&server, "EUR_USD"), (200, json!([line("b", 1.2)])));
}

#[test]
fn mistakes_are_explained_and_change_nothing() {
    let server = Server::new("mistakes");
    let with = |part: &str, value: Value| {
        let mut wrong = line("x", 1.1);
        wrong[part] = value;
        wrong
    };
    for (drawing, word) in [
        (with("id", json!("")), "id"),
        (with("points", json!([])), "points"),
        (with("points", json!([{ "time": START, "price": 0 }])), "price"),
        (with("points", json!([{ "time": "today", "price": 1 }])), "time"),
        (with("points", json!([{ "time": START, "price": 1, "x": 5 }])), "point"),
        (with("style", json!("red")), "style"),
        (with("locked", json!(1)), "locked"),
        (with("order", Value::Null), "order"),
        (with("pixels", json!(5)), "pixels"),
    ] {
        let (status, body) = server.put(json!({ "symbol": "EUR_USD", "drawings": [line("good", 1.1), drawing] }));
        assert_eq!(status, 400, "{word}: {body}");
        assert!(body["error"].as_str().unwrap().contains(word), "{word}: {body}");
    }
    assert_eq!(server.put(json!({ "symbol": "GBP_USD", "drawings": [] })).0, 400);
    assert_eq!(server.delete(json!({ "symbol": "EUR_USD", "ids": [5] })).0, 400);
    assert_eq!(server.get("/api/drawings").0, 400);
    assert_eq!(server.get("/api/drawings?symbol=EUR_USD"), (200, json!([])));
}

/// Gold is closed from 17:00 to 18:00 in New York, so the candle of 17:00 has its first price an hour later.
#[test]
fn places_count_a_candle_from_its_start_once_it_has_a_price() {
    let evening = 1_707_948_000; // 14 February 2024, 17:00 in New York
    let minutes = (evening - 7200..evening).chain(evening + 3600..evening + 14_400).step_by(60).collect();
    let server = Server::with("gold", minutes);
    let session = |now: u32| {
        let start = json!({ "name": "Test", "symbol": "XAU_USD", "start": now });
        let request =
            server.web.post(format!("{}/api/sessions", server.url)).header("content-type", "application/json");
        read(request.send(start.to_string())).1["id"].to_string()
    };
    let places = |more: &str| {
        let answer = server.get(&format!("/api/drawings/places?symbol=XAU_USD&tf=4h&around=true{more}"));
        assert_eq!(answer.0, 200, "{}", answer.1);
        answer.1
    };
    let (late, early) = (session(evening + 10_800), session(evening));
    let noon = evening - 14_400;
    let expected = json!({ "places": [2], "around": [[evening, null]] });
    assert_eq!(places(&format!("&times={evening}&session={late}")), expected);
    assert_eq!(places(&format!("&times={evening}")), expected);
    let both = places(&format!("&times={evening},{}&session={late}", evening + 9000));
    assert_eq!(both["places"], json!([2, 2]), "another question at once changes nothing");
    let expected = json!({ "places": [1, 0], "around": [[noon, null], [null, noon]] });
    assert_eq!(places(&format!("&times={evening},5&session={early}")), expected, "it has no price yet");
    let expected = json!({ "places": [1], "around": [[noon, evening]] });
    assert_eq!(places(&format!("&times={}&session={late}", evening - 1)), expected);
}

#[test]
fn places_count_candles_and_tell_nothing_after_now() {
    let server = Server::new("places");
    let places = |more: &str| server.get(&format!("/api/drawings/places?symbol=EUR_USD{more}"));
    let times = |list: &[u32]| list.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let asked = times(&[START - 1, START, START + 299, START + 300, START + 7199, START + 999_999]);
    assert_eq!(places(&format!("&tf=5m&times={asked}")), (200, json!({ "places": [0, 1, 1, 2, 24, 24] })));

    let start = json!({ "name": "Test", "symbol": "EUR_USD", "start": START + 600 });
    let request = server.web.post(format!("{}/api/sessions", server.url)).header("content-type", "application/json");
    let (_, session) = read(request.send(start.to_string()));
    let id = &session["id"];
    let expected = (200, json!({ "places": [0, 1, 1, 2, 2, 2] }));
    assert_eq!(places(&format!("&tf=5m&times={asked}&session={id}")), expected, "cut off at now");
    let expected = (200, json!({ "places": [0], "back": [START + 300, 0] }));
    assert_eq!(places(&format!("&tf=5m&times=0&back=0&session={id}")), expected, "the newest one at now");
    let expected = (200, json!({ "places": [0], "back": [START, 1] }));
    assert_eq!(places(&format!("&tf=5m&times=0&back=9&session={id}")), expected, "the oldest, when there are fewer");
    for wrong in [
        "&tf=5m&times=1&back=-1",
        "&tf=5m&times=",
        "&tf=5m&times=a",
        "&tf=5x&times=1",
        "&tf=5m",
        "&tf=5m&times=1&session=99",
    ] {
        assert_eq!(places(wrong).0, 400, "{wrong}");
    }
}

#[test]
fn stale_edits_and_deletes_are_atomic() {
    let server = Server::new("conflict");
    let update = |base: Value, price: f64| {
        server.put(json!({"symbol":"EUR_USD","base":{"a":base},"drawings":[line("a",price)]})).0
    };
    assert_eq!(update(Value::Null, 1.1), 200);
    assert_eq!(update(line("a", 1.1), 1.2), 200);
    assert_eq!(update(line("a", 1.1), 1.3), 412);
    let delete = |base| server.delete(json!({"symbol":"EUR_USD","base":{"a":base},"ids":["a"]})).0;
    assert_eq!(delete(line("a", 1.1)), 412);
    assert_eq!(delete(line("a", 1.2)), 200);
    assert_eq!(update(line("a", 1.2), 1.4), 412);
    assert_eq!(server.get("/api/drawings?symbol=EUR_USD").1, json!([]));
}
