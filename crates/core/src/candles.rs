//! Building candles from minutes. Only the minutes that are needed are touched.

use crate::{Minute, Timeframe};

/// Prices are bid + ask in points, so exactly twice the middle price. See `Symbol::middle`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Candle {
    pub time: u32,
    pub open: i64,
    pub high: i64,
    pub low: i64,
    pub close: i64,
    pub volume: u64,
    /// How many one-minute prices it was built from.
    pub minutes: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Page {
    /// Oldest first.
    pub candles: Vec<Candle>,
    pub more_before: bool,
    pub more_after: bool,
}

/// Candles that start before `before` and after `after` (neither included).
/// If there are more than `limit`, gives the ones closest to `after`, or without `after` the newest.
pub fn candles(minutes: &[Minute], tf: Timeframe, before: Option<u32>, after: Option<u32>, limit: usize) -> Page {
    let index_of = |time: u32| minutes.partition_point(|m| m.time < time);
    // Both borders always fall between two candles, never inside one.
    let from = after.map_or(0, |t| index_of(tf.candle_at(t).1));
    let to = before.map_or(minutes.len(), |t| {
        let (start, end) = tf.candle_at(t);
        index_of(if start < t { end } else { start })
    });
    let to = to.max(from);

    let mut list = Vec::new();
    let (mut first, mut last) = (from, to);
    if after.is_some() {
        last = from;
        while last < to && list.len() < limit {
            let (start, end) = tf.candle_at(minutes[last].time);
            let count = minutes[last..to].iter().take_while(|m| m.time < end).count();
            list.push(build(start, &minutes[last..last + count]));
            last += count;
        }
    } else {
        first = to;
        while first > from && list.len() < limit {
            let (start, _) = tf.candle_at(minutes[first - 1].time);
            let count = minutes[from..first].iter().rev().take_while(|m| m.time >= start).count();
            list.push(build(start, &minutes[first - count..first]));
            first -= count;
        }
        list.reverse();
    }
    Page { candles: list, more_before: first > 0, more_after: last < minutes.len() }
}

fn build(time: u32, minutes: &[Minute]) -> Candle {
    let price = |m: &Minute, i: usize| m.bid[i] as i64 + m.ask[i] as i64;
    let (first, last) = (&minutes[0], &minutes[minutes.len() - 1]);
    let mut candle = Candle {
        time,
        open: price(first, 0),
        high: i64::MIN,
        low: i64::MAX,
        close: price(last, 3),
        volume: 0,
        minutes: minutes.len() as u32,
    };
    for m in minutes {
        candle.high = candle.high.max(price(m, 1));
        candle.low = candle.low.min(price(m, 2));
        candle.volume += m.volume as u64;
    }
    candle
}
