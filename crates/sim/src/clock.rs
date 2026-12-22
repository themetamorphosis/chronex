//! The replay clock. `now` is the end of the last minute the user may see.
//! Everything that shows prices goes through `visible`, so nothing later can get out.

use tv_core::{Candle, Minute, Page, Timeframe};

/// The minutes that have ended by `now`.
pub fn visible(minutes: &[Minute], now: u32) -> &[Minute] {
    &minutes[..minutes.partition_point(|m| m.time + 60 <= now)]
}

/// The clock at `time`: the end of the last minute that has ended by then.
/// In a weekend that is Friday's close. None if there are no prices that early.
pub fn move_to(minutes: &[Minute], time: u32) -> Option<u32> {
    end_of_last(visible(minutes, time))
}

/// Finishes the candle that contains the next minute. Stays put at the end of the prices.
pub fn step_forward(minutes: &[Minute], now: u32, step: Timeframe) -> u32 {
    let seen = visible(minutes, now).len();
    let Some(next) = minutes.get(seen) else { return now };
    let (_, end) = step.candle_at(next.time);
    move_to(minutes, end).unwrap_or(now)
}

/// Goes to just before the candle that contains the last visible minute. Stays put if nothing comes before it.
pub fn step_back(minutes: &[Minute], now: u32, step: Timeframe) -> u32 {
    let Some(last) = visible(minutes, now).last() else { return now };
    let (start, _) = step.candle_at(last.time);
    move_to(minutes, start).unwrap_or(now)
}

/// Candles as they looked at `now`. The last one is unfinished if its time isn't over yet.
pub fn candles(minutes: &[Minute], now: u32, tf: Timeframe, before: Option<u32>, limit: usize) -> Page {
    tv_core::candles(visible(minutes, now), tf, before, None, limit)
}

/// What a chart needs after the clock went from `old` to `new`: every candle from the last one both have.
/// The chart throws away what it has from the first of these on, and puts these there instead.
/// None if there are more than `limit`: then the chart has to load its candles again.
pub fn changed(minutes: &[Minute], old: u32, new: u32, tf: Timeframe, limit: usize) -> Option<Vec<Candle>> {
    let shared = visible(minutes, old.min(new)).last().map_or(0, |m| tf.candle_at(m.time).0);
    let mut page = candles(minutes, new, tf, None, limit);
    if page.more_before && page.candles.first().is_none_or(|c| c.time > shared) {
        return None;
    }
    page.candles.retain(|c| c.time >= shared);
    Some(page.candles)
}

fn end_of_last(minutes: &[Minute]) -> Option<u32> {
    minutes.last().map(|m| m.time + 60)
}
