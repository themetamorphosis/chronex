//! The web server: `/api/symbols`, `/api/candles` and the page itself.

use std::{collections::HashMap, path::Path, sync::Arc};

use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::get,
};
use serde_json::{Value, json};
use tower_http::services::ServeDir;
use tv_core::{Minute, SYMBOLS, Symbol, Timeframe};

const MOST: usize = 5000;
/// Year 2100. Later times are treated as this one.
const FAR_FUTURE: i64 = 4_102_444_800;

type Prices = Arc<Vec<(Symbol, Vec<Minute>)>>;
type Reply = Result<Json<Value>, (StatusCode, Json<Value>)>;

pub fn serve(history: &Path, web: &Path, port: u16) -> Result<(), String> {
    let prices = std::thread::scope(|scope| {
        SYMBOLS
            .map(|s| (s, scope.spawn(move || crate::load(&history.join(s.file_name()), s))))
            .into_iter()
            .map(|(s, job)| Ok((s, job.join().map_err(|_| "loading prices crashed")??)))
            .collect::<Result<Vec<_>, String>>()
    })?;
    if let Some((s, _)) = prices.iter().find(|(_, minutes)| minutes.is_empty()) {
        return Err(format!("The {} file has no prices in it", s.name));
    }

    if !web.join("index.html").is_file() {
        return Err(format!(
            "The page isn't built yet: {} has no index.html. Run: npm --prefix web run build",
            web.display()
        ));
    }

    let runtime = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
    runtime.block_on(async {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
            .await
            .map_err(|e| format!("can't use port {port}: {e}"))?;
        println!("Running at http://{}", listener.local_addr().map_err(|e| e.to_string())?);
        let app = router(Arc::new(prices)).fallback_service(ServeDir::new(web));
        axum::serve(listener, app).await.map_err(|e| e.to_string())
    })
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
    let known = ["symbol", "tf", "before", "after", "limit"];
    if let Some(name) = query.keys().find(|k| !known.contains(&k.as_str())) {
        return Err(format!("Unknown setting \"{name}\". Use {}.", known.join(", ")));
    }
    let needed = |name: &str| query.get(name).ok_or_else(|| format!("\"{name}\" is missing."));
    let time = |name: &str| match query.get(name) {
        None => Ok(None),
        Some(text) => match text.parse::<i64>() {
            Ok(t) => Ok(Some(t.clamp(0, FAR_FUTURE) as u32)),
            Err(_) => Err(format!("\"{name}\" must be a time in unix seconds, not \"{text}\".")),
        },
    };

    let id = needed("symbol")?;
    let (symbol, minutes) =
        prices.iter().find(|(s, _)| s.id == id).ok_or_else(|| format!("Unknown symbol \"{id}\"."))?;
    let tf: Timeframe = needed("tf")?.parse()?;
    let limit = match query.get("limit") {
        None => 1000,
        Some(text) => match text.parse() {
            Ok(n @ 1..=MOST) => n,
            _ => return Err(format!("\"limit\" must be a whole number from 1 to {MOST}, not \"{text}\".")),
        },
    };

    let page = tv_core::candles(minutes, tf, time("before")?, time("after")?, limit);
    let price = |p| symbol.middle(p);
    let rows: Vec<_> = page
        .candles
        .iter()
        .map(|c| (c.time, price(c.open), price(c.high), price(c.low), price(c.close), c.volume))
        .collect();
    Ok(json!({ "candles": rows, "more_before": page.more_before, "more_after": page.more_after }))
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
