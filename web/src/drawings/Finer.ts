import { getCandles, type Candle } from "../api";
import { endOf } from "../zones";
import { startOf, type Loaded } from "./places";

const RETRY_MS = 2000;
/** So many beginnings are remembered. */
const MOST = 200;

/** The prices from a moment inside a candle to its end, for what begins there and not where the candle does. */
export class Finer {
  private kept = new Map<string, { candles: Candle[]; asOf: number }>();
  private asking = false;

  constructor(
    private readonly loaded: () => Loaded | undefined,
    /** There are more of them. */
    private readonly changed: () => void,
  ) {}

  /** Minutes up to the end of the trading day, and then days. */
  since(time: number): Candle[] | undefined {
    const now = this.loaded();
    const start = now && startOf(now.candles, time);
    if (!now || start === undefined) return undefined;
    const end = endOf(start, now.tf);
    if (time >= end) return [];
    const key = `${now.symbol} ${now.tf} ${now.session} ${time}`;
    const asOf = Math.min(now.now ?? Infinity, end);
    const known = this.kept.get(key);
    if (known?.asOf !== asOf) void this.ask(key, now, time, end);
    // A little old is good enough until the rest is here, but never from later than the replay.
    return known && known.asOf <= asOf ? known.candles : undefined;
  }

  private async ask(key: string, { symbol, session, now }: Loaded, time: number, end: number) {
    if (this.asking) return;
    this.asking = true;
    const { signal } = new AbortController();
    const evening = endOf(time, "D");
    try {
      const minutes = await getCandles(symbol, "1m", { before: Math.min(end, evening), limit: 1440 }, signal, session);
      const days = end > evening ? await getCandles(symbol, "D", { before: end, limit: 400 }, signal, session) : undefined;
      const candles = [...minutes.candles.filter(([start]) => start + 60 > time), ...(days?.candles.filter(([start]) => start >= evening) ?? [])];
      const asOf = Math.max(minutes.now ?? Infinity, days?.now ?? 0);
      if (this.kept.size >= MOST) this.kept.clear();
      this.kept.set(key, { candles, asOf: Math.min(asOf, end) });
      // Another tab moved the replay. This one follows soon.
      if (now !== undefined && asOf !== now) await wait();
    } catch {
      // The chart itself tells when the server can't be reached.
      await wait();
    } finally {
      this.asking = false;
      this.changed();
    }
  }
}

const wait = () => new Promise((done) => setTimeout(done, RETRY_MS));
