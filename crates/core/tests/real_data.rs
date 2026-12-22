//! Checks against the real price files in data/history.

use std::{fs::File, path::Path, sync::LazyLock, time::Instant};

use tv_core::{Minute, Symbol, Timeframe, candles, read};

fn load(id: &str) -> (Symbol, Vec<Minute>) {
    let symbol = Symbol::find(id).unwrap();
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/history").join(symbol.file_name());
    (symbol, read(File::open(path).unwrap(), symbol.decimals).unwrap())
}

static EUR: LazyLock<(Symbol, Vec<Minute>)> = LazyLock::new(|| load("EUR_USD"));
static XAU: LazyLock<(Symbol, Vec<Minute>)> = LazyLock::new(|| load("XAU_USD"));

const ALL: [&str; 18] =
    ["1m", "2m", "3m", "5m", "10m", "15m", "30m", "45m", "1h", "2h", "3h", "4h", "D", "W", "1M", "3M", "6M", "12M"];

#[test]
fn golden_full_candles() {
    let golden: serde_json::Value = serde_json::from_str(include_str!("../../../docs/golden.json")).unwrap();
    let full = golden["full"].as_array().unwrap();
    let time = |v: &serde_json::Value| {
        let text = v.as_str().unwrap().replace('Z', ":00Z");
        chrono::DateTime::parse_from_rfc3339(&text).unwrap().timestamp() as u32
    };
    let mut passed = 0;
    for g in full {
        let (symbol, minutes) = if g["symbol"] == "EUR_USD" { &*EUR } else { &*XAU };
        let tf: Timeframe = g["tf"].as_str().unwrap().parse().unwrap();
        let found = candles(minutes, tf, Some(time(&g["at"]) + 1), None, 1).candles[0];
        // One digit more than the symbol has: 6 for EUR/USD, 4 for gold.
        let digits = 10f64.powi(symbol.decimals as i32 + 1);
        let expected = |key: &str| (g[key].as_f64().unwrap() * digits).round() as i64;
        let got = [found.open, found.high, found.low, found.close].map(|p| p * 5);
        assert_eq!(got, ["open", "high", "low", "close"].map(expected), "{g}");
        assert_eq!(found.time, time(&g["start"]), "{g}");
        assert_eq!(found.volume, g["volume"].as_u64().unwrap(), "{g}");
        assert_eq!(found.minutes as u64, g["minutes"].as_u64().unwrap(), "{g}");
        passed += 1;
    }
    println!("golden: {passed} of {} full candles match", full.len());
    assert_eq!(passed, 30);
}

#[test]
fn paging_gives_every_candle_once() {
    let minutes = &EUR.1;
    for (name, size) in [("5m", 5000), ("5m", 777), ("7m", 1000), ("4h", 100), ("W", 7), ("1M", 1)] {
        let tf: Timeframe = name.parse().unwrap();
        let whole = candles(minutes, tf, None, None, usize::MAX);
        assert!(!whole.more_before && !whole.more_after);
        assert!(whole.candles.windows(2).all(|w| w[0].time < w[1].time));
        assert_eq!(whole.candles.iter().map(|c| c.minutes as usize).sum::<usize>(), minutes.len());

        let (mut back, mut before) = (Vec::new(), None);
        loop {
            let page = candles(minutes, tf, before, None, size);
            assert_eq!(page.more_after, before.is_some());
            before = Some(page.candles[0].time);
            back.splice(0..0, page.candles);
            if !page.more_before {
                break;
            }
        }
        assert!(back == whole.candles, "{name} backwards in pages of {size}");

        let (mut forward, mut after) = (Vec::new(), Some(0));
        loop {
            let page = candles(minutes, tf, None, after, size);
            after = Some(page.candles.last().unwrap().time);
            forward.extend(page.candles);
            if !page.more_after {
                break;
            }
        }
        assert!(forward == whole.candles, "{name} forwards in pages of {size}");
    }
}

#[test]
fn five_thousand_candles_are_fast() {
    for (symbol, minutes) in [&*EUR, &*XAU] {
        // Also typed ones: lengths that don't fit in an hour or a day, and nearly a whole day.
        for name in ALL.into_iter().chain(["7m", "11m", "97m", "1439m"]) {
            let tf: Timeframe = name.parse().unwrap();
            for (before, after) in [(None, None), (None, Some(0))] {
                let start = Instant::now();
                let page = candles(minutes, tf, before, after, 5000);
                let took = start.elapsed();
                assert!(took.as_millis() < 50, "{} {name}: {} candles took {took:?}", symbol.id, page.candles.len());
            }
        }
    }
}

#[test]
fn writing_gives_back_the_same_text() {
    use std::io::Read;
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/history/XAU_USD_M1.csv.gz");
    let unzip = |file: &mut dyn Read| {
        let mut text = Vec::new();
        flate2::read::MultiGzDecoder::new(file).read_to_end(&mut text).unwrap();
        text
    };
    let written = tv_core::write(Vec::new(), &XAU.1, 3).unwrap();
    assert!(unzip(&mut &written[..]) == unzip(&mut File::open(path).unwrap()));
}
