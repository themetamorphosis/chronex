/** The timezone the chart is shown in: UTC+6. */
export const OFFSET_HOURS = 6;

const LONG_NAMES: Record<string, string> = {
  EUR_USD: "Euro / U.S. Dollar",
  XAU_USD: "Gold / U.S. Dollar",
};

export const longName = (symbol: string) => LONG_NAMES[symbol] ?? symbol;
export const ticker = (symbol: string) => symbol.replace("_", "");

/** 1.07148 or 3,624.390 */
export const price = (value: number, decimals: number) =>
  value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

const signed = (value: number, decimals: number) =>
  `${value < 0 ? "\u2212" : "+"}${price(Math.abs(value), decimals)}`;

/** +0.00280 (+0.26%), counted from the previous close. */
export const change = (close: number, previous: number, decimals: number) =>
  `${signed(close - previous, decimals)} (${signed(((close - previous) / previous) * 100, 2)}%)`;

/** The chart library treats every time as UTC, so times are shifted just before drawing. */
export const shifted = (time: number) => time + OFFSET_HOURS * 3600;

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
export function clock(now: number) {
  const d = new Date(shifted(now / 1000) * 1000);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} UTC+${OFFSET_HOURS}`;
}
