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

/// How the chart draws its candles. The indicators are about what is drawn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Drawn {
    Real,
    /// Averaged candles. Each one leans on the one before it, so they begin at the first candle of all.
    Heikin,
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

/// Without a study it's about the bars themselves.
type Of = (Timeframe, Drawn, Option<Study>);

struct Noted {
    of: Of,
    /// By `next`.
    points: Vec<Point>,
}

/// How an average stood after the minutes before number `next`, which is the first of a candle.
#[derive(Clone)]
struct Point {
    next: usize,
    drawer: Drawer,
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
    Checkpoints::default().studies(minutes, tf, Drawn::Real, list, from, until)
}

impl Checkpoints {
    /// The same as `studies`, but quick after the first time, and also for other candles than the real ones.
    pub fn studies(
        &self,
        minutes: &[Minute],
        tf: Timeframe,
        drawn: Drawn,
        list: &[Study],
        from: u32,
        until: u32,
    ) -> (Vec<u32>, Vec<Vec<Values>>) {
        let (from, _) = tf.candle_at(from);
        let wanted = between(minutes, tf, from, until);
        let averages: Vec<_> = list.iter().copied().map(Some).collect();
        let mut running = self.running(minutes, tf, drawn, &averages, from, wanted.len()).into_iter();
        let values = list.iter().map(|study| match *study {
            Study::Vwap => self.vwap(minutes, tf, drawn, &wanted),
            Study::Previous => self.previous(minutes, tf, drawn, &wanted),
            Study::Sma(n) | Study::Bollinger { length: n, .. } => {
                let mut part = candles(minutes, tf, Some(from), None, n).candles;
                let earlier = part.len();
                part.extend(&wanted);
                // A bar's close is about its own candle only.
                let closes: Vec<_> = part.iter().map(|c| Drawer::new(drawn).next(c).close).collect();
                windows(*study, n, &closes).split_off(earlier)
            }
            _ => running.next().unwrap_or_default(),
        });
        let values = values.collect();
        (wanted.iter().map(|c| c.time).collect(), values)
    }

