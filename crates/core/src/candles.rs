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

    // Where each candle's minutes are, and when it starts.
    let mut spans = Vec::new();
    let (mut first, mut last) = (from, to);
    if after.is_some() {
        last = from;
        while last < to && spans.len() < limit {
            let (start, end) = tf.candle_at(minutes[last].time);
            let count = leading(to - last, |i| minutes[last + i].time < end);
            spans.push((start, last, last + count));
            last += count;
        }
    } else {
        first = to;
        while first > from && spans.len() < limit {
            let (start, _) = tf.candle_at(minutes[first - 1].time);
            let count = leading(first - from, |i| minutes[first - 1 - i].time >= start);
            spans.push((start, first - count, first));
            first -= count;
        }
        spans.reverse();
    }
    Page { candles: build_all(minutes, &spans), more_before: first > 0, more_after: last < minutes.len() }
}

/// From this many minutes on, candles are built on several cores: years of them take too long on one.
const MANY: usize = 1_000_000;
const AT_ONCE: usize = 4;

/// One candle for every span: its time, first minute and the one after its last.
fn build_all(minutes: &[Minute], spans: &[(u32, usize, usize)]) -> Vec<Candle> {
    let one = |&(time, from, to): &(u32, usize, usize)| build(time, &minutes[from..to]);
    if spans.iter().map(|&(_, from, to)| to - from).sum::<usize>() < MANY {
        return spans.iter().map(one).collect();
    }
    std::thread::scope(|scope| {
        let parts: Vec<_> = spans
            .chunks(spans.len().div_ceil(AT_ONCE))
            .map(|part| scope.spawn(move || part.iter().map(one).collect::<Vec<_>>()))
            .collect();
        parts.into_iter().flat_map(|part| part.join().expect("building candles doesn't fail")).collect()
    })
}

/// How many of `0..len` are `inside`, where all that are come first. It looks ever further ahead and then searches,
/// because counting them one by one reads the minutes twice, which is too slow for long candles.
fn leading(len: usize, inside: impl Fn(usize) -> bool) -> usize {
    let mut step = 1;
    while step <= len && inside(step - 1) {
        step *= 2;
    }
    // All before `low` are inside, and none from `high` on.
    let (mut low, mut high) = (step / 2, len.min(step - 1));
    while low < high {
        let middle = low + (high - low) / 2;
        if inside(middle) { low = middle + 1 } else { high = middle }
    }
    low
}

/// Goes over candles, oldest first, and tells for each how many minutes there are up to its end.
pub struct Walk<'a> {
    minutes: &'a [Minute],
    tf: Timeframe,
    at: usize,
    /// Asking for the trading day of every candle would be slow, so that is asked once a day.
    day: (u32, u32),
}

impl<'a> Walk<'a> {
    /// Begins at this minute, which must be the first of its candle.
    pub fn new(minutes: &'a [Minute], tf: Timeframe, at: usize) -> Walk<'a> {
        Walk { minutes, tf, at, day: (0, 0) }
    }
}

impl Iterator for Walk<'_> {
    type Item = (Candle, usize);

    fn next(&mut self) -> Option<(Candle, usize)> {
        let rest = &self.minutes[self.at..];
        let time = rest.first()?.time;
        let (start, end) = match self.tf {
            Timeframe::Minutes(n) => {
                if !(self.day.0..self.day.1).contains(&time) {
                    self.day = Timeframe::Day.candle_at(time);
                }
                let start = time - (time - self.day.0) % (n * 60);
                (start, (start + n * 60).min(self.day.1))
            }
            longer => longer.candle_at(time),
        };
        let count = rest.iter().take_while(|m| m.time < end).count();
        self.at += count;
        Some((build(start, &rest[..count]), self.at))
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn many_minutes_give_the_same_candles() {
        let minutes: Vec<_> = (0..MANY as u32 + 5000)
            .map(|i| Minute { time: i * 60, bid: [i as i32 % 977; 4], ask: [i as i32 % 331; 4], volume: 1 })
            .collect();
        let spans: Vec<_> = (0..minutes.len())
            .step_by(70_001)
            .map(|at| (minutes[at].time, at, (at + 70_001).min(minutes.len())))
            .collect();
        let one_by_one: Vec<_> = spans.iter().map(|&(time, from, to)| build(time, &minutes[from..to])).collect();
        assert_eq!(build_all(&minutes, &spans), one_by_one);
    }

    #[test]
    fn leading_finds_every_length() {
        for len in 0..70 {
            for inside in 0..=len {
                assert_eq!(leading(len, |i| i < len && i < inside), inside, "{inside} of {len}");
            }
        }
    }
}
