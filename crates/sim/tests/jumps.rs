//! Step 8: jumps to a session and to a price.

use std::{fs::File, path::Path, sync::LazyLock};

use chrono::{DateTime, NaiveTime};
use tv_core::{Minute, Symbol, read};
use tv_sim::{Session, next_session, reach_price};

fn load(id: &str) -> Vec<Minute> {
    let symbol = Symbol::find(id).unwrap();
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/history").join(symbol.file_name());
    read(File::open(path).unwrap(), symbol.decimals).unwrap()
}

static EUR: LazyLock<Vec<Minute>> = LazyLock::new(|| load("EUR_USD"));
static XAU: LazyLock<Vec<Minute>> = LazyLock::new(|| load("XAU_USD"));

fn at(text: &str) -> u32 {
    DateTime::parse_from_rfc3339(&text.replace('Z', ":00Z")).unwrap().timestamp() as u32
}

fn jump(minutes: &[Minute], from: &str, session: Session) -> u32 {
    next_session(minutes, at(from), session, session.usual_start()).unwrap()
}

#[test]
fn session_opens_in_winter_summer_and_between_the_clock_changes() {
    use Session::{Asia, London, NewYork};
    // New York changed on 10 March 2024 and London on 31 March. In 2025 it was 9 and 30 March.
    for (from, asia, london, new_york) in [
        ("2024-01-16T22:30Z", "2024-01-17T00:00Z", "2024-01-17T08:00Z", "2024-01-17T13:00Z"),
        ("2024-07-16T22:30Z", "2024-07-17T00:00Z", "2024-07-17T07:00Z", "2024-07-17T12:00Z"),
        ("2024-03-12T22:30Z", "2024-03-13T00:00Z", "2024-03-13T08:00Z", "2024-03-13T12:00Z"),
        ("2024-03-19T22:30Z", "2024-03-20T00:00Z", "2024-03-20T08:00Z", "2024-03-20T12:00Z"),
        ("2025-03-11T22:30Z", "2025-03-12T00:00Z", "2025-03-12T08:00Z", "2025-03-12T12:00Z"),
        ("2025-03-25T22:30Z", "2025-03-26T00:00Z", "2025-03-26T08:00Z", "2025-03-26T12:00Z"),
    ] {
        for minutes in [&*EUR, &*XAU] {
            assert_eq!(jump(minutes, from, Asia), at(asia), "Asia after {from}");
            assert_eq!(jump(minutes, from, London), at(london), "London after {from}");
            assert_eq!(jump(minutes, from, NewYork), at(new_york), "New York after {from}");
        }
    }
}

#[test]
fn closed_days_are_skipped_and_a_jump_always_goes_forward() {
    use Session::{Asia, London};
    // From Friday afternoon over the weekend. Tokyo's Monday 09:00 is Sunday evening in New York.
    assert_eq!(jump(&EUR, "2024-06-14T12:00Z", London), at("2024-06-17T07:00Z"));
    assert_eq!(jump(&EUR, "2024-06-14T12:00Z", Asia), at("2024-06-17T00:00Z"));
    // No prices on 25 December.
    assert_eq!(jump(&EUR, "2024-12-24T12:00Z", London), at("2024-12-26T08:00Z"));
    // Standing at an open, the next one is a day later.
    assert_eq!(jump(&EUR, "2024-06-12T07:00Z", London), at("2024-06-13T07:00Z"));
    assert_eq!(jump(&EUR, "2024-06-12T06:59Z", London), at("2024-06-12T07:00Z"));
    // A time of the user's own, also one in gold's daily break.
    let five = NaiveTime::from_hms_opt(17, 0, 0).unwrap();
    let found = next_session(&XAU, at("2024-06-12T12:00Z"), Session::NewYork, five);
    assert_eq!(found, Some(at("2024-06-12T21:00Z")));
    let end = EUR.last().unwrap().time + 60;
    assert_eq!(next_session(&EUR, end, London, London.usual_start()), None);
}

/// Ten minutes whose middle price is 100 points higher each time, one that falls far, and one that comes back.
fn made_up() -> Vec<Minute> {
    let minute = |i: u32, low: i32, high: i32, close: i32| Minute {
        time: 600 + i * 60,
        bid: [close, high, low, close],
        ask: [close, high, low, close],
        volume: 1,
    };
    let mut minutes: Vec<_> =
        (0..10).map(|i| minute(i, 1000 + 100 * i as i32, 1050 + 100 * i as i32, 1020 + 100 * i as i32)).collect();
    minutes.push(minute(10, 500, 600, 550));
    minutes.push(minute(11, 1000, 1100, 1050));
    minutes
}

#[test]
fn a_price_is_reached_in_its_minute_from_above_or_below() {
    let minutes = made_up();
    // Now after the first minute, whose close is 1020. Prices are asked in points of bid + ask.
    let now = 660;
    let reach = |middle: i64, until| reach_price(&minutes, now, 2 * middle, until);
    assert_eq!(reach(1250, 10_000), Some(600 + 3 * 60), "the third minute reaches 1250, its high");
    assert_eq!(reach(1175, 10_000), Some(600 + 3 * 60), "a gap from 1150 to 1200 counts");
    assert_eq!(reach(900, 10_000), Some(600 + 11 * 60), "falling");
    assert_eq!(reach(1020, 10_000), Some(600 + 12 * 60), "the close it stands at, when it comes back");
    assert_eq!(reach(5000, 10_000), None);
    // Only minutes that end by the limit count.
    assert_eq!(reach(1250, 779), None);
    assert_eq!(reach(1250, 780), Some(780));
    assert_eq!(reach_price(&minutes, 0, 2000, 10_000), None, "nothing to start from");
}
