//! Indicators, worked out from candles. Nothing here knows about replays: whoever asks gives only the minutes that may
//! be seen, so no value can depend on a later one.

use std::{
    collections::VecDeque,
    sync::{Mutex, PoisonError},
};

use crate::{Candle, Minute, Timeframe, candles, candles::Walk};

/// Lengths are in candles.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Study {
    Ema(usize),
    Sma(usize),
    Rsi(usize),
    Macd {
        fast: usize,
        slow: usize,
        signal: usize,
    },
    Atr(usize),
    /// `width` is how many standard deviations the bands are from the middle.
    Bollinger {
        length: usize,
        width: f64,
    },
    /// Begins again with every trading day, at 17:00 New York.
    Vwap,
    /// High and low of the trading day and the week before.
    Previous,
}

/// One value for each line, in points like the candles, except RSI. None where there aren't enough candles before it.
pub type Values = Vec<Option<f64>>;

/// Averages that never quite forget have to begin at the first candle of all, or a value would depend on which part of
/// the history somebody asks for. That is too much to do again every time, so how they stood is written down on the way.
///
/// Belongs to one symbol. The minutes may end earlier or later every time, as they do in replays, but they must always
/// be the same ones.
#[derive(Default)]
pub struct Checkpoints(Mutex<Vec<Noted>>);

struct Noted {
    of: (Timeframe, Study),
    /// By `next`.
    points: Vec<Point>,
}

/// How an average stood after the minutes before number `next`, which is the first of a candle.
#[derive(Clone)]
struct Point {
    next: usize,
    state: Running,
}

/// So many minutes are at least between two of them.
const APART: usize = 10_000;
/// For so many averages, the last used ones.
const MOST_NOTED: usize = 50;

impl Study {
    fn lines(self) -> usize {
        match self {
            Self::Previous => 4,
            Self::Macd { .. } | Self::Bollinger { .. } => 3,
            _ => 1,
        }
    }
}

/// When each candle from the one with `from` to the one with `until` in it starts, and the values of each study there.
pub fn studies(
    minutes: &[Minute],
    tf: Timeframe,
    list: &[Study],
    from: u32,
    until: u32,
) -> (Vec<u32>, Vec<Vec<Values>>) {
    Checkpoints::default().studies(minutes, tf, list, from, until)
}

impl Checkpoints {
    /// The same as `studies`, but quick after the first time.
    pub fn studies(
        &self,
        minutes: &[Minute],
        tf: Timeframe,
        list: &[Study],
        from: u32,
        until: u32,
    ) -> (Vec<u32>, Vec<Vec<Values>>) {
        let (from, _) = tf.candle_at(from);
        let wanted = between(minutes, tf, from, until);
        let mut running = self.running(minutes, tf, list, from, wanted.len()).into_iter();
        let values = list.iter().map(|study| match *study {
            Study::Vwap => vwap(minutes, tf, &wanted),
            Study::Previous => previous(minutes, tf, &wanted),
            Study::Sma(n) | Study::Bollinger { length: n, .. } => {
                let mut part = candles(minutes, tf, Some(from), None, n).candles;
                let earlier = part.len();
                part.extend(&wanted);
                windows(*study, n, &part).split_off(earlier)
            }
            _ => running.next().unwrap_or_default(),
        });
        let values = values.collect();
        (wanted.iter().map(|c| c.time).collect(), values)
    }

