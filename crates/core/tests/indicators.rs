//! Indicators and timings against values worked out by hand, and against the real prices.

use std::{fs::File, path::Path};

use chrono::NaiveTime;
use chrono_tz::{America::New_York, Asia::Tokyo, Europe::London, Tz};
use tv_core::{Checkpoints, Drawn, Minute, Study, Symbol, Timeframe, hours, moments, read, studies};

fn at(text: &str) -> u32 {
    chrono::DateTime::parse_from_rfc3339(text).unwrap().timestamp() as u32
}

/// Bid and ask are the same, so a candle's points are twice these.
fn minute(time: u32, high: i32, low: i32, close: i32, volume: u32) -> Minute {
    Minute { time, bid: [close, high, low, close], ask: [close, high, low, close], volume }
}

fn tf(name: &str) -> Timeframe {
    name.parse().unwrap()
}

/// Closes 10, 11, 12, 11, 13, each with a high 1 above and a low 1 below it.
fn five() -> Vec<Minute> {
    let start = at("2024-02-14T13:30:00Z");
    [10, 11, 12, 11, 13].iter().zip(0..).map(|(c, i)| minute(start + i * 60, c + 1, c - 1, *c, 1)).collect()
}

/// `size` is what one point counts for: 2 for prices.
fn check(study: Study, size: f64, expected: &[&[Option<f64>]]) {
    let minutes = five();
    let (times, values) = studies(&minutes, tf("1m"), &[study], minutes[0].time, minutes[4].time);
    assert_eq!(times, minutes.iter().map(|m| m.time).collect::<Vec<_>>());
    assert_eq!(values[0].len(), 5);
    for (i, (row, wanted)) in values[0].iter().zip(expected).enumerate() {
        assert_eq!(row.len(), wanted.len(), "{study:?} candle {i}");
        for (value, wanted) in row.iter().zip(*wanted) {
            match (value, wanted) {
                (Some(v), Some(w)) => {
                    assert!((v / size - w).abs() < 1e-6, "{study:?} candle {i}: {} not {w}", v / size)
                }
                _ => assert_eq!(value, wanted, "{study:?} candle {i}"),
            }
        }
    }
}

const N: Option<f64> = None;

#[test]
fn averages_by_hand() {
    check(Study::Sma(3), 2.0, &[&[N], &[N], &[Some(11.0)], &[Some(34.0 / 3.0)], &[Some(12.0)]]);
    // Begins at the plain average, and then goes half of the way to each new close.
    check(Study::Ema(3), 2.0, &[&[N], &[N], &[Some(11.0)], &[Some(11.0)], &[Some(12.0)]]);
}

#[test]
fn rsi_by_hand() {
    // Up 1, 1, 0 and down 0, 0, 1: averages 2/3 and 1/3. Then up 2: 10/9 and 2/9.
    check(Study::Rsi(3), 1.0, &[&[N], &[N], &[N], &[Some(66.666_666_7)], &[Some(83.333_333_3)]]);
}

/// The price falls once at 12:01 and then stands still. The average loss gets smaller forever but never becomes nothing,
/// so RSI stays 0, whichever candles somebody asks for.
#[test]
fn a_fall_long_ago_still_counts() {
    let noon = at("2024-02-14T12:00:00Z");
    let minutes: Vec<_> = (0..66).map(|i| (noon + i * 60, if i == 0 { 101 } else { 100 })).collect();
    let minutes: Vec<_> = minutes.into_iter().map(|(time, p)| minute(time, p, p, p, 1)).collect();
    let last = minutes[65].time;
    for from in [noon, noon + 600, last] {
        let (_, values) = studies(&minutes, tf("1m"), &[Study::Rsi(2)], from, last);
        assert_eq!(values[0].last().unwrap(), &[Some(0.0)], "from {from}");
    }
}

