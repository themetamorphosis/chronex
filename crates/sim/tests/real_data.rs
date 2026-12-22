//! Checks of the replay clock against the real price files in data/history.

use std::{fs::File, path::Path, sync::LazyLock};

use tv_core::{Minute, Symbol, Timeframe, read};
use tv_sim::{candles, changed, move_to, step_back, step_forward, visible};

fn load(id: &str) -> (Symbol, Vec<Minute>) {
    let symbol = Symbol::find(id).unwrap();
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/history").join(symbol.file_name());
    (symbol, read(File::open(path).unwrap(), symbol.decimals).unwrap())
}

static EUR: LazyLock<(Symbol, Vec<Minute>)> = LazyLock::new(|| load("EUR_USD"));
static XAU: LazyLock<(Symbol, Vec<Minute>)> = LazyLock::new(|| load("XAU_USD"));

/// Every timeframe in the menu, and two typed ones that don't divide the day evenly.
const ALL: [&str; 20] = [
    "1m", "2m", "3m", "5m", "7m", "10m", "15m", "30m", "45m", "1h", "2h", "3h", "4h", "1000m", "D", "W", "1M", "3M",
    "6M", "12M",
];

fn at(text: &str) -> u32 {
    let text = text.replace('Z', ":00Z");
    chrono::DateTime::parse_from_rfc3339(&text).unwrap().timestamp() as u32
}

fn tf(name: &str) -> Timeframe {
    name.parse().unwrap()
}

#[test]
fn golden_partial_candles() {
    let golden: serde_json::Value = serde_json::from_str(include_str!("../../../docs/golden.json")).unwrap();
    let partial = golden["partial"].as_array().unwrap();
    let mut passed = 0;
    for g in partial {
        let (symbol, minutes) = if g["symbol"] == "EUR_USD" { &*EUR } else { &*XAU };
        let time = |key: &str| at(g[key].as_str().unwrap());
        let page = candles(minutes, time("now"), tf(g["tf"].as_str().unwrap()), None, 1);
        let found = page.candles[0];
        // One digit more than the symbol has: 6 for EUR/USD, 4 for gold.
        let digits = 10f64.powi(symbol.decimals as i32 + 1);
        let expected = |key: &str| (g[key].as_f64().unwrap() * digits).round() as i64;
        let got = [found.open, found.high, found.low, found.close].map(|p| p * 5);
        assert_eq!(got, ["open", "high", "low", "close"].map(expected), "{g}");
        assert_eq!(found.time, time("start"), "{g}");
        assert_eq!(found.volume, g["volume"].as_u64().unwrap(), "{g}");
        assert_eq!(found.minutes as u64, g["minutes"].as_u64().unwrap(), "{g}");
        assert!(!page.more_after, "{g}");
        passed += 1;
    }
    println!("golden: {passed} of {} partial candles match", partial.len());
    assert_eq!(passed, 14);
}

#[test]
fn the_last_price_is_the_same_on_all_timeframes() {
    fastrand::seed(6);
    for i in 0..200 {
        let minutes = if i % 2 == 0 { &EUR.1 } else { &XAU.1 };
        // Any second, so also in weekends and in the middle of a minute.
        let time = fastrand::u32(minutes[0].time + 60..minutes[minutes.len() - 1].time);
        // Found the slow way, without the code being tested.
        let last = minutes.iter().rev().find(|m| m.time + 60 <= time).unwrap();
        assert_eq!(move_to(minutes, time), Some(last.time + 60));
        for name in ALL {
            let candle = *candles(minutes, last.time + 60, tf(name), None, 1).candles.last().unwrap();
            assert_eq!(candle.close, (last.bid[3] + last.ask[3]) as i64, "{name} at {time}");
        }
    }
}

