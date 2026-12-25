import type { Candle, ClosedTrade, Results } from "../api";
import type { Look, ThemeName } from "../chart/look";
import * as format from "../format";
import { length } from "../intervals";
import { shifted } from "../zones";

/** Everything the report shows. A saved report has this inside it. */
export interface ReportData {
  name: string;
  /** Like EURUSD. */
  symbol: string;
  decimals: number;
  zone: string;
  theme: ThemeName;
  look: Look;
  /** What the session began with. */
  balance: number;
  results: Results;
}

/** The candles around one trade, by what they are long. */
export interface Around {
  tf: string;
  candles: Candle[];
}

export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY = 86400;
export const NO_TAG = "No tag";
const two = (n: number) => String(n).padStart(2, "0");
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const mean = (list: number[]) => (list.length ? sum(list) / list.length : null);

/** A trade with its place in the account and on the user's clock. */
export interface Trade extends ClosedTrade {
  /** 0 is Sunday, of the entry. */
  weekday: number;
  hour: number;
  /** Of the end: months and days since the year 0 and since 1970. */
  month: number;
  day: number;
  /** The balance before and after it, in the order in which trades ended, and how far the trade went meanwhile. */
  before: number;
  after: number;
  high: number;
  low: number;
}

/** What rounding leaves of nothing, as in the server. */
const NOTHING = 1e-6;
export const won = (t: { profit: number }) => t.profit > NOTHING;
export const lost = (t: { profit: number }) => t.profit < -NOTHING;

export function placed({ results, balance, zone }: ReportData): Trade[] {
  let before = balance;
  return results.trades.map((t) => {
    const opened = new Date(shifted(t.opened, zone) * 1000);
    const closed = shifted(t.closed, zone);
    const ended = new Date(closed * 1000);
    const after = before + t.profit;
    const trade = {
      ...t,
      weekday: opened.getUTCDay(),
      hour: opened.getUTCHours(),
      month: ended.getUTCFullYear() * 12 + ended.getUTCMonth(),
      day: Math.floor(closed / DAY),
      before,
      after,
      high: before + Math.max(t.best.profit, t.profit, 0),
      low: before + Math.min(t.worst.profit, t.profit, 0),
    };
    before = after;
    return trade;
  });
}

/** Which trades count: all with this value. A cell is a weekday and an hour, like "1-15". */
export type Kind = "side" | "session" | "tag" | "weekday" | "hour" | "cell" | "month";
export interface Pick {
  kind: Kind;
  value: string;
}

export const cellOf = (t: Trade) => `${t.weekday}-${t.hour}`;
/** A trade with two tags counts in both. */
export function valuesOf(t: Trade, kind: Kind): string[] {
  if (kind === "tag") return t.tags.length ? t.tags : [NO_TAG];
  if (kind === "cell") return [cellOf(t)];
  if (kind === "session") return t.session === null ? [] : [t.session];
  return [String(t[kind])];
}
export const fits = (t: Trade, pick?: Pick) => !pick || valuesOf(t, pick.kind).includes(pick.value);
/** What a panel counts: the chosen trades, but its own kinds stay whole, so that another one can be chosen. */
export const across = (trades: Trade[], pick: Pick | undefined, ...own: Kind[]) =>
  !pick || own.includes(pick.kind) ? trades : trades.filter((t) => fits(t, pick));

export function nameOf({ kind, value }: Pick) {
  const hour = (text: string) => `${two(Number(text))}:00`;
  if (kind === "side") return value === "buy" ? "Long" : "Short";
  if (kind === "weekday") return DAYS[Number(value)];
  if (kind === "hour") return hour(value);
  if (kind === "cell") return `${DAYS[Number(value.split("-")[0])]} ${hour(value.split("-")[1])}`;
  if (kind === "month") return `${MONTHS[Number(value) % 12]} ${Math.floor(Number(value) / 12)}`;
  return value;
}

/** By the rules of the server's own statistics, for any choice of trades. */
export function count(trades: Trade[]) {
  const profits = trades.map((t) => t.profit);
  const [wins, losses] = [trades.filter(won), trades.filter(lost)];
  const rs = (list: Trade[]) => mean(list.filter((t) => t.r !== null).map((t) => t.r!));
  const longest = (is: (t: Trade) => boolean) => {
    let [now, most] = [0, 0];
    for (const t of trades) most = Math.max(most, (now = is(t) ? now + 1 : 0));
    return most;
  };
  const [gained, given] = [sum(wins.map((t) => t.profit)), 0 - sum(losses.map((t) => t.profit))];
  return {
    trades: trades.length,
    net: sum(profits),
    wins: wins.length,
    losses: losses.length,
    gained,
    given,
    rate: trades.length ? wins.length / trades.length : null,
    factor: losses.length ? gained / given : null,
    r: rs(trades),
    winR: rs(wins),
    lossR: rs(losses),
    expectancy: mean(profits),
    best: wins.length ? Math.max(...wins.map((t) => t.profit)) : null,
    worst: losses.length ? Math.min(...losses.map((t) => t.profit)) : null,
    winningRun: longest(won),
    losingRun: longest(lost),
    time: mean(trades.map((t) => t.closed - t.opened)),
  };
}
export type Count = ReturnType<typeof count>;