/// Averages that never quite forget are the same to the last digit, whatever part of the history is asked for.
#[test]
fn where_the_question_begins_changes_nothing() {
    let start = at("2024-02-12T00:00:00Z");
    // Quiet for hours at a time, with a jump now and then.
    let price = |i: u32| 107_000 + (i / 190 * 7919 % 301) as i32;
    let minutes: Vec<_> = (0..4000).map(|i| (start + i * 60, price(i))).collect();
    let minutes: Vec<_> = minutes.into_iter().map(|(t, p)| minute(t, p + 3, p - 2, p, 1)).collect();
    let list =
        [Study::Rsi(2), Study::Rsi(14), Study::Ema(3), Study::Atr(2), Study::Macd { fast: 2, slow: 3, signal: 2 }];
    for name in ["1m", "3m", "15m", "4h"] {
        let last = minutes[3999].time;
        let (times, all) = studies(&minutes, tf(name), &list, start, last);
        for i in (0..times.len()).step_by(37) {
            let (_, one) = studies(&minutes, tf(name), &list, times[i], times[i]);
            for (study, (one, all)) in list.iter().zip(one.iter().zip(&all)) {
                assert_eq!(one[0], all[i], "{study:?} on {name}, candle {i}");
            }
        }
    }
}

/// What was noted on the way never changes a value, in whatever order somebody asks and wherever the prices end.
#[test]
fn notes_change_nothing() {
    fastrand::seed(15);
    let start = at("2024-02-12T00:00:00Z");
    let minutes: Vec<_> = (0..60_000)
        .map(|i| {
            let p = 107_000 + if i % 5000 < 3000 { fastrand::i32(0..50) } else { 0 };
            minute(start + i * 60, p + 3, p - 2, p, 1)
        })
        .collect();
    let list = [Study::Rsi(2), Study::Ema(500), Study::Atr(14), Study::Macd { fast: 12, slow: 26, signal: 9 }];
    let notes = Checkpoints::default();
    for _ in 0..60 {
        let name = ["1m", "7m", "4h", "D"][fastrand::usize(..4)];
        let seen = &minutes[..fastrand::usize(1..minutes.len())];
        let [from, until] = [0, 300].map(|more| seen[fastrand::usize(..seen.len())].time + more * 60);
        let (from, until) = (from.min(until), until.max(from).min(from + 900 * 60));
        let some = &list[fastrand::usize(..4)..];
        assert_eq!(
            notes.studies(seen, tf(name), Drawn::Real, some, from, until),
            studies(seen, tf(name), some, from, until),
            "{name}"
        );
    }
}

#[test]
fn bollinger_by_hand() {
    // 10, 11, 12: the deviation is the root of 2/3.
    let first = [Some(11.0), Some(12.632_993_2), Some(9.367_006_8)];
    // 11, 12, 11: the root of 2/9. 12, 11, 13: the root of 2/3 again.
    let second = [Some(11.333_333_3), Some(12.276_142_4), Some(10.390_524_3)];
    let third = [Some(12.0), Some(13.632_993_2), Some(10.367_006_8)];
    check(Study::Bollinger { length: 3, width: 2.0 }, 2.0, &[&[N; 3], &[N; 3], &first, &second, &third]);
}

#[test]
fn macd_by_hand() {
    // EMA 2: 10.5, 11.5, 11.166667, 12.388889 from the second candle on. EMA 3: 11, 11, 12 from the third.
    let rows: [&[Option<f64>]; 5] = [
        &[N; 3],
        &[N; 3],
        &[N, Some(0.5), N],
        &[Some(-0.166_666_7), Some(0.166_666_7), Some(0.333_333_3)],
        &[Some(0.018_518_5), Some(0.388_888_9), Some(0.370_370_4)],
    ];
    check(Study::Macd { fast: 2, slow: 3, signal: 2 }, 2.0, &rows);
}

#[test]
fn atr_by_hand() {
    // Ranges 2, 2, 2, 2, and 3 for the last: from the close before it at 11 up to 14.
    check(Study::Atr(3), 2.0, &[&[N], &[N], &[Some(2.0)], &[Some(2.0)], &[Some(7.0 / 3.0)]]);
}

#[test]
fn vwap_begins_again_at_17_in_new_york_in_winter_and_summer() {
    for evening in ["2024-02-14T22:00:00Z", "2024-06-12T21:00:00Z"] {
        let evening = at(evening);
        let minutes = [
            minute(evening - 120, 13, 10, 10, 1),
            minute(evening - 60, 24, 18, 18, 3),
            minute(evening, 33, 27, 30, 5),
            minute(evening + 60, 36, 36, 36, 10),
        ];
        // (11 + 3 * 20) / 4, and after 17:00 (5 * 30 + 10 * 36) / 15.
        for from in 0..4 {
            let (_, values) = studies(&minutes, tf("1m"), &[Study::Vwap], minutes[from].time, evening + 60);
            let found: Vec<_> = values[0].iter().map(|row| row[0].unwrap() / 2.0).collect();
            for (value, wanted) in found.iter().zip(&[11.0, 17.75, 30.0, 34.0][from..]) {
                assert!((value - wanted).abs() < 1e-9, "from {from}: {value} not {wanted}");
            }
        }
        let (_, daily) = studies(&minutes, tf("D"), &[Study::Vwap], evening, evening);
        assert_eq!(daily[0], [[None]]);
    }
}

