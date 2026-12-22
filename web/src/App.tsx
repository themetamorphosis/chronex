import { useCallback, useEffect, useState } from "react";
import { getSymbols, type SymbolInfo } from "./api";
import { Chart } from "./chart/Chart";
import type { View } from "./chart/History";
import { FAVORITES } from "./intervals";
import { recall, remember } from "./memory";
import { Clock } from "./toolbar/Clock";
import { IntervalBox } from "./toolbar/IntervalBox";
import { Intervals } from "./toolbar/Intervals";
import { SymbolButton } from "./toolbar/SymbolButton";

export function App() {
  const [symbols, setSymbols] = useState<SymbolInfo[]>([]);
  // A new object for every choice, so choosing the same one again tries again after a problem.
  const [view, setView] = useState<View>();
  const [favorites, setFavorites] = useState(() => recall().favorites ?? FAVORITES);
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    const request = new AbortController();
    getSymbols(request.signal)
      .then((list) => {
        const { symbol, tf = "4h" } = recall();
        setSymbols(list);
        setView({ symbol: list.find((s) => s.symbol === symbol) ?? list[0], tf });
      })
      .catch((e: Error) => {
        if (!request.signal.aborted) setProblem(e.message);
      });
    return () => request.abort();
  }, []);

  const pickSymbol = (symbol: SymbolInfo) => {
    remember({ symbol: symbol.symbol });
    setView((old) => old && { ...old, symbol });
  };
  const pickInterval = useCallback((tf: string) => {
    remember({ tf });
    setView((old) => old && { ...old, tf });
  }, []);
  const changeFavorites = (list: string[]) => {
    remember({ favorites: list });
    setFavorites(list);
  };

  return (
    <div className="screen">
      <header className="top bar">
        {view && (
          <>
            <SymbolButton symbols={symbols} current={view.symbol} onPick={pickSymbol} />
            <Intervals current={view.tf} favorites={favorites} onPick={pickInterval} onFavorites={changeFavorites} />
          </>
        )}
      </header>
      <aside className="left bar" />
      {view ? <Chart view={view} /> : <main className="chart">{problem && <p className="problem">{problem}</p>}</main>}
      {view && <IntervalBox onPick={pickInterval} />}
      <footer className="bottom bar">
        <Clock />
      </footer>
      <aside className="right bar" />
    </div>
  );
}
