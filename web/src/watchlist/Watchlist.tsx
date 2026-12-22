import { useEffect, useState } from "react";
import { getCandles, type SymbolInfo } from "../api";
import * as format from "../format";
import { statsOf } from "./stats";

interface Props {
  symbols: SymbolInfo[];
  current: SymbolInfo;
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
export function Watchlist({ symbols, current, onPick }: Props) {
  const [stats, setStats] = useState<Record<string, ReturnType<typeof statsOf>>>({});
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    const request = new AbortController();
    Promise.all(
      symbols.map(async ({ symbol }) => {
        const { candles } = await getCandles(symbol, "D", { limit: DAYS }, request.signal);
        return [symbol, statsOf(candles)] as const;
      }),
    )
      .then((all) => setStats(Object.fromEntries(all)))
      .catch((e: Error) => {
        if (!request.signal.aborted) setProblem(e.message);
      });
    return () => request.abort();
  }, [symbols]);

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
          <button key={s.symbol} className={s.symbol === current.symbol ? "line active" : "line"} onClick={() => onPick(s)}>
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
