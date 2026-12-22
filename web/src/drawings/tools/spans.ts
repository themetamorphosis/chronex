/** How far something goes, written as the info line, the ranges and measuring say it. */
import { duration } from "../../format";
import type { Market, Point } from "../model";

export const signed = (value: number, decimals: number) => value.toFixed(decimals).replace("-", "\u2212");

/** The price difference, in %, and in pips. */
export const priceSpan = (a: Point, b: Point, { decimals }: Market) => {
  const by = b.price - a.price;
  return `${signed(by, decimals)} (${signed((by / a.price) * 100, 2)}%) ${signed(by * 10 ** (decimals - 1), 1)}`;
};

/** The candles and the time between them. */
export const timeSpan = (a: Point, b: Point, { placeOf }: Market) => {
  const bars = Math.round(placeOf(b.time) - placeOf(a.time));
  return `${signed(bars, 0)} bars, ${b.time < a.time ? "\u2212" : ""}${duration(Math.abs(b.time - a.time))}`;
};
