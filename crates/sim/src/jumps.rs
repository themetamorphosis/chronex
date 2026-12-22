//! Jumping ahead: to where a session starts, or to where a price is reached. SPEC.md 4.5.

use chrono::{DateTime, Days, NaiveTime, TimeZone};
use chrono_tz::{America::New_York, Asia::Tokyo, Europe::London, Tz};
use tv_core::Minute;

use crate::clock::{move_to, visible};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Session {
    Asia,
    London,
    NewYork,
}

impl std::str::FromStr for Session {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, String> {
        match text {
            "asia" => Ok(Self::Asia),
            "london" => Ok(Self::London),
            "new_york" => Ok(Self::NewYork),
            _ => Err(format!("Unknown session \"{text}\". Use asia, london or new_york.")),
        }
    }
}

impl Session {
    pub fn name(self) -> &'static str {
        match self {
            Self::Asia => "Asia",
            Self::London => "London",
            Self::NewYork => "New York",
        }
    }

    fn city(self) -> Tz {
        match self {
            Self::Asia => Tokyo,
            Self::London => London,
            Self::NewYork => New_York,
        }
    }

    /// When it starts on the city's own clock, unless the user chose another time.
    pub fn usual_start(self) -> NaiveTime {
        let hour = match self {
            Self::Asia => 9,
            Self::London | Self::NewYork => 8,
        };
        NaiveTime::from_hms_opt(hour, 0, 0).unwrap()
    }
}

/// A session start counts if prices begin this soon after it. Long enough for gold's break of one hour,
/// too short to reach over a weekend or holiday.
const SOON: u32 = 2 * 3600;

/// The clock at the next start of the session: `at` on the city's clock, on a day the market is open then.
/// None if the prices end before that.
pub fn next_session(minutes: &[Minute], now: u32, session: Session, at: NaiveTime) -> Option<u32> {
    let city = session.city();
    let last = minutes.last()?.time;
    let today = DateTime::from_timestamp(now as i64, 0)?.with_timezone(&city).date_naive();
    let mut day = today - Days::new(1);
    loop {
        // A time the city's clock skips in spring has no start that day.
        let start = city.from_local_datetime(&day.and_time(at)).earliest().map(|t| t.timestamp() as u32);
        day = day + Days::new(1);
        let Some(start) = start else { continue };
        if start <= now {
            continue;
        }
        if start > last {
            return None;
        }
        let open = minutes.get(minutes.partition_point(|m| m.time < start));
        let new = move_to(minutes, start).filter(|&new| new > now);
        if open.is_some_and(|m| m.time < start + SOON) && new.is_some() {
            return new;
        }
    }
}

/// The session that started last, at `time` or before it. `starts` are on the clocks of their cities.
pub fn session_at(time: u32, starts: &[(Session, NaiveTime)]) -> Option<Session> {
    let last_start = |session: Session, at: NaiveTime| {
        let city = session.city();
        let today = DateTime::from_timestamp(time as i64, 0)?.with_timezone(&city).date_naive();
        let start = |days| city.from_local_datetime(&(today - Days::new(days)).and_time(at)).earliest();
        (0..3).filter_map(start).map(|t| t.timestamp()).find(|&start| start <= time as i64)
    };
    starts.iter().filter_map(|&(s, at)| Some((last_start(s, at)?, s))).max_by_key(|(start, _)| *start).map(|(_, s)| s)
}

/// The clock at the end of the first minute after `now` that reaches `price`, looking no later than `until`.
/// The price is in points of bid + ask, like candle prices, so it means the middle price the chart shows.
/// A gap over the price counts. None if it isn't reached: then the clock stays where it is.
pub fn reach_price(minutes: &[Minute], now: u32, price: i64, until: u32) -> Option<u32> {
    let seen = visible(minutes, now).len();
    let point = |m: &Minute, i: usize| m.bid[i] as i64 + m.ask[i] as i64;
    let from = point(minutes[..seen].last()?, 3);
    let reached = |m: &Minute| {
        let (high, low) = (point(m, 1), point(m, 2));
        if price > from {
            high >= price
        } else if price < from {
            low <= price
        } else {
            low <= price && price <= high
        }
    };
    let found = visible(&minutes[seen..], until).iter().find(|m| reached(m))?;
    Some(found.time + 60)
}
