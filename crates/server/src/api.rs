//! The web server: `/api/symbols`, `/api/candles` and the page itself. Sessions are in `sessions`.

use std::{
    collections::HashMap,
    future::Future,
    net::TcpListener,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{Query, Request, State},
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use serde_json::{Value, json};
use tv_core::{Candle, Minute, SYMBOLS, Symbol, Timeframe};

use crate::backup;
use crate::drawings::{self, Drawings};
use crate::fetch::{self, Fetch, Sources};
use crate::page::Page;
use crate::sessions::{self, Sessions};
use crate::uninstall;
use crate::update::Updater;

pub const MOST: usize = 5000;
/// Year 2100. Later times are treated as this one.
pub const FAR_FUTURE: i64 = 4_102_444_800;

pub type Prices = Arc<Vec<(Symbol, Vec<Minute>)>>;
pub type Reply = Result<Json<Value>, (StatusCode, Json<Value>)>;

/// The whole app, with the prices loaded. `own` is the folder that uninstalling deletes, if that is offered.
pub fn app(
    data: &Path,
    page: Page,
    sources: Sources,
    own: Option<PathBuf>,
    updater: Option<Arc<Updater>>,
) -> Result<(Router, Arc<Fetch>), String> {
    let history = data.join("history");
    std::fs::create_dir_all(&history).map_err(|e| format!("{}: {e}", history.display()))?;
    page.check()?;
    let data = data.to_path_buf();
    let (app, fetch) = fetch::router(history, sources, {
        let data = data.clone();
        move || everything(&data, &page)
    })?;
    keep_backups(data);
    let app = app.merge(uninstall::router(fetch.clone(), own)).merge(crate::update::router(fetch.clone(), updater));
    Ok((app.layer(middleware::from_fn(only_here)), fetch))
}

/// Another website can give its own name the address of this computer, and then the browser lets it read and change
/// everything here. Its requests still carry that name.
async fn only_here(request: Request, next: Next) -> Response {
    let host = request.headers().get(header::HOST).and_then(|host| host.to_str().ok()).unwrap_or_default();
    if is_here(host) {
        return next.run(request).await;
    }
    (StatusCode::FORBIDDEN, Json(json!({ "error": "Only the app itself can do this." }))).into_response()
}

fn is_here(host: &str) -> bool {
    matches!(host.split(':').next(), Some("127.0.0.1" | "localhost"))
}

pub fn listen(port: u16) -> std::io::Result<TcpListener> {
    TcpListener::bind(("127.0.0.1", port))
}

pub fn serve(app: Router, listener: TcpListener) -> Result<(), String> {
    serve_until(app, listener, std::future::pending())
}

pub fn serve_until(
    app: Router,
    listener: TcpListener,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> Result<(), String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let runtime = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
    runtime.block_on(async {
        let listener = tokio::net::TcpListener::from_std(listener).map_err(|e| e.to_string())?;
        println!("Running at http://{}", listener.local_addr().map_err(|e| e.to_string())?);
        axum::serve(listener, app).with_graceful_shutdown(shutdown).await.map_err(|e| e.to_string())
    })
}

/// The app with the prices that the files have now. Built again when there are new ones.
fn everything(data: &Path, page: &Page) -> Result<Router, String> {
    let (prices, versions) = load_prices(&data.join("history"))?;
    let archive = Arc::new(crate::archive::Archive::new(data, prices.clone(), versions));
    let file = data.join("app.db");
    let app = router(prices.clone()).merge(sessions::router(Sessions::open(&file, prices.clone(), archive.clone())?));
    let app = app.merge(drawings::router(Drawings::open(&file, prices.clone(), archive.clone())?));
    let app = app.merge(crate::indicators::router(&file, prices, archive)?);
    Ok(page.serve(app))
}

/// A symbol without a file isn't there yet. A file that can't be read is a mistake.
type Loaded = (Prices, HashMap<&'static str, String>);
fn load_prices(history: &Path) -> Result<Loaded, String> {
    let prices = std::thread::scope(|scope| {
        SYMBOLS
            .map(|s| (s, history.join(s.file_name())))
            .into_iter()
            .filter(|(_, file)| !matches!(file.try_exists(), Ok(false)))
            .map(|(s, file)| {
                (
                    s,
                    scope.spawn(move || {
                        let bytes = std::fs::read(&file).map_err(|e| format!("{}: {e}", file.display()))?;
                        let rows =
                            tv_core::read(&bytes[..], s.decimals).map_err(|e| format!("{}: {e}", file.display()))?;
                        Ok::<_, String>((rows, crate::archive::key(&bytes)))
                    }),
                )
            })
            .collect::<Vec<_>>()
            .into_iter()
            .map(|(s, job)| Ok((s, job.join().map_err(|_| "loading prices crashed")??)))
            .collect::<Result<Vec<_>, String>>()
    })?;
    let (prices, versions): (Vec<_>, _) = prices.into_iter().map(|(s, (rows, key))| ((s, rows), (s.id, key))).unzip();
    match prices.iter().find(|(_, minutes)| minutes.is_empty()) {
        Some((s, _)) => Err(format!("The {} file has no prices in it", s.name)),
        None => Ok((Arc::new(prices), versions)),
    }
}

/// Today's copy of the saved work now, and every new day's while the app stays open.
fn keep_backups(data: PathBuf) {
    let copy = move || {
        if let Err(e) = backup::daily(&data, chrono::Local::now().date_naive()) {
            eprintln!("THE DAILY BACKUP FAILED: {e}");
        }
    };
    copy();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_secs(3600));
            copy();
        }
    });
}

