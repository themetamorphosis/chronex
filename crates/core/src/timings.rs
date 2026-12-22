//! Hours of the day on a city's own clock: what the price did in them, and which candle they begin in.

use chrono::{Days, NaiveDate, NaiveDateTime, NaiveTime, TimeZone};
use chrono_tz::Tz;

use crate::{Minute, Timeframe};

/// One day's hours as a box around the prices.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Hours {
    /// The real beginning, also when the first price came later.
    pub start: u32,
    /// The starts of the first and last candle that have prices of these hours.
    pub first: u32,
    pub last: u32,
    /// Bid + ask in points, as in candles, and only of the minutes inside these hours.
    pub high: i64,
    pub low: i64,
}

/// The hours from `start` to `end` of every day that touch the candles from `from` to `until`. If `end` isn't later
/// than `start`, it is on the next day. Days without any price in these hours are left out.
pub fn hours(
    minutes: &[Minute],
    tf: Timeframe,
    zone: Tz,
    (start, end): (NaiveTime, NaiveTime),
    from: u32,
    until: u32,
) -> Vec<Hours> {
    let index_of = |time: u32| minutes.partition_point(|m| m.time < time);
    let (from, until) = (tf.candle_at(from).0, tf.candle_at(until).1);
    let found = dates(zone, from, until).filter_map(|date| {
        let begin = moment(zone, date.and_time(start))?;
        let next = if end > start { date } else { date + Days::new(1) };
        let inside = &minutes[index_of(begin)..index_of(moment(zone, next.and_time(end))?).max(index_of(begin))];
        let (first, last) = (tf.candle_at(inside.first()?.time).0, tf.candle_at(inside.last()?.time).0);
        let price = |m: &Minute, i: usize| m.bid[i] as i64 + m.ask[i] as i64;
        let high = inside.iter().map(|m| price(m, 1)).max()?;
        let low = inside.iter().map(|m| price(m, 2)).min()?;
        (last >= from && first < until).then_some(Hours { start: begin, first, last, high, low })
    });
    found.collect()
}

/// The starts of the candles from `from` to `until` in which it becomes `at` in that city. Only when there is a price
/// at or after that moment in the same candle.
pub fn moments(minutes: &[Minute], tf: Timeframe, zone: Tz, at: NaiveTime, from: u32, until: u32) -> Vec<u32> {
    let (from, until) = (tf.candle_at(from).0, tf.candle_at(until).1);
    let found = dates(zone, from, until).filter_map(|date| {
        let time = moment(zone, date.and_time(at))?;
        let (start, end) = tf.candle_at(time);
        let next = minutes.get(minutes.partition_point(|m| m.time < time))?;
        (next.time < end && start >= from && start < until).then_some(start)
    });
    found.collect()
}

/// Every date in that city around these times, with a day to spare on both sides.
fn dates(zone: Tz, from: u32, until: u32) -> impl Iterator<Item = NaiveDate> {
    let date = |time: u32| zone.timestamp_opt(time as i64, 0).unwrap().date_naive();
    let last = date(until) + Days::new(1);
    (date(from) - Days::new(1)).iter_days().take_while(move |date| *date <= last)
}

/// None when the clock skips that hour, or before 1970. When an hour comes twice it's the first one.
fn moment(zone: Tz, local: NaiveDateTime) -> Option<u32> {
    zone.from_local_datetime(&local).earliest()?.timestamp().try_into().ok()
}
