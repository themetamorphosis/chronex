import { useEffect, useRef, useState } from "react";
import { getCandles, type SymbolInfo } from "../api";
import * as format from "../format";
import { statsOf } from "./stats";

interface Props {
  symbols: SymbolInfo[];
  current: SymbolInfo;
  /** While replaying: the session, whose prices are those of its time `now`. */
  session?: number;
  now?: number;
  onPick: (symbol: SymbolInfo) => void;
}

/** More than a year of trading days. */
const DAYS = 400;

const signed = (value: number | undefined, decimals: number, unit = "") => {
  if (value === undefined) return <span>—</span>;
  const text = format.price(Math.abs(value), decimals);
  return <span className={value < 0 ? "down" : "up"}>{`${value < 0 ? "\u2212" : "+"}${text}${unit}`}</span>;
};

/** The right panel: both symbols, and below them the day range and performance of the one on the chart. */
export function Watchlist({ symbols, current, session, now, onPick }: Props) {
  /** `time` is the replay time they are of. */
  const [loaded, setLoaded] = useState<{ time?: number; stats: Record<string, ReturnType<typeof statsOf>> }>({ stats: {} });
  const [problem, setProblem] = useState<string>();

  /** Loads them again, or does so later if that is already going on. */
  const refresh = useRef<() => void>(undefined);
  const latest = useRef(now);

  useEffect(() => {
    const request = new AbortController();
    let [busy, again] = [false, false];
    refresh.current = async () => {
      again = true;
      if (busy) return;
      busy = true;
      while (again && !request.signal.aborted) {
        again = false;
        try {
          const all = await Promise.all(
            symbols.map(async ({ symbol }) => {
              const { candles, now } = await getCandles(symbol, "D", { limit: DAYS }, request.signal, session);
              return { symbol, now, stats: statsOf(candles) };
            }),
          );
          // After a step back these can be too new to show.
          const time = session === undefined ? undefined : Math.max(...all.map(({ now }) => now!));
          if (time !== undefined && latest.current !== undefined && time > latest.current) continue;
          setLoaded({ time, stats: Object.fromEntries(all.map(({ symbol, stats }) => [symbol, stats])) });
          setProblem(undefined);
        } catch (e) {
          if (!request.signal.aborted) setProblem((e as Error).message);
        }
      }
      busy = false;
    };
    return () => request.abort();
  }, [symbols, session]);
  useEffect(() => {
    latest.current = now;
    refresh.current?.();
  }, [symbols, session, now]);

  // Later than the replay is now: gone at once, whenever the ones of this time come.
  const stats = loaded.time !== undefined && now !== undefined && loaded.time > now ? {} : loaded.stats;
  const shown = stats[current.symbol];
  const price = (value: number) => format.price(value, current.decimals);
  return (
    <aside className="watchlist">
      <h2>Watchlist</h2>
      {problem && <h3>{problem}</h3>}
      <div className="line head">
        <span>Symbol</span>
        <span>Last</span>
        <span>Chg</span>
        <span>Chg%</span>
      </div>
      {symbols.map((s) => {
        const its = stats[s.symbol];
        return (
          <button key={s.symbol} className={s.symbol === current.symbol ? "line active" : "line"} disabled={session !== undefined && s.symbol !== current.symbol} onClick={() => onPick(s)}>
            <b>{format.ticker(s.symbol)}</b>
            <span>{its ? format.price(its.last, s.decimals) : "—"}</span>
            {signed(its?.change, s.decimals)}
            {signed(its?.changePercent, 2, "%")}
          </button>
        );
      })}
      {shown && (
        <div className="details">
          <h2>{format.longName(current.symbol)}</h2>
          <h3>Day's range</h3>
          <div className="day-range">
            <div>
              <span>{price(shown.low)}</span>
              <span>{price(shown.high)}</span>
            </div>
            <div className="track">
              <i style={{ left: `${shown.high > shown.low ? ((shown.last - shown.low) / (shown.high - shown.low)) * 100 : 50}%` }} />
            </div>
          </div>
          <h3>Performance</h3>
          <div className="performance">
            {shown.performance.map(([period, percent]) => (
              <div key={period}>
                {signed(percent, 2, "%")}
                <small>{period}</small>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