fn router(prices: Prices) -> Router {
    Router::new().route("/api/symbols", get(symbols)).route("/api/candles", get(candles)).with_state(prices)
}

async fn symbols(State(prices): State<Prices>) -> Json<Value> {
    let list = prices.iter().map(|(s, minutes)| {
        json!({
            "symbol": s.id,
            "name": s.name,
            "decimals": s.decimals,
            "pip": s.pip,
            "first": minutes[0].time,
            "last": minutes[minutes.len() - 1].time,
        })
    });
    Json(list.collect())
}

async fn candles(State(prices): State<Prices>, Query(query): Query<HashMap<String, String>>) -> Reply {
    find_candles(&prices, &query).map(Json).map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))))
}

fn find_candles(prices: &[(Symbol, Vec<Minute>)], query: &HashMap<String, String>) -> Result<Value, String> {
    known_only(query.keys(), &["symbol", "tf", "before", "after", "limit"])?;
    let (symbol, minutes) = find_symbol(prices, needed(query, "symbol")?)?;
    let tf: Timeframe = needed(query, "tf")?.parse()?;
    let page = tv_core::candles(minutes, tf, time(query, "before")?, time(query, "after")?, limit(query)?);
    Ok(json!({
        "candles": rows(symbol, &page.candles),
        "more_before": page.more_before,
        "more_after": page.more_after,
    }))
}

pub fn find_symbol<'a>(prices: &'a [(Symbol, Vec<Minute>)], id: &str) -> Result<&'a (Symbol, Vec<Minute>), String> {
    prices.iter().find(|(s, _)| s.id == id).ok_or_else(|| format!("Unknown symbol \"{id}\"."))
}

pub fn known_only<'a>(mut names: impl Iterator<Item = &'a String>, known: &[&str]) -> Result<(), String> {
    match names.find(|k| !known.contains(&k.as_str())) {
        Some(name) => Err(format!("Unknown setting \"{name}\". Use {}.", known.join(", "))),
        None => Ok(()),
    }
}

pub fn needed<'a>(query: &'a HashMap<String, String>, name: &str) -> Result<&'a String, String> {
    query.get(name).ok_or_else(|| format!("\"{name}\" is missing."))
}

pub fn time(query: &HashMap<String, String>, name: &str) -> Result<Option<u32>, String> {
    match query.get(name) {
        None => Ok(None),
        Some(text) => match text.parse::<i64>() {
            Ok(t) => Ok(Some(t.clamp(0, FAR_FUTURE) as u32)),
            Err(_) => Err(format!("\"{name}\" must be a time in unix seconds, not \"{text}\".")),
        },
    }
}

pub fn limit(query: &HashMap<String, String>) -> Result<usize, String> {
    match query.get("limit") {
        None => Ok(1000),
        Some(text) => match text.parse() {
            Ok(n @ 1..=MOST) => Ok(n),
            _ => Err(format!("\"limit\" must be a whole number from 1 to {MOST}, not \"{text}\".")),
        },
    }
}