/// Steps through all the data, on every timeframe, and back again at each stop.
/// Where the stops must be comes from the finished candles, not from the clock.
#[test]
fn every_step_forward_and_back() {
    std::thread::scope(|scope| {
        for (symbol, minutes) in [&*EUR, &*XAU] {
            for name in ALL {
                scope.spawn(move || {
                    let step = tf(name);
                    let mut used = 0;
                    let stops: Vec<_> = tv_core::candles(minutes, step, None, None, usize::MAX)
                        .candles
                        .iter()
                        .map(|c| {
                            used += c.minutes as usize;
                            minutes[used - 1].time + 60
                        })
                        .collect();
                    for pair in stops.windows(2) {
                        let (now, next) = (pair[0], pair[1]);
                        assert_eq!(step_forward(minutes, now, step), next, "{} {name} from {now}", symbol.id);
                        assert_eq!(step_back(minutes, next, step), now, "{} {name} back from {next}", symbol.id);
                    }
                    let end = *stops.last().unwrap();
                    assert_eq!(step_forward(minutes, end, step), end, "{} {name} at the end", symbol.id);
                    assert_eq!(step_back(minutes, stops[0], step), stops[0], "{} {name} at the start", symbol.id);
                });
            }
        }
    });
}

/// The same thing at the hard places, with the times written out.
#[test]
fn steps_across_closed_markets_and_clock_changes() {
    for (id, name, now, next) in [
        ("EUR_USD", "1h", "2024-02-16T22:00Z", "2024-02-18T23:00Z"), // an ordinary weekend
        ("XAU_USD", "1h", "2024-02-14T22:00Z", "2024-02-15T00:00Z"), // gold's daily break
        ("EUR_USD", "4h", "2024-03-08T22:00Z", "2024-03-11T01:00Z"), // New York clocks go forward
        ("XAU_USD", "4h", "2024-03-08T22:00Z", "2024-03-11T01:00Z"),
        ("EUR_USD", "4h", "2024-11-01T21:00Z", "2024-11-04T02:00Z"), // and back
        ("XAU_USD", "4h", "2024-11-01T21:00Z", "2024-11-04T02:00Z"),
        ("XAU_USD", "D", "2024-03-28T20:59Z", "2024-04-01T21:00Z"), // Good Friday
        ("XAU_USD", "1h", "2024-12-24T18:44Z", "2024-12-26T00:00Z"), // Christmas
        ("EUR_USD", "1h", "2024-12-31T22:00Z", "2025-01-01T23:00Z"), // New Year
    ] {
        let minutes = if id == "EUR_USD" { &EUR.1 } else { &XAU.1 };
        assert_eq!(step_forward(minutes, at(now), tf(name)), at(next), "{id} {name} from {now}");
        assert_eq!(step_back(minutes, at(next), tf(name)), at(now), "{id} {name} back from {next}");
    }
}

#[test]
fn from_the_middle_of_a_candle() {
    let now = at("2024-02-14T13:47Z");
    // Forward finishes the candle, back goes to just before it.
    assert_eq!(step_forward(&EUR.1, now, tf("1h")), at("2024-02-14T14:00Z"));
    assert_eq!(step_back(&EUR.1, now, tf("1h")), at("2024-02-14T13:00Z"));
    assert_eq!(step_forward(&EUR.1, now, tf("5m")), at("2024-02-14T13:50Z"));
}

/// A chart that only ever applies `changed` must look the same as one loaded fresh.
#[test]
fn changed_candles_keep_a_chart_right() {
    fastrand::seed(7);
    let minutes = &XAU.1;
    for name in ["1m", "7m", "1h", "4h", "D", "W", "1M"] {
        let mut now = at("2024-03-07T13:47Z");
        let mut chart = candles(minutes, now, tf(name), None, usize::MAX).candles;
        for _ in 0..60 {
            let step = tf(ALL[fastrand::usize(..15)]);
            let new = match fastrand::u32(..5) {
                0 | 1 => step_forward(minutes, now, step),
                2 | 3 => step_back(minutes, now, step),
                _ => move_to(minutes, now + fastrand::u32(..400_000) - 200_000).unwrap(),
            };
            let news = changed(minutes, now, new, tf(name), usize::MAX).unwrap();
            assert_eq!(changed(minutes, now, new, tf(name), news.len()).as_ref(), Some(&news));
            assert_eq!(changed(minutes, now, new, tf(name), news.len() - 1), None, "too many for one answer");
            chart.retain(|c| c.time < news[0].time);
            chart.extend(news);
            now = new;
            assert!(chart == candles(minutes, now, tf(name), None, usize::MAX).candles, "{name} at {now}");
            assert!(visible(minutes, now).last().unwrap().time + 60 == now);
        }
    }
}
