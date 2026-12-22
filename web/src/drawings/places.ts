import type { Candle } from "../api";
import { endOf } from "../zones";
import { numberAt, startAt } from "./calendar";

/** What the chart has right now. */
export interface Loaded {
  symbol: string;
  tf: string;
  /** The replay session. */
  session?: number;
  /** The replay time. */
  now?: number;
  /** Oldest first, never empty. */
  candles: Candle[];
  /** The start of the newest candle there is, which may not be loaded. */
  newest: number;
}

/** For each time how many candles start at or before it, and while the market is closed a part more: see `exactly`. */
type Count = (loaded: Loaded, times: number[]) => Promise<number[]>;

const RETRY_MS = 2000;

/** Turns times into places among the loaded candles and back. Place 0 is the first one, 2.5 is between two. */
export class Places {
  private key = "";
  /** Counted by the server, for times that aren't loaded. */
  private counts = new Map<number, number>();
  /** A loaded candle with its count, to compare the others with. It stays near the middle, so it stays loaded. */
  private anchor?: { time: number; count: number };
  private wanted = new Set<number>();
  private asking = false;

  constructor(
    private readonly loaded: () => Loaded | undefined,
    private readonly count: Count,
    /** Places have become more exact. */
    private readonly changed: () => void,
  ) {}

  placeOf(time: number): number {
    const now = this.loaded();
    if (!now) return 0;
    const { candles, newest, tf, symbol } = now;
    const last = candles.length - 1;
    const number = (time: number) => numberAt(time, tf, symbol);
    if (time >= endOf(newest, tf)) {
      const place = candles[last][0] === newest ? last : this.placeOf(newest);
      return place + Math.max(number(time) - number(newest), 0.5);
    }
    if (time >= candles[0][0] && (candles[last][0] === newest || time < endOf(candles[last][0], tf))) return inside(now, time);
    const exact = this.counted(now, time);
    if (exact !== undefined) return exact;
    // Near enough until the server has answered. Holidays and minutes without a price are missing in it.
    return time < candles[0][0] ? number(time) - number(candles[0][0]) : last + number(time) - number(candles[last][0]);
  }

  timeAt(place: number): number {
    const { candles, tf, symbol } = this.loaded()!;
    const last = candles.length - 1;
    if (place < 0) return startAt(numberAt(candles[0][0], tf, symbol) + place, tf, symbol);
    if (place > last) return startAt(numberAt(candles[last][0], tf, symbol) + place - last, tf, symbol);
    const before = candles[Math.floor(place)][0];
    if (Number.isInteger(place)) return before;
    const [end, next] = [endOf(before, tf), candles[Math.floor(place) + 1][0]];
    return next > end ? Math.round(end + (place - Math.floor(place)) * (next - end)) : candles[Math.round(place)][0];
  }

  /** The same moment inside a candle that is `by` candles later, so a moved line keeps its form on shorter timeframes. */
  shift(time: number, by: number): number {
    const now = this.loaded();
    if (!now || by === 0) return time;
    const { candles, newest, tf, symbol } = now;
    const last = candles.length - 1;
    const place = this.placeOf(time);
    const near = place >= 0 && (place <= last || candles[last][0] === newest);
    // Far away only the difference counts. The exact place could be another candle there.
    const number = numberAt(time, tf, symbol);
    const at = (by: number) => (near ? this.timeAt(place + by) : startAt(number + by, tf, symbol));
    const start = at(by);
    if (!Number.isInteger(near ? place + by : number + by)) return start;
    const into = Math.max(time - at(0), 0);
    return Math.max(Math.min(start + into, endOf(start, tf) - 1), start);
  }

  /** Like `placeOf`, but also where inside its candle a time is, which counts from the candle's left edge. */
  exactPlaceOf(time: number): number {
    const place = this.placeOf(time);
    const now = this.loaded();
    if (!now || !Number.isInteger(place)) return place;
    const start = this.timeAt(place);
    return place - 0.5 + Math.min(Math.max((time - start) / (endOf(start, now.tf) - start), 0), 1);
  }

  exactTimeAt(place: number): number {
    const candle = Math.round(place);
    const start = this.timeAt(candle);
    const end = endOf(start, this.loaded()!.tf);
    return Math.min(Math.round(start + (place - candle + 0.5) * (end - start)), end - 1);
  }

  private counted(now: Loaded, time: number): number | undefined {
    const { symbol, tf, session, candles } = now;
    const key = `${symbol} ${tf} ${session}`;
    if (key !== this.key) {
      this.key = key;
      this.counts.clear();
      this.anchor = undefined;
      this.wanted.clear();
    }
    const middle = candles.length >> 1;
    const at = this.anchor ? find(candles, this.anchor.time) : -1;
    if (at >= 0 && candles[at][0] === this.anchor!.time) {
      this.anchor = { time: candles[middle][0], count: this.anchor!.count + middle - at };
      const count = this.counts.get(time);
      if (count !== undefined) return middle + count - this.anchor.count;
    } else {
      this.anchor = undefined;
    }
    this.wanted.add(time);
    void this.ask();
    return undefined;
  }

  private async ask() {
    if (this.asking) return;
    this.asking = true;
    // Everything that is drawn at once is asked at once.
    await Promise.resolve();
    const { key } = this;
    const now = this.loaded();
    const times = [...this.wanted].slice(0, 900);
    try {
      if (!now || !times.length) return;
      const middle = now.candles[now.candles.length >> 1][0];
      const [count, ...counts] = await this.count(now, [middle, ...times]);
      if (key !== this.key) return;
      times.forEach((time, i) => {
        this.counts.set(time, counts[i]);
        this.wanted.delete(time);
      });
      this.anchor = { time: middle, count };
    } catch {
      // The chart itself tells when the server can't be reached.
      await new Promise((done) => setTimeout(done, RETRY_MS));
    } finally {
      this.asking = false;
      this.changed();
    }
  }
}

/** The last candle that starts at or before this time. */
function find(candles: Candle[], time: number) {
  let [from, to] = [0, candles.length];
  while (from < to) {
    const middle = (from + to) >> 1;
    if (candles[middle][0] <= time) from = middle + 1;
    else to = middle;
  }
  return from - 1;
}

/** Of the loaded candle that began last by then. */
export const startOf = (candles: Candle[], time: number): number | undefined => candles[find(candles, time)]?.[0];

function inside({ candles, tf }: Loaded, time: number) {
  const place = find(candles, time);
  return place + (place === candles.length - 1 ? 0 : between(candles[place][0], candles[place + 1][0], tf, time));
}

/** How far this time is on the way from the end of one candle to the start of the next. Inside a candle it's 0. */
function between(start: number, next: number, tf: string, time: number) {
  const end = endOf(start, tf);
  return time < end || next <= end ? 0 : (time - end) / (next - end);
}

/** The server's counts, made as exact as places among loaded candles are. `around` has the candle before and after. */
export const exactly = (counts: number[], around: [start: number | null, next: number | null][], tf: string, times: number[]) =>
  counts.map((count, i) => {
    const [start, next] = around[i];
    return start === null || next === null ? count : count + between(start, next, tf, times[i]);
  });
