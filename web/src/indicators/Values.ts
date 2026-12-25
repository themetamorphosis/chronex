import { getIndicators, type Candle, type HoursBox } from "../api";
import { isDated, length } from "../intervals";
import { endOf } from "../zones";
import type { Indicators } from "./Indicators";
import { isShown, KINDS } from "./kinds";

/** The candles on the chart, and of what they are. */
export interface Current {
  symbol: string;
  decimals: number;
  tf: string;
  candles: Candle[];
  session?: number;
  /** The replay time. */
  now?: number;
  /** Whether they are drawn as Heikin Ashi. The indicators are about what is drawn. */
  averaged?: boolean;
}

type Row = (number | null)[];
interface Known {
  /** The questions these are the answers to. */
  asks: string;
  /** The candles that were asked for and are over, or are as they are now. */
  have: Set<number>;
  rows: Map<number, Row>;
  /** For each question, by their beginning. */
  boxes: Map<number, HoursBox>[];
  moments: Set<number>[];
}

/** The server gives no more at once. */
const PAGE = 5000;
/** Values of candles that aren't loaded any more are kept until there are this many. */
const SPARE = 20000;
const RETRY_MS = 1000;
const DAY = 86400;

/** Gets the values for the loaded candles from the server, and only the ones it doesn't have yet. */
export class Values {
  problem?: string;
  private known = new Map<number, Known>();
  private key?: string;
  private asOf?: number;
  private busy = false;
  private again?: number;
  private request = new AbortController();
  private over = false;

  constructor(
    private readonly current: () => Current | undefined,
    private readonly indicators: Indicators,
    /** With the start of the first candle that has new values. */
    private readonly onNew: (from: number) => void,
  ) {}

  dispose() {
    this.over = true;
    this.request.abort();
    clearTimeout(this.again);
  }

  row = (id: number, time: number) => this.known.get(id)?.rows.get(time);
  boxes = (id: number) => this.known.get(id)?.boxes ?? [];
  moments = (id: number) => this.known.get(id)?.moments ?? [];

  /** After the candles, the replay time or the indicators changed. Tells whether the replay went back. */
  update() {
    const now = this.current();
    if (!now) return false;
    let back = false;
    const key = `${now.symbol} ${now.tf} ${now.session} ${now.averaged}`;
    if (key !== this.key) {
      this.key = key;
      this.known.clear();
      this.request.abort();
      this.request = new AbortController();
    } else if (now.now !== undefined && this.asOf !== undefined && now.now !== this.asOf) {
      back = now.now < this.asOf;
      this.forget(Math.min(now.now, this.asOf), now.tf, back);
    }
    this.asOf = now.now;
    const { list } = this.indicators;
    for (const id of this.known.keys()) if (!list.some((it) => it.id === id)) this.known.delete(id);
    for (const { id, kind, settings } of list) {
      const questions = KINDS[kind].asks(settings);
      const asks = JSON.stringify(questions);
      if (this.known.get(id)?.asks === asks) continue;
      this.known.set(id, { asks, have: new Set(), rows: new Map(), boxes: questions.map(() => new Map()), moments: questions.map(() => new Set()) });
    }
    this.prune(now);
    void this.fill();
    return back;
  }

  /**
   * Candles that weren't over at this time look different now. After going back, their values are from later than the
   * replay time, so they go at once. Otherwise they stay until the new ones are here.
   */
  private forget(time: number, tf: string, back: boolean) {
    // Only the longer ones can last longer than their name says.
    const longest = length(tf) * 60 + (isDated(tf) ? length(tf) * 6 + 4 * DAY : 0);
    const open = (start: number) => start >= time || (start > time - longest && endOf(start, tf) > time);
    for (const { have, rows, boxes, moments } of this.known.values()) {
      for (const start of have) if (open(start)) have.delete(start);
      if (!back) continue;
      // Also ones that are asked for again already.
      for (const start of rows.keys()) if (open(start)) rows.delete(start);
      for (const list of boxes)
        for (const [start, [, first, last]] of list) {
          if (!open(last)) continue;
          list.delete(start);
          // Its earlier candles are over, but without them nobody would ask for what is left of the box.
          for (const time of have) if (time >= first && time <= last) have.delete(time);
        }
      for (const list of moments) for (const start of list) if (open(start)) list.delete(start);
    }
  }

  private prune({ candles, tf }: Current) {
    const [first, last] = [candles[0][0], candles.at(-1)![0]];
    const end = endOf(last, tf);
    for (const { have, rows, boxes, moments } of this.known.values()) {
      if (have.size <= candles.length + SPARE) continue;
      for (const time of have) if (time < first || time > last) (have.delete(time), rows.delete(time));
      // Ones with a candle that is still loaded stay whole.
      for (const list of boxes) for (const [start, [, from, to]] of list) if (to < first || from > last) list.delete(start);
      for (const list of moments) for (const time of list) if (time < first || time >= end) list.delete(time);
    }
  }

  /** The newest candles that miss something, and which indicators to ask for. */
  private missing({ candles, tf }: Current) {
    const shown = this.indicators.list.filter((it) => isShown(it, tf));
    const lacking = shown.map((it) => this.known.get(it.id)!).filter(({ have }) => candles.some(([time]) => !have.has(time)));
    if (!lacking.length) return undefined;
    const misses = (i: number) => lacking.some(({ have }) => !have.has(candles[i][0]));
    let last = candles.length - 1;
    while (!misses(last)) last--;
    let first = last;
    while (first > 0 && last - first + 1 < PAGE && misses(first - 1)) first--;
    return { lacking, times: candles.slice(first, last + 1).map(([time]) => time) };
  }

  private async fill() {
    if (this.busy || this.over) return;
    this.busy = true;
    clearTimeout(this.again);
    try {
      for (let now = this.current(); now && !this.over; now = this.current()) {
        const wanted = this.missing(now);
        if (!wanted) break;
        if (!(await this.load(now, wanted.lacking, wanted.times))) {
          // Another tab moved the replay, or its answer is still on the way. That brings new candles, and with them
          // comes the next try.
          this.again = window.setTimeout(() => void this.fill(), RETRY_MS);
          break;
        }
      }
    } finally {
      this.busy = false;
    }
  }

  /** False if it should be tried again a little later. */
  private async load(now: Current, lacking: Known[], times: number[]): Promise<boolean> {
    const { signal } = this.request;
    const asks = lacking.map((known) => JSON.parse(known.asks) as object[]);
    let reply;
    try {
      reply = await getIndicators(now.symbol, now.tf, times[0], times.at(-1)!, asks.flat(), signal, now.session, now.averaged);
    } catch (e) {
      if (signal.aborted) return true;
      this.problem = (e as Error).message;
      this.onNew(Infinity);
      return false;
    }
    if (signal.aborted) return true;
    const latest = this.current();
    // It moved on meanwhile. If the values are of that time they are good, otherwise they are asked for again.
    if (now.session !== undefined && reply.now !== latest?.now) return latest?.now !== now.now;
    this.problem = undefined;
    let at = 0;
    lacking.forEach((known, i) => {
      const results = reply.results.slice(at, (at += asks[i].length));
      asks[i].forEach((ask, question) => {
        const { kind } = ask as { kind: string };
        const result = results[question];
        if (kind === "hours") for (const box of result as HoursBox[]) known.boxes[question].set(box[0], box);
        else if (kind === "moment") for (const time of result as number[]) known.moments[question].add(time);
        else (result as Row[]).forEach((row, i) => known.rows.set(reply.times[i], row));
      });
      for (const time of times) known.have.add(time);
    });
    this.onNew(times[0]);
    return true;
  }
}
