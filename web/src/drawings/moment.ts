import { getCandles, type Candle } from "../api";
import { length } from "../intervals";
import { endOf } from "../zones";
import type { Loaded } from "./places";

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
 * high on every shorter timeframe. In a replay only minutes that have been are looked at.
 */
export async function momentOf(from: Pick<Loaded, "symbol" | "tf" | "session">, start: number, part: Part, price: number): Promise<number> {
  const { symbol, tf, session } = from;
  if (length(tf) === 1) return start;
  // A year has too many minutes to ask for at once.
  const finer = length(tf) > 10080 ? "D" : length(tf) > 1440 ? "1h" : "1m";
  const limit = Math.min(Math.ceil(length(tf) / length(finer)) + 1, 5000);
  const { candles } = await getCandles(symbol, finer, { before: endOf(start, tf), limit }, new AbortController().signal, session);
  const found = within(candles.filter(([time]) => time >= start), part, price);
  return found ? momentOf({ ...from, tf: finer }, found[0], part, price) : start;
}
