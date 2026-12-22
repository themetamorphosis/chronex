import type { Candle } from "./api";
import { dayOf, intoDay } from "./zones";

/** The buttons of the bottom bar, each with the interval it shows. */
export const RANGES = [
  ["1D", "1m", "1 day"],
  ["5D", "5m", "5 days"],
  ["1M", "30m", "1 month"],
  ["3M", "1h", "3 months"],
  ["6M", "2h", "6 months"],
  ["YTD", "D", "Year to date"],
  ["1Y", "D", "1 year"],
  ["5Y", "W", "5 years"],
  ["All", "1M", "All data"],
] as const;

export type Range = (typeof RANGES)[number][0];

/** The same day of the month that many months earlier, or the last day of a month that is too short. */
export function monthsBefore(day: number, months: number) {
  const d = new Date(day * 1000);
  const [year, month] = [d.getUTCFullYear(), d.getUTCMonth() - months];
  const longest = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(d.getUTCDate(), longest)) / 1000;
}

/**
 * How many of the newest candles a range covers, counted from the newest one. 1D and 5D reach back to the same time of
 * day, 1 or 5 trading days that have prices earlier, so a weekend or a day that has just begun doesn't empty them. The
 * others go back by the calendar.
 */
export function countIn(candles: Candle[], range: Range) {
  if (!candles.length || range === "All") return candles.length;
  const newest = dayOf(candles.at(-1)![0]);
  if (range === "1D" || range === "5D") {
    const wanted = range === "1D" ? 1 : 5;
    const time = intoDay(candles.at(-1)![0]);
    let [day, earlier] = [newest, 0];
    for (let i = candles.length - 1; i >= 0; i--) {
      const its = dayOf(candles[i][0]);
      if (its !== day) [day, earlier] = [its, earlier + 1];
      if (earlier > wanted || (earlier === wanted && intoDay(candles[i][0]) <= time)) return candles.length - 1 - i;
    }
    return candles.length;
  }
  const months = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12, "5Y": 60, YTD: 0 }[range];
  // The first day that still belongs to the range.
  const from = range === "YTD" ? Date.UTC(new Date(newest * 1000).getUTCFullYear(), 0, 1) / 1000 : monthsBefore(newest, months) + 86400;
  const first = candles.findIndex(([time]) => dayOf(time) >= from);
  return first < 0 ? 1 : candles.length - first;
}