    /// The values of the averages in the list, for `count` candles from `from` on.
    fn running(&self, minutes: &[Minute], tf: Timeframe, list: &[Study], from: u32, count: usize) -> Vec<Vec<Values>> {
        let first = minutes.partition_point(|m| m.time < from);
        let mut noted = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let mut all: Vec<_> = list
            .iter()
            .filter_map(|study| {
                let start = Point { next: 0, state: Running::new(*study)? };
                let of = (tf, *study);
                let at = noted.iter().position(|n| n.of == of);
                let entry = at.map_or(Noted { of, points: vec![] }, |i| noted.remove(i));
                let known = entry.points.partition_point(|p| p.next <= first);
                let now = known.checked_sub(1).map_or(start, |i| entry.points[i].clone());
                Some((entry, now, Vec::with_capacity(count)))
            })
            .collect();
        let begin = all.iter().map(|(_, now, _)| now.next).min().unwrap_or(minutes.len());
        let mut at = begin;
        for (candle, end) in Walk::new(minutes, tf, begin) {
            if at >= first && all.iter().all(|(.., rows)| rows.len() == count) {
                break;
            }
            for (entry, now, rows) in &mut all {
                if now.next != at {
                    continue;
                }
                let row = now.state.next(&candle);
                now.next = end;
                if at >= first {
                    rows.push(row);
                }
                // The last candle can still change. One with a minute after it is over.
                if end < minutes.len() && end >= entry.points.last().map_or(0, |p| p.next) + APART {
                    entry.points.push(now.clone());
                }
            }
            at = end;
        }
        let (entries, rows): (Vec<_>, _) = all.into_iter().map(|(entry, _, rows)| (entry, rows)).unzip();
        noted.extend(entries);
        let extra = noted.len().saturating_sub(MOST_NOTED);
        noted.drain(..extra);
        rows
    }
}

fn between(minutes: &[Minute], tf: Timeframe, from: u32, until: u32) -> Vec<Candle> {
    candles(minutes, tf, Some(until + 1), from.checked_sub(1), usize::MAX).candles
}

/// An average on its way from candle to candle.
#[derive(Clone)]
enum Running {
    Ema(Smooth),
    Macd { quick: Smooth, calm: Smooth, signal: Smooth },
    Atr { before: Option<i64>, range: Smooth },
    Rsi { before: Option<i64>, up: Smooth, down: Smooth },
}

impl Running {
    /// None for what doesn't need everything before it.
    fn new(study: Study) -> Option<Running> {
        let ema = |length: usize| Smooth::new(length, 2.0 / (length as f64 + 1.0));
        let wilder = |length: usize| Smooth::new(length, 1.0 / length as f64);
        Some(match study {
            Study::Ema(n) => Running::Ema(ema(n)),
            Study::Macd { fast, slow, signal } => {
                Running::Macd { quick: ema(fast), calm: ema(slow), signal: ema(signal) }
            }
            Study::Atr(n) => Running::Atr { before: None, range: wilder(n) },
            Study::Rsi(n) => Running::Rsi { before: None, up: wilder(n), down: wilder(n) },
            Study::Sma(_) | Study::Bollinger { .. } | Study::Vwap | Study::Previous => return None,
        })
    }

    fn next(&mut self, candle: &Candle) -> Values {
        let close = candle.close;
        match self {
            Running::Ema(average) => vec![average.next(close as f64)],
            Running::Macd { quick, calm, signal } => {
                let (quick, calm) = (quick.next(close as f64), calm.next(close as f64));
                let macd = quick.zip(calm).map(|(q, c)| q - c);
                let signal = macd.and_then(|m| signal.next(m));
                vec![macd.zip(signal).map(|(m, s)| m - s), macd, signal]
            }
            Running::Atr { before, range } => {
                // The first one has no close before it, so only its own range counts.
                let before = before.replace(close).unwrap_or(close);
                vec![range.next((candle.high.max(before) - candle.low.min(before)) as f64)]
            }
            Running::Rsi { before, up, down } => {
                let Some(before) = before.replace(close) else { return vec![None] };
                let change = close - before;
                let averages = up.next(change.max(0) as f64).zip(down.next((-change).max(0) as f64));
                let strength = |(up, down)| if down == 0.0 { 100.0 } else { 100.0 - 100.0 / (1.0 + up / down) };
                vec![averages.map(strength)]
            }
        }
    }
}

/// Begins with the plain average of the first `length` values. After that every new one counts for `weight`.
#[derive(Clone)]
struct Smooth {
    length: usize,
    weight: f64,
    sum: f64,
    count: usize,
    last: Option<f64>,
}