#[test]
fn high_and_low_of_the_day_and_week_before() {
    // A Thursday, the Friday after it, the Monday after that (from Sunday evening) and Tuesday.
    let minutes = [
        minute(at("2024-02-15T12:00:00Z"), 50, 40, 45, 1),
        minute(at("2024-02-16T12:00:00Z"), 48, 44, 45, 1),
        minute(at("2024-02-18T22:30:00Z"), 60, 55, 57, 1),
        minute(at("2024-02-19T12:00:00Z"), 62, 58, 59, 1),
        minute(at("2024-02-19T22:00:00Z"), 70, 69, 69, 1),
    ];
    let row = |numbers: [Option<u32>; 4]| numbers.map(|n| n.map(|n| n as f64 * 2.0)).to_vec();
    let expected = [
        row([None; 4]),
        row([Some(50), Some(40), None, None]),
        row([Some(48), Some(44), Some(50), Some(40)]),
        row([Some(48), Some(44), Some(50), Some(40)]),
        row([Some(62), Some(55), Some(50), Some(40)]),
    ];
    for from in 0..5 {
        let (_, values) = studies(&minutes, tf("15m"), &[Study::Previous], minutes[from].time, minutes[4].time);
        assert_eq!(values[0], expected[from..], "from {from}");
    }
    // A daily candle has only a week before it, and a weekly one nothing.
    let (_, daily) = studies(&minutes, tf("D"), &[Study::Previous], minutes[4].time, minutes[4].time);
    assert_eq!(daily[0], [row([None, None, Some(50), Some(40)])]);
    let (_, weekly) = studies(&minutes, tf("W"), &[Study::Previous], minutes[4].time, minutes[4].time);
    assert_eq!(weekly[0], [row([None; 4])]);
}

fn clock(text: &str) -> NaiveTime {
    NaiveTime::parse_from_str(text, "%H:%M").unwrap()
}

/// Every minute of two days with the minute's own number as its price.
fn two_days(from: &str) -> Vec<Minute> {
    (0..2880).map(|i| (at(from) + i as u32 * 60, 1000 + i)).map(|(time, p)| minute(time, p, p, p, 1)).collect()
}

#[test]
fn hours_follow_each_citys_clock() {
    let cases: [(Tz, &str, &str, &str, &str, &str); 6] = [
        (Tokyo, "08:00", "14:00", "2024-06-12T00:00:00Z", "2024-06-12T23:00:00Z", "2024-06-13T04:45:00Z"),
        (Tokyo, "08:00", "14:00", "2024-12-11T00:00:00Z", "2024-12-11T23:00:00Z", "2024-12-12T04:45:00Z"),
        (New_York, "08:30", "09:45", "2024-06-12T00:00:00Z", "2024-06-12T12:30:00Z", "2024-06-12T13:30:00Z"),
        (New_York, "08:30", "09:45", "2024-12-11T00:00:00Z", "2024-12-11T13:30:00Z", "2024-12-11T14:30:00Z"),
        (London, "15:00", "17:00", "2024-06-12T00:00:00Z", "2024-06-12T14:00:00Z", "2024-06-12T15:45:00Z"),
        (London, "15:00", "17:00", "2024-12-11T00:00:00Z", "2024-12-11T15:00:00Z", "2024-12-11T16:45:00Z"),
    ];
    for (zone, start, end, data, first, last) in cases {
        let minutes = two_days(data);
        let first = at(first);
        let found = hours(&minutes, tf("15m"), zone, (clock(start), clock(end)), first, first);
        assert_eq!(found.len(), 1, "{zone} {data}");
        let [begin, ends] = [first, at(last) + 14 * 60].map(|t| (1000 + (t - at(data)) / 60) as i64 * 2);
        let box_ = found[0];
        assert_eq!((box_.start, box_.first, box_.last), (first, first, at(last)), "{zone} {data}");
        assert_eq!((box_.low, box_.high), (begin, ends), "{zone} {data}");
    }
}

