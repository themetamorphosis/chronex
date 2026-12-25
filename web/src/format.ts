import { offsetName, shifted } from "./zones";

const LONG_NAMES: Record<string, string> = {
  EUR_USD: "Euro / U.S. Dollar",
  XAU_USD: "Gold / U.S. Dollar",
};

export const longName = (symbol: string) => LONG_NAMES[symbol] ?? symbol;
export const ticker = (symbol: string) => symbol.replace("_", "");

/** Making one is slow, using it isn't. By how many decimals it writes. */
const writers = new Map<number, Intl.NumberFormat>();

/** 1.07148 or 3,624.390 */
export function price(value: number, decimals: number) {
  let writer = writers.get(decimals);
  if (!writer) writers.set(decimals, (writer = new Intl.NumberFormat("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })));
  return writer.format(value);
}

const plus = (value: number, decimals: number) => `${value < 0 ? "\u2212" : "+"}${price(Math.abs(value), decimals)}`;

/** With its sign, and without one for what rounds to 0. */
export const signed = (value: number, decimals: number) => {
  const text = price(Math.abs(value), decimals);
  return Number(text.replaceAll(",", "")) === 0 ? text : plus(value, decimals);
};

/** $1,250.00, or with `sign` +$12.50 */
export const money = (value: number, sign = false) => {
  const text = signed(value, 2);
  return /^\d/.test(text) ? `$${text}` : `${text[0] === "+" && !sign ? "" : text[0]}$${text.slice(1)}`;
};
export const pips = (value: number) => `${signed(value, 1)} pips`;
/** A dash without a stop loss, because then 1R isn't known. */
export const r = (value: number | null) => (value === null ? "\u2014" : `${signed(value, 2)}R`);
/** 0.50, and more decimals only when they are needed. */
export const lots = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 5 });
/** 55.6% of a part of 1, with `sign` +5.0% */
export const percent = (part: number, sign = false) => `${sign ? signed(part * 100, 1) : signed(part * 100, 1).replace("+", "")}%`;
/** 45m, 2h 15m or 3d 4h */
export const duration = (seconds: number) => {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  const hours = Math.round(minutes / 60);
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
};
export const sideName = (side: "buy" | "sell") => (side === "buy" ? "Buy" : "Sell");

/** +0.00280 (+0.26%), counted from the previous close. */
export const change = (close: number, previous: number, decimals: number) =>
  `${plus(close - previous, decimals)} (${plus(((close - previous) / previous) * 100, 2)}%)`;

/**
 * Midnight of the date a daily or longer candle is named after, whatever the timezone. It starts at 17:00 New York
 * the evening before, which is 21:00 or 22:00 UTC.
 */
export const tradingDay = (start: number) => Math.floor((start + 12 * 3600) / 86400) * 86400;

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");

/** Thu 31 Dec '26 */
export function crosshairDate(time: number) {
  const d = new Date(time * 1000);
  return `${DAYS[d.getUTCDay()]} ${two(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} '${two(d.getUTCFullYear() % 100)}`;
}

/** Thu 31 Dec '26   00:00, from an already shifted time. */
export function crosshairTime(time: number) {
  const d = new Date(time * 1000);
  return `${crosshairDate(time)}   ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

/** 15:18:31 UTC+6 */
export function clock(now: number, zone: string) {
  const d = new Date(shifted(Math.floor(now / 1000), zone) * 1000);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} ${offsetName(zone, now / 1000)}`;
}