    /// The values of the averages in the list, for `count` candles from `from` on.
    fn running(
        &self,
        minutes: &[Minute],
        tf: Timeframe,
        drawn: Drawn,
        list: &[Option<Study>],
        from: u32,
        count: usize,
    ) -> Vec<Vec<Values>> {
        let first = minutes.partition_point(|m| m.time < from);
        let mut noted = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let mut all: Vec<_> = list
            .iter()
            .filter_map(|study| {
                let state = study.map_or(Some(Running::Bars), Running::new)?;
                let start = Point { next: 0, drawer: Drawer::new(drawn), state };
                let of = (tf, drawn, *study);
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
                let row = now.state.next(now.drawer.next(&candle));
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

    /// The candles from the one with `from` to the one with `until` in it, and how they are drawn.
    fn bars(&self, minutes: &[Minute], tf: Timeframe, drawn: Drawn, from: u32, until: u32) -> Vec<(Candle, Bar)> {
        let list = between(minutes, tf, from, until);
        let bars: Vec<_> = match (drawn, list.first()) {
            (Drawn::Heikin, Some(first)) => {
                let rows = self.running(minutes, tf, drawn, &[None], first.time, list.len()).pop().unwrap_or_default();
                let bar = |row: &Values| match row[..] {
                    [Some(high), Some(low), Some(close)] => Bar { high, low, close },
                    _ => unreachable!("a bar has all of them"),
                };
                rows.iter().map(bar).collect()
            }
            _ => list.iter().map(|c| Drawer::new(Drawn::Real).next(c)).collect(),
        };
        list.into_iter().zip(bars).collect()
    }

    /// The average of high, low and close of the day's candles so far, weighted by volume. Nothing for daily and longer
    /// candles.
    fn vwap(&self, minutes: &[Minute], tf: Timeframe, drawn: Drawn, wanted: &[Candle]) -> Vec<Values> {
        let (Timeframe::Minutes(_), Some(first), Some(last)) = (tf, wanted.first(), wanted.last()) else {
            return vec![vec![None]; wanted.len()];
        };
        let (mut end, mut prices, mut volume) = (0, 0.0, 0.0);
        let day = self.bars(minutes, tf, drawn, Timeframe::Day.candle_at(first.time).0, last.time);
        let values = day.iter().map(|(c, bar)| {
            if c.time >= end {
                (end, prices, volume) = (Timeframe::Day.candle_at(c.time).1, 0.0, 0.0);
            }
            prices += (bar.high + bar.low + bar.close) / 3.0 * c.volume as f64;
            volume += c.volume as f64;
            (c.time, vec![(volume > 0.0).then_some(prices / volume)])
        });
        values.filter(|(time, _)| *time >= first.time).map(|(_, values)| values).collect()
    }

    /// High and low of the trading day before, then of the week before. A day or week without prices doesn't count.
    /// Only for candles that are shorter than those.
    fn previous(&self, minutes: &[Minute], tf: Timeframe, drawn: Drawn, wanted: &[Candle]) -> Vec<Values> {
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
            let ends: Vec<_> = match drawn {
                Drawn::Real => periods.iter().map(|p| (p.high as f64, p.low as f64)).collect(),
                // As far as the bars of that day or week reach.
                Drawn::Heikin => {
                    let bars = self.bars(minutes, tf, drawn, periods[0].time, last.time);
                    let index_of = |time: u32| bars.partition_point(|(c, _)| c.time < time);
                    let next = periods.iter().skip(1).map(|p| index_of(p.time)).chain([bars.len()]);
                    let parts = periods.iter().zip(next).map(|(p, end)| &bars[index_of(p.time)..end]);
                    let ends =
                        |(high, low): (f64, f64), (_, bar): &(Candle, Bar)| (high.max(bar.high), low.min(bar.low));
                    parts.map(|part| part.iter().fold((f64::MIN, f64::MAX), ends)).collect()
                }
            };
            for (row, candle) in rows.iter_mut().zip(wanted) {
                let own = periods.partition_point(|p| p.time <= candle.time);
                let before = own.checked_sub(2).map(|i| ends[i]);
                row.extend([before.map(|(high, _)| high), before.map(|(_, low)| low)]);
            }
        }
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
    Macd {
        quick: Smooth,
        calm: Smooth,
        signal: Smooth,
    },
    Atr {
        before: Option<f64>,
        range: Smooth,
    },
    Rsi {
        before: Option<f64>,
        up: Smooth,
        down: Smooth,
    },
    /// No average at all: high, low and close.
    Bars,
}

/// A candle as it is drawn. Points and quarters of them are exact.
#[derive(Clone, Copy)]
struct Bar {
    high: f64,
    low: f64,
    close: f64,
}

#[derive(Clone)]
struct Drawer {
    drawn: Drawn,
    /// Open and close of the last bar.
    before: Option<(f64, f64)>,
}

impl Drawer {
    fn new(drawn: Drawn) -> Drawer {
        Drawer { drawn, before: None }
    }

    fn next(&mut self, candle: &Candle) -> Bar {
        let [open, high, low, close] = [candle.open, candle.high, candle.low, candle.close].map(|p| p as f64);
        if self.drawn == Drawn::Real {
            return Bar { high, low, close };
        }
        let (first, last) = self.before.unwrap_or((open, close));
        let (first, last) = ((first + last) / 2.0, (open + high + low + close) / 4.0);
        self.before = Some((first, last));
        Bar { high: high.max(first).max(last), low: low.min(first).min(last), close: last }
    }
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

    fn next(&mut self, Bar { high, low, close }: Bar) -> Values {
        match self {
            Running::Bars => vec![Some(high), Some(low), Some(close)],
            Running::Ema(average) => vec![average.next(close)],
            Running::Macd { quick, calm, signal } => {
                let (quick, calm) = (quick.next(close), calm.next(close));
                let macd = quick.zip(calm).map(|(q, c)| q - c);
                let signal = macd.and_then(|m| signal.next(m));
                vec![macd.zip(signal).map(|(m, s)| m - s), macd, signal]
            }
            Running::Atr { before, range } => {
                // The first one has no close before it, so only its own range counts.
                let before = before.replace(close).unwrap_or(close);
                vec![range.next(high.max(before) - low.min(before))]
            }
            Running::Rsi { before, up, down } => {
                let Some(before) = before.replace(close) else { return vec![None] };
                let change = close - before;
                let averages = up.next(change.max(0.0)).zip(down.next((-change).max(0.0)));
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
            self.last = (self.count == self.length).then_some(self.sum / self.length as f64);
        }
        self.last
    }
}

/// What only looks at the last `length` closes: their sum and that of their squares are enough.
fn windows(study: Study, length: usize, closes: &[f64]) -> Vec<Values> {
    // Counted in quarters of a point, which makes them whole.
    let quarters = 4.0 * length as f64;
    let make = |sum: i128, squares: i128| {
        let middle = sum as f64 / quarters;
        let Study::Bollinger { width, .. } = study else { return vec![Some(middle)] };
        // Whole numbers until here, so nothing is lost when the prices are nearly the same.
        let away = width * ((length as i128 * squares - sum * sum) as f64).sqrt() / quarters;
        vec![Some(middle), Some(middle + away), Some(middle - away)]
    };
    let (mut sum, mut squares) = (0, 0);
    let mut inside = VecDeque::with_capacity(length + 1);
    let next = closes.iter().map(|close| {
        let close = (close * 4.0) as i128;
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
