import { CandlestickSeries, createChart } from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { recall, remember } from "../memory";
import { History, type Pointed, type View } from "./History";
import { LastPrice } from "./LastPrice";
import { Legend } from "./Legend";
import { CANDLES, CHART, START } from "./theme";

const SAVE_AFTER_MS = 300;

export function Chart({ view }: { view: View }) {
  const box = useRef<HTMLDivElement>(null);
  const history = useRef<History>(null);
  const [pointed, setPointed] = useState<Pointed>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    const chart = createChart(box.current!, CHART);
    const series = chart.addSeries(CandlestickSeries, CANDLES);
    const lastPrice = new LastPrice();
    series.attachPrimitive(lastPrice);

    let timer: number | undefined;
    const save = () => {
      clearTimeout(timer);
      timer = undefined;
      remember({ place: shown.whereAmI() });
    };
    const saveSoon = () => {
      clearTimeout(timer);
      timer = window.setTimeout(save, SAVE_AFTER_MS);
    };
    const saveNow = () => timer !== undefined && save();
    const events = { onPoint: setPointed, onMove: saveSoon, onProblem: setProblem };
    const shown = new History(chart, series, lastPrice, box.current!, events, recall().place ?? START);
    history.current = shown;
    window.addEventListener("pagehide", saveNow);
    return () => {
      window.removeEventListener("pagehide", saveNow);
      saveNow();
      history.current = null;
      shown.dispose();
      chart.remove();
    };
  }, []);

  useEffect(() => void history.current?.open(view), [view]);

  return (
    <main className="chart">
      <div ref={box} className="canvas" />
      {pointed && <Legend {...pointed} />}
      {problem && <p className="problem">{problem}</p>}
    </main>
  );
}
