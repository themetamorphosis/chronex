import { useEffect, useState } from "react";
import { getSymbols, type SymbolInfo } from "./api";
import { Chart } from "./chart/Chart";
import { Clock } from "./toolbar/Clock";
import { SymbolButton } from "./toolbar/SymbolButton";

export function App() {
  const [symbols, setSymbols] = useState<SymbolInfo[]>([]);
  const [symbol, setSymbol] = useState<SymbolInfo>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    const request = new AbortController();
    getSymbols(request.signal)
      .then((list) => {
        setSymbols(list);
        setSymbol(list[0]);
      })
      .catch((e: Error) => {
        if (!request.signal.aborted) setProblem(e.message);
      });
    return () => request.abort();
  }, []);

  return (
    <div className="screen">
      <header className="top bar">{symbol && <SymbolButton symbols={symbols} current={symbol} onPick={setSymbol} />}</header>
      <aside className="left bar" />
      {symbol ? <Chart symbol={symbol} tf="4h" /> : <main className="chart">{problem && <p className="problem">{problem}</p>}</main>}
      <footer className="bottom bar">
        <Clock />
      </footer>
      <aside className="right bar" />
    </div>
  );
}
