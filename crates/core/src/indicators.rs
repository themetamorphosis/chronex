//! Indicators, worked out from candles. Nothing here knows about replays: whoever asks gives only the minutes that may
//! be seen, so no value can depend on a later one.

use std::collections::VecDeque;

use crate::{Candle, Minute, Timeframe, candles};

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

/// Averages that never quite forget are begun this many lengths earlier. What came before that would change a value
/// by less than 0.00000000001%, so it doesn't matter which part of the history somebody asks for.
const MEMORY: usize = 16;

impl Study {
    /// How many candles before the first one that is asked for have to be known.
    fn before(self) -> usize {
        match self {
            Self::Ema(n) => MEMORY * n,
            Self::Sma(n) | Self::Bollinger { length: n, .. } => n,
            // These forget half as fast as an EMA of the same length.
            Self::Rsi(n) | Self::Atr(n) => 2 * MEMORY * n,
            Self::Macd { fast, slow, signal } => MEMORY * (fast.max(slow) + signal),
            Self::Vwap | Self::Previous => 0,
        }
    }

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
    let (from, _) = tf.candle_at(from);
    let wanted = between(minutes, tf, from, until);
    let most = list.iter().map(|s| s.before()).max().unwrap_or(0);
    let mut all = if most > 0 { candles(minutes, tf, Some(from), None, most).candles } else { Vec::new() };
    let earlier = all.len();
    all.extend(&wanted);
    let values = list.iter().map(|study| {
        let skipped = study.before().min(earlier);
        let part = &all[earlier - skipped..];
        match study {
            Study::Vwap => vwap(minutes, tf, &wanted),
            Study::Previous => previous(minutes, tf, &wanted),
            _ => compute(*study, part).split_off(skipped),
        }
    });
    let values = values.collect();
    (wanted.iter().map(|c| c.time).collect(), values)
}

fn between(minutes: &[Minute], tf: Timeframe, from: u32, until: u32) -> Vec<Candle> {
    candles(minutes, tf, Some(until + 1), from.checked_sub(1), usize::MAX).candles
}

fn compute(study: Study, candles: &[Candle]) -> Vec<Values> {
    let closes: Vec<_> = candles.iter().map(|c| Some(c.close as f64)).collect();
    let rows = |lines: Vec<Vec<Option<f64>>>| {
        (0..candles.len()).map(|i| lines.iter().map(|line| line[i]).collect()).collect::<Vec<Values>>()
    };
    match study {
        Study::Ema(n) => rows(vec![smooth(&closes, n, ema_weight(n))]),
        Study::Sma(n) => windows(candles, n, |sum, _| vec![Some(sum as f64 / n as f64)], study.lines()),
        Study::Bollinger { length: n, width } => {
            let bands = |sum: i128, squares: i128| {
                let middle = sum as f64 / n as f64;
                // Whole numbers until here, so nothing is lost when the prices are nearly the same.
                let away = width * ((n as i128 * squares - sum * sum) as f64).sqrt() / n as f64;
                vec![Some(middle), Some(middle + away), Some(middle - away)]
            };
            windows(candles, n, bands, study.lines())
        }
        Study::Macd { fast, slow, signal } => {
            let (quick, calm) = (smooth(&closes, fast, ema_weight(fast)), smooth(&closes, slow, ema_weight(slow)));
            let macd: Vec<_> = quick.iter().zip(&calm).map(|(q, c)| Some((*q)? - (*c)?)).collect();
            let signal = smooth(&macd, signal, ema_weight(signal));
            let histogram = macd.iter().zip(&signal).map(|(m, s)| Some((*m)? - (*s)?)).collect();
            rows(vec![histogram, macd, signal])
        }
        Study::Atr(n) => {
            let ranges = candles.iter().enumerate().map(|(i, c)| {
                // The first one has no close before it, so only its own range counts.
                let before = if i > 0 { candles[i - 1].close } else { c.close };
                Some((c.high.max(before) - c.low.min(before)) as f64)
            });
            rows(vec![smooth(&ranges.collect::<Vec<_>>(), n, 1.0 / n as f64)])
        }
        Study::Rsi(n) => {
            let changes = |sign: i64| {
                let change =
                    |i: usize| (i > 0).then(|| (sign * (candles[i].close - candles[i - 1].close)).max(0) as f64);
                smooth(&(0..candles.len()).map(change).collect::<Vec<_>>(), n, 1.0 / n as f64)
            };
            let strength = changes(1).into_iter().zip(changes(-1)).map(|(up, down)| {
                let (up, down) = (up?, down?);
                Some(if down == 0.0 { 100.0 } else { 100.0 - 100.0 / (1.0 + up / down) })
            });
            rows(vec![strength.collect()])
        }
        Study::Vwap | Study::Previous => unreachable!("these need more than candles"),
    }
}

fn ema_weight(length: usize) -> f64 {
    2.0 / (length as f64 + 1.0)
}

/// Begins with the plain average of the first `length` values. After that every new one counts for `weight`.
fn smooth(values: &[Option<f64>], length: usize, weight: f64) -> Vec<Option<f64>> {
    let (mut sum, mut count, mut last) = (0.0, 0, None);
    let next = values.iter().map(|value| {
        let value = (*value)?;
        if let Some(old) = last {
            last = Some(old + weight * (value - old));
        } else {
            sum += value;
            count += 1;
            last = (count == length).then(|| sum / length as f64);
        }
        last
    });
    next.collect()
}

/// For each candle, what `make` says about the sum of the last `length` closes and of their squares.
fn windows(candles: &[Candle], length: usize, make: impl Fn(i128, i128) -> Values, lines: usize) -> Vec<Values> {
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
        if inside.len() == length { make(sum, squares) } else { vec![None; lines] }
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