/// Candles as the browser gets them: `[time, open, high, low, close, volume]`.
pub fn rows(symbol: &Symbol, candles: &[Candle]) -> Value {
    let price = |p| symbol.middle(p);
    let row = |c: &Candle| json!([c.time, price(c.open), price(c.high), price(c.low), price(c.close), c.volume]);
    candles.iter().map(row).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use tower::ServiceExt;

    /// Ten minutes from Wednesday 14 February 2024, 13:30 UTC.
    const START: u32 = 1_707_917_400;

    fn ask(path: &str) -> (StatusCode, Value) {
        let minutes =
            (0..10).map(|i| Minute { time: START + i * 60, bid: [107112; 4], ask: [107113; 4], volume: 1 }).collect();
        let app = router(Arc::new(vec![(SYMBOLS[0], minutes)]));
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let reply = app.oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
            let status = reply.status();
            let body = axum::body::to_bytes(reply.into_body(), usize::MAX).await.unwrap();
            (status, serde_json::from_slice(&body).unwrap())
        })
    }

    #[test]
    fn only_the_app_itself_gets_an_answer() {
        let ask = |host: Option<&str>| {
            let app = Router::new().route("/", get(async || "prices")).layer(middleware::from_fn(only_here));
            let request = host.into_iter().fold(Request::get("/"), |request, host| request.header("host", host));
            let reply = app.oneshot(request.body(Body::empty()).unwrap());
            tokio::runtime::Runtime::new().unwrap().block_on(reply).unwrap().status()
        };
        for host in ["127.0.0.1:8080", "localhost:8081", "localhost"] {
            assert_eq!(ask(Some(host)), StatusCode::OK, "{host}");
        }
        for host in [Some("example.com:8080"), Some("127.0.0.1.example.com"), Some(""), None] {
            assert_eq!(ask(host), StatusCode::FORBIDDEN, "{host:?}");
        }
    }

    #[test]
    fn symbols_reply() {
        let expected = json!([{
            "symbol": "EUR_USD", "name": "EUR/USD", "decimals": 5, "pip": 0.0001, "first": START, "last": START + 540,
        }]);
        assert_eq!(ask("/api/symbols"), (StatusCode::OK, expected));
    }

    #[test]
    fn candles_reply() {
        let p = 1.071125;
        let row = |i: u32| json!([START + i * 300, p, p, p, p, 5]);
        let url = "/api/candles?symbol=EUR_USD&tf=5m";
        let reply = |rows: Vec<Value>, before: bool, after: bool| {
            (StatusCode::OK, json!({ "candles": rows, "more_before": before, "more_after": after }))
        };
        assert_eq!(ask(url), reply(vec![row(0), row(1)], false, false));
        assert_eq!(ask(&format!("{url}&limit=1")), reply(vec![row(1)], true, false));
        assert_eq!(ask(&format!("{url}&before={}", START + 300)), reply(vec![row(0)], false, true));
        assert_eq!(ask(&format!("{url}&after={START}")), reply(vec![row(1)], true, false));
        assert_eq!(ask(&format!("{url}&before=-5")), reply(vec![], false, true));
        assert_eq!(ask(&format!("{url}&after=99999999999999")), reply(vec![], true, false));
    }

    #[test]
    fn mistakes_are_explained() {
        for (query, word) in [
            ("tf=5m", "symbol"),
            ("symbol=GBP_USD&tf=5m", "GBP_USD"),
            ("symbol=EUR_USD", "tf"),
            ("symbol=EUR_USD&tf=5x", "5x"),
            ("symbol=EUR_USD&tf=5m&limit=5001", "5000"),
            ("symbol=EUR_USD&tf=5m&limit=0", "limit"),
            ("symbol=EUR_USD&tf=5m&before=yesterday", "before"),
            ("symbol=EUR_USD&tf=5m&bfore=1", "bfore"),
        ] {
            let (status, body) = ask(&format!("/api/candles?{query}"));
            assert_eq!(status, StatusCode::BAD_REQUEST, "{query}");
            assert!(body["error"].as_str().unwrap().contains(word), "{query}: {body}");
        }
    }
}