#[test]
fn hours_only_count_their_own_minutes_and_can_pass_midnight() {
    let minutes = two_days("2024-06-12T00:00:00Z");
    let price = |time: &str| (1000 + (at(time) - minutes[0].time) / 60) as i64 * 2;
    // On hourly candles these hours begin and end in the middle of one.
    let morning = at("2024-06-12T12:00:00Z");
    let found = hours(&minutes, tf("1h"), New_York, (clock("08:30"), clock("09:45")), morning, morning);
    assert_eq!((found[0].first, found[0].last), (morning, morning + 3600));
    assert_eq!((found[0].low, found[0].high), (price("2024-06-12T12:30:00Z"), price("2024-06-12T13:44:00Z")));
    let night = at("2024-06-12T22:00:00Z");
    let found = hours(&minutes, tf("1h"), London, (clock("23:00"), clock("01:00")), night, night);
    assert_eq!((found[0].first, found[0].last), (night, night + 3600));
    // With only a part of the prices there is only a part of the box.
    let seen = &minutes[..(at("2024-06-12T22:10:00Z") - minutes[0].time) as usize / 60];
    let found = hours(seen, tf("1h"), London, (clock("23:00"), clock("01:00")), night, night);
    assert_eq!((found[0].last, found[0].high), (night, price("2024-06-12T22:09:00Z")));
    assert!(hours(&minutes[..60], tf("1h"), London, (clock("23:00"), clock("01:00")), night, night).is_empty());
}

#[test]
fn moments_follow_each_citys_clock() {
    let all = |minutes: &[Minute], name: &str, zone, time: &str| {
        moments(minutes, tf(name), zone, clock(time), minutes[0].time, minutes[minutes.len() - 1].time)
    };
    let june = two_days("2024-06-12T00:00:00Z");
    let december = two_days("2024-12-11T00:00:00Z");
    assert_eq!(all(&june, "15m", London, "08:00"), ["2024-06-12T07:00:00Z", "2024-06-13T07:00:00Z"].map(at));
    assert_eq!(all(&december, "15m", London, "08:00"), ["2024-12-11T08:00:00Z", "2024-12-12T08:00:00Z"].map(at));
    assert_eq!(all(&june, "15m", New_York, "07:00"), ["2024-06-12T11:00:00Z", "2024-06-13T11:00:00Z"].map(at));
    assert_eq!(all(&december, "15m", New_York, "07:00"), ["2024-12-11T12:00:00Z", "2024-12-12T12:00:00Z"].map(at));
    // In the middle of a longer candle it's that candle, but not before there is a price from then on.
    assert_eq!(all(&june[..450], "4h", London, "08:00"), [at("2024-06-12T05:00:00Z")]);
    assert_eq!(all(&june[..420], "4h", London, "08:00"), [0; 0]);
}

/// The values of one candle as the server writes them: RSI as it is, and points of EUR/USD as prices.
fn written(list: &[Study], values: &[Vec<Vec<Option<f64>>>], i: usize) -> Vec<Vec<Option<i64>>> {
    let whole =
        |study: &Study, v: f64| (v / if matches!(study, Study::Rsi(_)) { 1.0 } else { 2e5 } * 1e8).round() as i64;
    list.iter().zip(values).map(|(s, rows)| rows[i].iter().map(|v| v.map(|v| whole(s, v))).collect()).collect()
}

