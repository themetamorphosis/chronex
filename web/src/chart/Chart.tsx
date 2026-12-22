import { CandlestickSeries, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { getCandles, type Candle, type SymbolInfo } from "../api";
import * as format from "../format";
import { LastPrice } from "./LastPrice";
import { Legend } from "./Legend";
import { CANDLES, CHART } from "./theme";

interface Parts {
  chart: IChartApi;
  series: ISeriesApi<"Candlestick">;
  lastPrice: LastPrice;
}

/** What is on screen now. It changes only once the new candles have arrived. */
interface Shown {
  symbol: SymbolInfo;
  candles: Candle[];
}

export function Chart({ symbol, tf }: { symbol: SymbolInfo; tf: string }) {
  const box = useRef<HTMLDivElement>(null);
  const parts = useRef<Parts>(null);
  const [shown, setShown] = useState<Shown>();
  const [pointed, setPointed] = useState<number>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    const chart = createChart(box.current!, {
      ...CHART,
      localization: { locale: "en-US", timeFormatter: (time: UTCTimestamp) => format.crosshairTime(time) },
    });
    const series = chart.addSeries(CandlestickSeries, CANDLES);
    const lastPrice = new LastPrice();
    series.attachPrimitive(lastPrice);
    chart.subscribeCrosshairMove((at) => setPointed(at.point && at.logical !== undefined ? at.logical : undefined));
    parts.current = { chart, series, lastPrice };
    return () => {
      parts.current = null;
      chart.remove();
    };
  }, []);

  useEffect(() => {
    const request = new AbortController();
    getCandles(symbol.symbol, tf, request.signal)
      .then((candles) => {
        if (request.signal.aborted || !parts.current) return;
        const { chart, series, lastPrice } = parts.current;
        const text = (value: number) => format.price(value, symbol.decimals);
        series.applyOptions({ priceFormat: { type: "custom", minMove: 10 ** -symbol.decimals, formatter: text } });
        series.setData(
          candles.map(([time, open, high, low, close]) => ({ time: format.shifted(time) as UTCTimestamp, open, high, low, close })),
        );
        const last = candles.at(-1);
        if (last) lastPrice.set(format.ticker(symbol.symbol), last[4], text(last[4]));
        chart.priceScale("right").setAutoScale(true);
        chart.timeScale().resetTimeScale();
        setShown({ symbol, candles });
        setProblem(undefined);
      })
      .catch((e: Error) => {
        if (!request.signal.aborted) setProblem(e.message);
      });
    return () => request.abort();
  }, [symbol, tf]);

  return (
    <main className="chart">
      <div ref={box} className="canvas" />
      {shown && <Legend {...shown} tf={tf} index={pointed} />}
      {problem && <p className="problem">{problem}</p>}
    </main>
  );
}