impl Smooth {
    fn new(length: usize, weight: f64) -> Smooth {
        Smooth { length, weight, sum: 0.0, count: 0, last: None }
    }

    fn next(&mut self, value: f64) -> Option<f64> {
        if let Some(old) = self.last {
            self.last = Some(old + self.weight * (value - old));
        } else {
            self.sum += value;
            self.count += 1;
            self.last = (self.count == self.length).then(|| self.sum / self.length as f64);
        }
        self.last
    }
}

/// What only looks at the last `length` closes: their sum and that of their squares are enough.
fn windows(study: Study, length: usize, candles: &[Candle]) -> Vec<Values> {
    let make = |sum: i128, squares: i128| {
        let middle = sum as f64 / length as f64;
        let Study::Bollinger { width, .. } = study else { return vec![Some(middle)] };
        // Whole numbers until here, so nothing is lost when the prices are nearly the same.
        let away = width * ((length as i128 * squares - sum * sum) as f64).sqrt() / length as f64;
        vec![Some(middle), Some(middle + away), Some(middle - away)]
    };
    let (mut sum, mut squares) = (0, 0);
    let mut inside = VecDeque::with_capacity(length + 1);
    let next = candles.iter().map(|c| {
        let close = c.close as i128;
        inside.push_back(close);
        sum += close;
        squares += close * close;
        if inside.len() > length {
            let old = inside.pop_front().unwrap_or(0);
            sum -= old;
            squares -= old * old;
        }
        if inside.len() == length { make(sum, squares) } else { vec![None; study.lines()] }
    });
    next.collect()
}

/// The average of high, low and close of the day's candles so far, weighted by volume. Nothing for daily and longer
/// candles.
fn vwap(minutes: &[Minute], tf: Timeframe, wanted: &[Candle]) -> Vec<Values> {
    let (Timeframe::Minutes(_), Some(first), Some(last)) = (tf, wanted.first(), wanted.last()) else {
        return vec![vec![None]; wanted.len()];
    };
    let (mut end, mut prices, mut volume) = (0, 0.0, 0.0);
    let day = between(minutes, tf, Timeframe::Day.candle_at(first.time).0, last.time);
    let values = day.iter().map(|c| {
        if c.time >= end {
            (end, prices, volume) = (Timeframe::Day.candle_at(c.time).1, 0.0, 0.0);
        }
        prices += (c.high + c.low + c.close) as f64 / 3.0 * c.volume as f64;
        volume += c.volume as f64;
        (c.time, vec![(volume > 0.0).then(|| prices / volume)])
    });
    values.filter(|(time, _)| *time >= first.time).map(|(_, values)| values).collect()
}

/// High and low of the trading day before, then of the week before. A day or week without prices doesn't count.
/// Only for candles that are shorter than those.
fn previous(minutes: &[Minute], tf: Timeframe, wanted: &[Candle]) -> Vec<Values> {
    let (Some(first), Some(last)) = (wanted.first(), wanted.last()) else { return Vec::new() };
    let mut rows = vec![Vec::with_capacity(4); wanted.len()];
    let shorter = [matches!(tf, Timeframe::Minutes(_)), matches!(tf, Timeframe::Minutes(_) | Timeframe::Day)];
    for (period, shorter) in [Timeframe::Day, Timeframe::Week].into_iter().zip(shorter) {
        if !shorter {
            rows.iter_mut().for_each(|row| row.extend([None, None]));
            continue;
        }
        let (start, _) = period.candle_at(first.time);
        let mut periods = candles(minutes, period, Some(start), None, 1).candles;
        periods.extend(between(minutes, period, start, last.time));
        for (row, candle) in rows.iter_mut().zip(wanted) {
            let own = periods.partition_point(|p| p.time <= candle.time);
            let before = own.checked_sub(2).map(|i| &periods[i]);
            row.extend([before.map(|p| p.high as f64), before.map(|p| p.low as f64)]);
        }
    }
    rows
}