/// Prices that often stand still for hours, in histories that begin anywhere and end anywhere, also inside a candle.
#[test]
fn closed_candles_never_change_when_prices_stand_still() {
    fastrand::seed(15);
    let start = at("2024-02-05T22:00:00Z");
    let (mut price, mut still) = (107_000, 0);
    let minutes: Vec<_> = (0..20_000)
        .map(|i| {
            if still == 0 && fastrand::u32(..400) == 0 {
                still = fastrand::u32(100..1500);
            }
            let move_by = if still > 0 { 0 } else { fastrand::i32(-9..10) };
            still = still.saturating_sub(1);
            let open = price;
            price += move_by;
            let prices = [open, open.max(price), open.min(price), price];
            Minute { time: start + i * 60, bid: prices, ask: prices, volume: i % 3 }
        })
        .collect();
    let list = [
        Study::Ema(9),
        Study::Sma(5),
        Study::Rsi(14),
        Study::Macd { fast: 12, slow: 26, signal: 9 },
        Study::Atr(14),
        Study::Bollinger { length: 20, width: 2.0 },
        Study::Vwap,
        Study::Previous,
    ];
    let mut flat = 0;
    for round in 0..60 {
        let tf = tf(["1m", "3m", "15m", "1h"][round % 4]);
        let minutes = &minutes[fastrand::usize(..5000)..];
        let notes = Checkpoints::default();
        // Longer and shorter ones in turn, as when a replay goes forward and back.
        for _ in 0..5 {
            let seen = &minutes[..fastrand::usize(3000..minutes.len())];
            let last = tf.candle_at(seen[seen.len() - 1].time).0;
            let page = tv_core::candles(seen, tf, Some(last), None, 40).candles;
            let (from, until) = (page[0].time, page[page.len() - 1].time);
            let (times, whole) = studies(minutes, tf, &list, from, until);
            for drawn in [Drawn::Real, Drawn::Heikin] {
                let (then, found) = notes.studies(seen, tf, drawn, &list, from, until);
                assert_eq!(then, times);
                let all = Checkpoints::default().studies(minutes, tf, drawn, &list, from, until).1;
                for (i, candle) in page.iter().enumerate() {
                    assert_eq!(
                        written(&list, &found, i),
                        written(&list, &all, i),
                        "round {round}, candle {i}, {drawn:?}"
                    );
                    assert!(found.iter().flatten().flatten().flatten().all(|v| v.is_finite()));
                    if matches!(drawn, Drawn::Real) {
                        assert_eq!(written(&list, &found, i), written(&list, &whole, i));
                        flat += (candle.high == candle.low) as usize;
                    }
                }
            }
        }
    }
    assert!(flat > 1000, "{flat} candles without a move");
}

#[test]
fn closed_candles_never_change_on_real_prices() {
    let symbol = Symbol::find("EUR_USD").unwrap();
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/history").join(symbol.file_name());
    let minutes = read(File::open(path).unwrap(), symbol.decimals).unwrap();
    let list = [
        Study::Ema(50),
        Study::Sma(200),
        Study::Rsi(14),
        Study::Macd { fast: 12, slow: 26, signal: 9 },
        Study::Atr(14),
        Study::Bollinger { length: 20, width: 2.0 },
        Study::Vwap,
        Study::Previous,
    ];
    // As the server writes them.
    let written = |values: &[Vec<Vec<Option<f64>>>], i: usize| written(&list, values, i);
    // As the server does it. What was noted for the short histories never gets to see the longer one.
    let notes = Checkpoints::default();
    for name in ["1m", "15m", "4h", "D"] {
        let tf = tf(name);
        let end = minutes.partition_point(|m| m.time < at("2024-06-14T15:07:00Z"));
        let until = minutes[end - 1].time;
        let page = tv_core::candles(&minutes, tf, Some(until), None, 60).candles;
        let (times, later) = studies(&minutes, tf, &list, page[0].time, minutes[end + 5000].time);
        assert_eq!(times[0], page[0].time);
        // Each candle as it was in the moment it closed, asked for alone.
        for (i, candle) in page.iter().enumerate().take(page.len() - 1) {
            let seen = &minutes[..minutes.partition_point(|m| m.time < page[i + 1].time)];
            let (_, then) = notes.studies(seen, tf, Drawn::Real, &list, candle.time, candle.time);
            assert_eq!(written(&then, 0), written(&later, i), "{name} candle {i}");
        }
    }
}

#[test]
fn heikin_ashi_by_hand() {
    let time = at("2024-02-14T13:30:00Z");
    let candle = |i: u32, prices: [i32; 4]| Minute { time: time + i * 60, bid: prices, ask: prices, volume: 1 };
    // Open, high, low and close. The first one becomes 104, 110, 90, 102, and the second 103, 112, 100, 108.
    let minutes = [candle(0, [100, 110, 90, 108]), candle(1, [108, 112, 100, 112])];
    let list = [Study::Sma(1), Study::Vwap, Study::Atr(1), Study::Rsi(1)];
    for first in 0..2 {
        let notes = Checkpoints::default();
        let (_, values) = notes.studies(&minutes, tf("1m"), Drawn::Heikin, &list, minutes[first].time, minutes[1].time);
        let last: Vec<_> = values.iter().map(|rows| rows.last().unwrap()[0].unwrap()).collect();
        let (one, two) = ((110.0 + 90.0 + 102.0) / 3.0, (112.0 + 100.0 + 108.0) / 3.0);
        for (value, wanted) in last.iter().zip([216.0, one + two, 24.0, 100.0]) {
            assert!((value - wanted).abs() < 1e-9, "from {first}: {value} not {wanted}");
        }
        if first == 0 {
            assert_eq!(values[0][0], [Some(204.0)], "102");
        }
    }
}

