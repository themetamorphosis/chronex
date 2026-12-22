//! Where candles start and end. The trading day starts at 17:00 New York.

use chrono::{DateTime, Datelike, Days, NaiveDate, TimeZone, Timelike, Weekday};
use chrono_tz::{America::New_York, Tz};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Timeframe {
    Minutes(u32),
    Day,
    Week,
    Months(u32),
}

impl std::str::FromStr for Timeframe {
    type Err = String;

    /// `1m` to `1440m`, `1h` to `4h`, `D`, `W`, `1M`, `3M`, `6M`, `12M`. `1D` and `1W` work too.
    fn from_str(text: &str) -> Result<Self, String> {
        let unknown = || {
            format!("Unknown timeframe \"{text}\". Use 1m to 1440m, 1h to 4h, D, W, 1M, 3M, 6M or 12M.")
        };
        match text {
            "D" | "1D" => return Ok(Self::Day),
            "W" | "1W" => return Ok(Self::Week),
            _ => {}
        }
        let unit = text.chars().last().ok_or_else(unknown)?;
        let digits = &text[..text.len() - unit.len_utf8()];
        if !digits.bytes().all(|b| b.is_ascii_digit()) {
            return Err(unknown());
        }
        match (unit, digits.parse().map_err(|_| unknown())?) {
            ('m', n @ 1..=1440) => Ok(Self::Minutes(n)),
            ('h', n @ 1..=4) => Ok(Self::Minutes(n * 60)),
            ('M', n @ (1 | 3 | 6 | 12)) => Ok(Self::Months(n)),
            _ => Err(unknown()),
        }
    }
}

impl Timeframe {
    /// Start and end (not included) of the candle that contains `time`.
    pub fn candle_at(self, time: u32) -> (u32, u32) {
        let day = trading_day(time);
        match self {
            Self::Minutes(n) => {
                let (day_start, day_end) = (start_of(day), start_of(day + Days::new(1)));
                let start = time - (time - day_start) % (n * 60);
                (start, (start + n * 60).min(day_end))
            }
            Self::Day => (start_of(day), start_of(day + Days::new(1))),
            Self::Week => {
                let monday = day - Days::new(day.weekday().num_days_from_monday() as u64);
                (start_of(monday), start_of(monday + Days::new(7)))
            }
            Self::Months(n) => {
                let first = NaiveDate::from_ymd_opt(day.year(), day.month0() / n * n + 1, 1).unwrap();
                (start_of(first), start_of(first + chrono::Months::new(n)))
            }
        }
    }
}

fn new_york(time: u32) -> DateTime<Tz> {
    New_York.timestamp_opt(time as i64, 0).unwrap()
}

/// The date a trading day is named after: the day on which it ends.
fn trading_day(time: u32) -> NaiveDate {
    let local = new_york(time);
    let date = local.date_naive();
    if local.hour() >= 17 { date + Days::new(1) } else { date }
}

/// 17:00 New York on the evening before `day`. Clocks never change at that hour.
fn start_of(day: NaiveDate) -> u32 {
    let evening = (day - Days::new(1)).and_hms_opt(17, 0, 0).unwrap();
    New_York.from_local_datetime(&evening).unwrap().timestamp().max(0) as u32
}

/// Closed from Friday 17:00 to Sunday 17:00 New York. Gold also closes from 17:00 to 18:00.
pub fn market_open(symbol: &str, time: u32) -> bool {
    let weekend = matches!(trading_day(time).weekday(), Weekday::Sat | Weekday::Sun);
    let break_hour = symbol == "XAU_USD" && new_york(time).hour() == 17;
    !weekend && !break_hour
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> u32 {
        DateTime::parse_from_rfc3339(text).unwrap().timestamp() as u32
    }

    fn check(tf: &str, time: &str, start: &str, end: &str) {
        let expected = (at(start), at(end));
        assert_eq!(tf.parse::<Timeframe>().unwrap().candle_at(at(time)), expected, "{tf} at {time}");
    }

    #[test]
    fn names() {
        for good in ["1m", "7m", "1440m", "1h", "4h", "D", "1D", "W", "1W", "1M", "3M", "6M", "12M"] {
            assert!(good.parse::<Timeframe>().is_ok(), "{good}");
        }
        for bad in ["", "m", "0m", "1441m", "5h", "2M", "1s", "5", "+5m", "-5m", "é", "99999999999m"] {
            assert!(bad.parse::<Timeframe>().is_err(), "{bad}");
        }
    }

    #[test]
    fn four_hours_follow_new_york_in_winter_and_summer() {
        check("4h", "2024-03-08T16:00:00Z", "2024-03-08T14:00:00Z", "2024-03-08T18:00:00Z");
        check("4h", "2024-03-11T13:00:00Z", "2024-03-11T13:00:00Z", "2024-03-11T17:00:00Z");
    }

    #[test]
    fn the_last_candle_of_a_day_is_cut_at_17() {
        // 1440 / 7 leaves 5 minutes over.
        check("7m", "2024-02-14T21:59:00Z", "2024-02-14T21:55:00Z", "2024-02-14T22:00:00Z");
    }

    #[test]
    fn sunday_evening_belongs_to_monday_and_its_week() {
        check("D", "2024-03-10T22:30:00Z", "2024-03-10T21:00:00Z", "2024-03-11T21:00:00Z");
        check("W", "2024-03-10T22:30:00Z", "2024-03-10T21:00:00Z", "2024-03-17T21:00:00Z");
    }

    #[test]
    fn months_use_the_names_of_the_days() {
        // Thursday 29 February 17:00 is already Friday 1 March.
        check("1M", "2024-02-29T21:59:00Z", "2024-01-31T22:00:00Z", "2024-02-29T22:00:00Z");
        check("1M", "2024-02-29T22:00:00Z", "2024-02-29T22:00:00Z", "2024-03-31T21:00:00Z");
        check("3M", "2024-05-15T12:00:00Z", "2024-03-31T21:00:00Z", "2024-06-30T21:00:00Z");
        check("6M", "2024-08-15T12:00:00Z", "2024-06-30T21:00:00Z", "2024-12-31T22:00:00Z");
        check("12M", "2024-12-31T22:00:00Z", "2024-12-31T22:00:00Z", "2025-12-31T22:00:00Z");
    }

    #[test]
    fn closing_times() {
        assert!(market_open("EUR_USD", at("2024-02-16T21:59:00Z")));
        assert!(!market_open("EUR_USD", at("2024-02-16T22:00:00Z")));
        assert!(!market_open("EUR_USD", at("2024-02-18T21:59:00Z")));
        assert!(market_open("EUR_USD", at("2024-02-18T22:00:00Z")));
        assert!(!market_open("XAU_USD", at("2024-02-14T22:30:00Z")));
        assert!(market_open("EUR_USD", at("2024-02-14T22:30:00Z")));
    }
}
