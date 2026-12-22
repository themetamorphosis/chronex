import { getCandles, type Candle } from "../api";
import { length } from "../intervals";
import { endOf } from "../zones";
import type { Loaded } from "./places";

/** Where a point was snapped to, and what the chart was showing at that moment. */
export interface Snap extends Pick<Loaded, "symbol" | "tf" | "session" | "now"> {
  start: number;
  part: Part;
}

export type Part = "open" | "high" | "low" | "close";
export const PARTS: Part[] = ["open", "high", "low", "close"];
export const priceOf = (candle: Candle, part: Part) => candle[PARTS.indexOf(part) + 1];

/** The candle of a finer timeframe in which this one opened, closed or made its high or low. */
export function within(finer: Candle[], part: Part, price: number): Candle | undefined {
  if (part === "open") return finer[0];
  if (part === "close") return finer.at(-1);
  return finer.find((candle) => priceOf(candle, part) === price);
}

/**
 * The minute in which a candle made this price. A line drawn from the high of a 4h candle then touches that same
 * high on every shorter timeframe. In a replay only the minutes count that were over when the point was placed, also
 * if there are more by now. If it can't be found, the point stays at the start of its candle.
 */
export const momentOf = async (snap: Snap, price: number) => (await search(snap, price)) ?? snap.start;

async function search({ symbol, tf, session, now = Infinity, start, part }: Snap, price: number): Promise<number | undefined> {
  if (length(tf) === 1) return start;
  const end = Math.min(endOf(start, tf), now);
  const get = async (finer: string, limit: number) => {
    const { candles } = await getCandles(symbol, finer, { before: end, limit }, new AbortController().signal, session);
    return candles.filter(([time]) => time >= start && time < end);
  };
  // The last minute says it, and longer candles could have changed since.
  if (part === "close") return (await get("1m", 1)).find((candle) => priceOf(candle, part) === price)?.[0];
  // A year has too many minutes to ask for at once.
  const finer = length(tf) > 10080 ? "D" : length(tf) > 1440 ? "1h" : "1m";
  const candles = await get(finer, Math.min(Math.ceil(length(tf) / length(finer)) + 1, 5000));
  const last = candles.at(-1);
  // One that wasn't over yet can have gone further since.
  const found = within(candles, part, price) ?? (last && endOf(last[0], finer) > end ? last : undefined);
  if (!found) return undefined;
  if (finer === "1m") return priceOf(found, part) === price ? found[0] : undefined;
  return search({ symbol, tf: finer, session, now, start: found[0], part }, price);
}