/// Against the plain rules, on candles of every kind, from anywhere and with what was noted before.
#[test]
fn heikin_ashi_is_the_same_wherever_the_question_begins() {
    fastrand::seed(19);
    let start = at("2024-02-05T22:00:00Z");
    let mut price = 107_000;
    let minutes: Vec<_> = (0..15_000)
        .map(|i| {
            let open = price;
            price += fastrand::i32(-9..10);
            let prices = [open, open.max(price) + fastrand::i32(0..6), open.min(price) - fastrand::i32(0..6), price];
            Minute { time: start + i * 60, bid: prices, ask: prices, volume: 1 + i % 7 }
        })
        .collect();
    let list = [
        Study::Sma(3),
        Study::Bollinger { length: 3, width: 2.0 },
        Study::Ema(3),
        Study::Atr(3),
        Study::Vwap,
        Study::Previous,
    ];
    let notes = Checkpoints::default();
    for name in ["1m", "7m", "4h", "D"] {
        let of = tv_core::candles(&minutes, tf(name), None, None, usize::MAX).candles;
        let mut drawn: Vec<[f64; 4]> = vec![];
        for c in &of {
            let [open, high, low, close] = [c.open, c.high, c.low, c.close].map(|p| p as f64);
            let first = drawn.last().map_or((open + close) / 2.0, |b| (b[0] + b[3]) / 2.0);
            let last = (open + high + low + close) / 4.0;
            drawn.push([first, high.max(first).max(last), low.min(first).min(last), last]);
        }
        let close = |i: usize| drawn[i][3];
        for _ in 0..25 {
            let i = fastrand::usize(3..of.len());
            let (_, values) = notes.studies(&minutes, tf(name), Drawn::Heikin, &list, of[i].time, of[i].time);
            let near = |found: Option<f64>, wanted: f64| {
                assert!(found.is_some_and(|f| (f - wanted).abs() < 1e-3), "{name} {i}: {found:?} not {wanted}")
            };
            let middle = (close(i) + close(i - 1) + close(i - 2)) / 3.0;
            near(values[0][0][0], middle);
            let away = ((0..3).map(|n| (close(i - n) - middle).powi(2)).sum::<f64>() / 3.0).sqrt();
            near(values[1][0][1], middle + 2.0 * away);
            let mut average = (close(0) + close(1) + close(2)) / 3.0;
            (3..=i).for_each(|n| average += (close(n) - average) / 2.0);
            near(values[2][0][0], average);
            let range = |n: usize| {
                let before = if n == 0 { close(0) } else { close(n - 1) };
                drawn[n][1].max(before) - drawn[n][2].min(before)
            };
            let mut average = (range(0) + range(1) + range(2)) / 3.0;
            (3..=i).for_each(|n| average += (range(n) - average) / 3.0);
            near(values[3][0][0], average);
            if name == "D" {
                assert_eq!(values[4][0], [None]);
                continue;
            }
            let day = |time| Timeframe::Day.candle_at(time);
            let today: Vec<_> = (0..=i).filter(|n| day(of[*n].time) == day(of[i].time)).collect();
            let sum = |of: &dyn Fn(usize) -> f64| today.iter().map(|n| of(*n)).sum::<f64>();
            let volume = |n: usize| of[n].volume as f64;
            let typical = |n: usize| (drawn[n][1] + drawn[n][2] + drawn[n][3]) / 3.0 * volume(n);
            near(values[4][0][0], sum(&typical) / sum(&volume));
            let earlier: Vec<_> = (0..i).filter(|n| of[*n].time < day(of[i].time).0).collect();
            let Some(last) = earlier.last().map(|n| day(of[*n].time)) else {
                assert_eq!(values[5][0][0], None);
                continue;
            };
            let yesterday = || earlier.iter().filter(|n| day(of[**n].time) == last);
            near(values[5][0][0], yesterday().map(|n| drawn[*n][1]).fold(f64::MIN, f64::max));
            near(values[5][0][1], yesterday().map(|n| drawn[*n][2]).fold(f64::MAX, f64::min));
        }
    }
}
