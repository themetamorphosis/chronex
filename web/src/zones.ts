import { isDated, length } from "./intervals";

/** The user's own timezone, which has no summer time. Etc names count the other way round. */
export const DEFAULT_ZONE = "Etc/GMT-6";
const NEW_YORK = "America/New_York";

/**
 * From west to east. Most of them change their clocks in the weekend while the market is closed, but not all of them
 * always did.
 */
export const ZONES: [zone: string, name: string][] = [
  ["Etc/UTC", "UTC"],
  ["Pacific/Honolulu", "Honolulu"],
  ["America/Los_Angeles", "Los Angeles"],
  ["America/Denver", "Denver"],
  ["America/Chicago", "Chicago"],
  [NEW_YORK, "New York"],
  ["Europe/London", "London"],
  ["Europe/Berlin", "Frankfurt"],
  ["Europe/Athens", "Athens"],
  ["Asia/Dubai", "Dubai"],
  ["Asia/Karachi", "Karachi"],
  ["Asia/Kolkata", "Kolkata"],
  [DEFAULT_ZONE, "UTC+6"],
  ["Asia/Bangkok", "Bangkok"],
  ["Asia/Singapore", "Singapore"],
  ["Asia/Tokyo", "Tokyo"],
  ["Australia/Sydney", "Sydney"],
  ["Pacific/Auckland", "Auckland"],
];

export const isZone = (name: unknown) => ZONES.some(([zone]) => zone === name);

const readers = new Map<string, Intl.DateTimeFormat>();

function ask(zone: string, time: number) {
  let reader = readers.get(zone);
  if (!reader) readers.set(zone, (reader = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })));
  const text = reader.formatToParts(time * 1000).find((part) => part.type === "timeZoneName")!.value;
  const [, sign, hours, minutes] = text.match(/^GMT([+-])(\d+):(\d+)/) ?? [];
  return sign ? (sign === "-" ? -1 : 1) * (Number(hours) * 3600 + Number(minutes) * 60) : 0;
}

const WEEK = 7 * 86400;
const HOUR = 3600;
/** What `find` says about this name and time, which is worked out only once. */
function once(known: Map<string, Map<number, number>>, name: string, time: number, find: (name: string, time: number) => number) {
  let times = known.get(name);
  if (!times) known.set(name, (times = new Map()));
  let found = times.get(time);
  if (found === undefined) times.set(time, (found = find(name, time)));
  return found;
}
const offsets = new Map<string, Map<number, number>>();
const remembered = (zone: string, time: number) => once(offsets, zone, time, ask);

/** Seconds ahead of UTC at that moment. Asking the browser is slow, so it's asked by the week and only then by the hour. */
export function offsetAt(zone: string, time: number) {
  const week = Math.floor(time / WEEK) * WEEK;
  const offset = remembered(zone, week);
  return offset === remembered(zone, week + WEEK) ? offset : remembered(zone, Math.floor(time / HOUR) * HOUR);
}

/** Whoever writes a time writes it as UTC, so it is shifted just before. This never goes back into a real time. */
export const shifted = (time: number, zone: string) => time + offsetAt(zone, time);

/** UTC, UTC+6, UTC-5, UTC+5:30 */
export function offsetName(zone: string, time: number) {
  const minutes = offsetAt(zone, time) / 60;
  if (minutes === 0) return "UTC";
  const rest = Math.abs(minutes) % 60;
  return `UTC${minutes < 0 ? "-" : "+"}${Math.floor(Math.abs(minutes) / 60)}${rest ? `:${String(rest).padStart(2, "0")}` : ""}`;
}

/**
 * Midnight UTC of the date the trading day of this moment is named after. It begins at 17:00 New York and is named
 * after the next date.
 */
export const dayOf = (time: number) => Math.floor((time + offsetAt(NEW_YORK, time) + 7 * HOUR) / 86400) * 86400;

/** Seconds since the trading day began. */
export const intoDay = (time: number) => (time + offsetAt(NEW_YORK, time) + 7 * HOUR) % 86400;

/** The real time at which clocks in this zone show `wall`, which is written as if it were UTC. */
export const fromWall = (wall: number, zone: string) => wall - offsetAt(zone, wall - offsetAt(zone, wall));

/** When the day, week or months that this trading day is in are over. */
function eveningOf(tf: string, midnight: number) {
  const day = new Date(midnight * 1000);
  const beginOf = (months: number, days: number) => {
    let midnight = Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + months, days) / 1000;
    const weekday = new Date(midnight * 1000).getUTCDay();
    // The day before the end is a Sunday or a Saturday.
    if (weekday === 1) midnight -= 2 * 86400;
    if (weekday === 0) midnight -= 86400;
    const evening = midnight - 7 * HOUR;
    return evening - offsetAt(NEW_YORK, evening - offsetAt(NEW_YORK, evening));
  };
  const date = day.getUTCDate();
  if (tf === "W") return beginOf(0, date - ((day.getUTCDay() + 6) % 7) + 7);
  if (tf.endsWith("M")) {
    const months = parseInt(tf);
    return beginOf(months - (day.getUTCMonth() % months), 1);
  }
  return beginOf(0, date + 1);
}
const evenings = new Map<string, Map<number, number>>();

/**
 * When the candle that starts at `start` gets its last price, by the server's rules (SPEC.md 3.2). A week or month
 * that ends in a weekend is over when the market closes on Friday. Asked for every point of every drawing in every
 * picture, so it must be quick.
 */
export function endOf(start: number, tf: string) {
  const day = dayOf(start);
  if (isDated(tf)) return once(evenings, tf, day, eveningOf);
  return Math.min(start + length(tf) * 60, once(evenings, "D", day, eveningOf));
}

const two = (n: number) => String(n).padStart(2, "0");

/** 41:28, 03:41:28 or 2d 3h, and nothing once it's over. */
export function countdown(seconds: number) {
  if (!(seconds > 0)) return "";
  const left = Math.ceil(seconds);
  const [days, hours, minutes] = [Math.floor(left / 86400), Math.floor(left / HOUR) % 24, Math.floor(left / 60) % 60];
  if (days) return `${days}d ${hours}h`;
  return `${hours ? `${two(hours)}:` : ""}${two(minutes)}:${two(left % 60)}`;
}
