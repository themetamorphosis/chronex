import { length } from "../intervals";
import { dayOf, endOf, fromWall, intoDay } from "../zones";

/**
 * Candle numbers by the rules of the market alone: closed in weekends, and gold also from 17:00 to 18:00 New York.
 * It knows nothing about real prices, so a drawing right of the newest candle can't tell where later candles are.
 */

const DAY = 86400;
const HOUR = 3600;

/** Days since the Monday before 1970. */
const dayNumber = (midnight: number) => midnight / DAY + 3;
const startOfDay = (number: number) => fromWall((number - 3) * DAY - 7 * HOUR, "America/New_York");

/** Candles in a trading day, and how many are missing at its start. */
function slots(tf: string, symbol: string) {
  const minutes = length(tf);
  const skip = symbol === "XAU_USD" && minutes < 1440 ? Math.floor(60 / minutes) : 0;
  return { minutes, skip, count: Math.ceil(1440 / minutes) - skip };
}

/** The number of the candle with this time in it. While the market is closed, halfway between two. */
export function numberAt(time: number, tf: string, symbol: string) {
  const midnight = dayOf(time);
  if (tf.endsWith("M")) {
    const date = new Date(midnight * 1000);
    return Math.floor((date.getUTCFullYear() * 12 + date.getUTCMonth()) / parseInt(tf));
  }
  const day = dayNumber(midnight);
  const week = Math.floor(day / 7);
  const weekday = day - week * 7;
  if (tf === "W") return weekday < 5 ? week : week + 0.5;
  const { minutes, skip, count } = slots(tf, symbol);
  const before = (week * 5 + Math.min(weekday, 5)) * count;
  const slot = Math.floor(intoDay(time) / 60 / minutes) - skip;
  return weekday < 5 && slot >= 0 ? before + slot : before - 0.5;
}

/** When the candle with this number starts. Between two numbers: when the earlier one ended. */
export function startAt(number: number, tf: string, symbol: string): number {
  if (!Number.isInteger(number)) return endOf(startAt(Math.floor(number), tf, symbol), tf);
  if (tf.endsWith("M")) {
    const months = number * parseInt(tf);
    return startOfDay(dayNumber(Date.UTC(Math.floor(months / 12), months % 12) / 1000));
  }
  if (tf === "W") return startOfDay(number * 7);
  const { minutes, skip, count } = slots(tf, symbol);
  const day = Math.floor(number / count);
  const slot = number - day * count + skip;
  return startOfDay(Math.floor(day / 5) * 7 + (day - Math.floor(day / 5) * 5)) + slot * minutes * 60;
}