export const net = (trades: Trade[]) => sum(trades.map((t) => t.profit));
export function grouped(trades: Trade[], kind: Kind | "day") {
  const groups = new Map<string, Trade[]>();
  for (const t of trades)
    for (const value of kind === "day" ? [String(t.day)] : valuesOf(t, kind)) {
      const group = groups.get(value);
      if (group) group.push(t);
      else groups.set(value, [t]);
    }
  return groups;
}
export const biggest = (values: number[]) => Math.max(0, ...values.map(Math.abs)) || 1;

/** The groups that made and lost the most, or nothing when there is only one. */
export function extremes(trades: Trade[], kind: Kind) {
  const nets = [...grouped(trades, kind)].map(([value, list]) => ({ value, net: net(list) })).sort((a, b) => b.net - a.net);
  return nets.length > 1 ? [nets[0], nets.at(-1)!] : undefined;
}

/* ---- Words ---- */

const MINUS = "\u2212";
export const plain = (value: number, decimals = 0) => `${value < 0 ? MINUS : ""}$${format.price(Math.abs(value), decimals)}`;
/** Whole dollars, with a sign. */
export const dollars = (value: number) => {
  const text = format.signed(value, 0);
  return /^\d/.test(text) ? `$${text}` : `${text[0]}$${text.slice(1)}`;
};
export const counted = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
const parts = (time: number, zone: string) => {
  const d = new Date(shifted(time, zone) * 1000);
  return { weekday: DAYS[d.getUTCDay()].slice(0, 3), day: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)}`, year: d.getUTCFullYear(), clock: `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` };
};
/** 6 Jan, or Mon 6 Jan 2025, 14:30 */
export const dayText = (time: number, zone: string) => parts(time, zone).day;
export const clockText = (time: number, zone: string) => parts(time, zone).clock;
export const fullText = (time: number, zone: string) => {
  const { weekday, day, year, clock } = parts(time, zone);
  return `${weekday} ${day} ${year}, ${clock}`;
};
/** 6 Jan to 27 Jun 2025, 6 Jan 2024 to 3 Feb 2025, or one day. */
export function period(trades: Trade[], zone: string) {
  const from = parts(Math.min(...trades.map((t) => t.opened)), zone);
  const to = parts(trades.at(-1)!.closed, zone);
  if (from.year !== to.year) return `${from.day} ${from.year} to ${to.day} ${to.year}`;
  return from.day === to.day ? `${to.day} ${to.year}` : `${from.day} to ${to.day} ${to.year}`;
}
export function story({ balance, zone }: ReportData, all: Trade[], s: Count, pick?: Pick) {
  const days = period(all, zone);
  const first = pick
    ? `${counted(s.trades, "trade")} of ${all.length.toLocaleString("en-US")}: only ${nameOf(pick)}.`
    : `${plain(balance)} became ${plain(balance + s.net)} in ${counted(s.trades, "trade")}, ${days.includes(" to ") ? "from" : "on"} ${days}.`;
  if (s.expectancy === null || s.time === null) return first;
  return `${first} On average a trade ${s.expectancy < 0 ? "lost" : "made"} ${plain(Math.abs(s.expectancy), 2)} and took ${format.duration(s.time)}.`;
}
export const WHY: Partial<Record<ClosedTrade["why"], string>> = { closed: "you", stop_loss: "stop loss", target: "target" };

/* ---- Layouts ---- */

/** Everything beyond these many R shares the last column, so one lucky trade doesn't squeeze the rest. */
const [LEAST, MOST] = [-6, 10];
/** Columns of half an R each. */
export function columns(trades: Trade[]) {
  const bin = (t: Trade) => Math.min(MOST * 2, Math.max(LEAST * 2, Math.round(t.r! * 2)));
  const known = trades.filter((t) => t.r !== null);
  if (!known.length) return [];
  const bins = known.map(bin);
  const [low, high] = [Math.min(...bins), Math.max(...bins)];
  const list = Array.from({ length: high - low + 1 }, (_, i) => {
    const half = low + i;
    const text = half === 0 ? "0R" : `${format.signed(half / 2, half % 2 ? 1 : 0)}R`;
    const beyond = (half === MOST * 2 && known.some((t) => t.r! > MOST + 0.25)) || (half === LEAST * 2 && known.some((t) => t.r! < LEAST - 0.25));
    return { half, name: beyond ? `${text}${half > 0 ? " up" : " down"}` : text, trades: [] as Trade[] };
  });
  known.forEach((t, i) => list[bins[i] - low].trades.push(t));
  return list;
}

/** From the first hour with a trade to the last, but at least eight, so that a few trades don't make huge squares. */
export function hoursOf(trades: Trade[]) {
  const hours = trades.map((t) => t.hour);
  const [low, high] = [Math.min(...hours), Math.max(...hours)];
  const n = Math.max(8, high - low + 1);
  const first = Math.min(24 - n, Math.max(0, low - Math.floor((n - (high - low + 1)) / 2)));
  return Array.from({ length: n }, (_, i) => first + i);
}

/** The largest bricks that fit: this many beside each other in a column of `width`, stacked no higher than `height`. */
export function brickSize(most: number, width: number, height: number) {
  for (let size = 22; ; size--) {
    const gap = size > 6 ? 3 : 1;
    const beside = Math.max(1, Math.floor((width - Math.min(14, width / 4)) / (size + gap)));
    if (size === 1 || (Math.ceil(most / beside) * (size + gap) <= height && size + gap <= width)) return { size, gap, beside };
  }
}

/** With more than nine months the calendar shows whole months. */
export const byDay = (trades: Trade[]) => trades.length === 0 || trades.at(-1)!.month - trades[0].month < 9;

/** How far below its best it was, as parts of 1 below zero. */
export function dips(equity: [number, number][]): [time: number, part: number][] {
  let best = -Infinity;
  return equity.map(([time, value]) => {
    best = Math.max(best, value);
    return [time, best > 0 ? value / best - 1 : 0];
  });
}

/** Round values from `low` to `high`, about `n` of them. */
export function ticks(low: number, high: number, n: number) {
  const least = (high - low) / n;
  const power = 10 ** Math.floor(Math.log10(least));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= least * 0.999)!;
  const list = [];
  for (let i = Math.ceil(low / step); i * step <= high + step * 1e-6; i++) list.push(i * step);
  return list;
}

/** Days or months to write under a time axis, at most `most` of them, on the user's clock. */
export function dates(from: number, until: number, zone: string, most: number): { time: number; text: string }[] {
  const [a, b] = [shifted(from, zone), shifted(until, zone)];
  const list: { time: number; text: string }[] = [];
  const real = (wall: number) => from + (wall - a);
  const days = [1, 2, 7, 14].find((step) => (b - a) / DAY / step <= most);
  if (days && (b - a) / DAY < 45) {
    for (let d = Math.ceil(a / DAY); d * DAY <= b; d += days) {
      const day = new Date(d * DAY * 1000);
      list.push({ time: real(d * DAY), text: `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()].slice(0, 3)}` });
    }
    return list;
  }
  const month = (time: number) => new Date(time * 1000).getUTCFullYear() * 12 + new Date(time * 1000).getUTCMonth();
  const all = month(b) - month(a);
  const step = [1, 2, 3, 6, 12, 24, 60, 120].find((step) => all / step <= most) ?? 120;
  for (let m = Math.ceil((month(a) + 1) / step) * step; m <= month(b); m += step) {
    const [year, k] = [Math.floor(m / 12), m % 12];
    list.push({ time: real(Date.UTC(year, k, 1) / 1000), text: k === 0 ? String(year) : MONTHS[k].slice(0, 3) });
  }
  return list;
}

const LENGTHS = ["1m", "5m", "15m", "30m", "1h", "4h", "D", "W"];
/** Which candles to show around a trade, so that it is easy to see and has something before and after it. */
export function frame(t: ClosedTrade) {
  const long = (tf: string) => length(tf) * 60;
  const time = t.closed - t.opened;
  const tf = LENGTHS.find((tf) => time / long(tf) <= 46) ?? "W";
  return { tf, before: t.closed + 14 * long(tf), limit: Math.ceil(time / long(tf)) + 48 };
}

/** The candle that was there at that moment. The times of fills are the ends of their minutes. */
export function candleAt(candles: Candle[], fill: number) {
  const next = candles.findIndex(([time]) => time > fill - 60);
  return Math.max(0, (next < 0 ? candles.length : next) - 1);
}

/** Safe on every system, as the server names its files. */
export const fileName = (name: string) => name.replace(/[^a-zA-Z0-9]+/g, " ").trim().replaceAll(" ", "_") || "report";
