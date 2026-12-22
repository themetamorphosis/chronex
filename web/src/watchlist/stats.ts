import type { Candle } from "../api";
import { monthsBefore } from "../ranges";
import { dayOf } from "../zones";

export const PERIODS = ["1W", "1M", "3M", "6M", "YTD", "1Y"] as const;

/** The close that a period is compared with: the last one on or before the day the period started. */
function closeBefore(daily: Candle[], period: (typeof PERIODS)[number]) {
  const newest = dayOf(daily.at(-1)![0]);
  const months = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12 };
  const start =
    period === "1W"
      ? newest - 7 * 86400
      : period === "YTD"
        ? Date.UTC(new Date(newest * 1000).getUTCFullYear(), 0, 1) / 1000 - 86400
        : monthsBefore(newest, months[period]);
  return daily.findLast(([time]) => dayOf(time) <= start)?.[4];
}

/** Everything the watchlist says about one symbol, from its daily candles. What can't be known is left out. */
export function statsOf(daily: Candle[]) {
  if (!daily.length) return undefined;
  const [, , high, low, last] = daily.at(-1)!;
  const percent = (from?: number) => (from ? ((last - from) / from) * 100 : undefined);
  const previous = daily.at(-2)?.[4];
  return {
    last,
    high,
    low,
    change: previous === undefined ? undefined : last - previous,
    changePercent: percent(previous),
    performance: PERIODS.map((period) => [period, percent(closeBefore(daily, period))] as const),
  };
}
