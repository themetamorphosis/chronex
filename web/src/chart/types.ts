import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineType,
  type SeriesDefinition,
  type SeriesType,
} from "lightweight-charts";
import type { Candle } from "../api";
import type { Look } from "./look";

export type ChartType = (typeof TYPES)[number][number][0];

/** In groups, as the menu shows them. */
export const TYPES = [
  [["bars", "Bars"], ["candles", "Candles"], ["hollow", "Hollow candles"]],
  [["line", "Line"], ["markers", "Line with markers"], ["step", "Step line"]],
  [["area", "Area"], ["baseline", "Baseline"]],
  [["columns", "Columns"], ["highlow", "High-low"]],
  [["heikin", "Heikin Ashi"]],
] as const;

export const isChartType = (name: unknown): name is ChartType => TYPES.flat().some(([type]) => type === name);

interface Style {
  series: SeriesDefinition<SeriesType>;
  options: object;
  /** What the chart library draws for one candle. */
  item: (candle: Candle, previous?: Candle) => object;
}

const ohlc = ([, open, high, low, close]: Candle) => ({ open, high, low, close });
const close = (candle: Candle) => ({ value: candle[4] });
/** Rising compared with the candle before it. */
const rises = (candle: Candle, previous?: Candle) => candle[4] >= (previous ? previous[4] : candle[1]);

export function styleOf(type: ChartType, look: Look): Style {
  // The border colors stand for rising and falling where there is no body, because a body can be hollow.
  const { borderUp, borderDown, line } = look;
  switch (type) {
    case "bars":
      return { series: BarSeries, options: { upColor: borderUp, downColor: borderDown }, item: ohlc };
    case "candles":
    case "heikin":
      return {
        series: CandlestickSeries,
        options: {
          upColor: look.bodyUp,
          downColor: look.bodyDown,
          borderUpColor: borderUp,
          borderDownColor: borderDown,
          wickUpColor: look.wickUp,
          wickDownColor: look.wickDown,
        },
        item: ohlc,
      };
    case "hollow":
      // Hollow when it closes above its own open; the color says whether it closes above the previous close.
      return {
        series: CandlestickSeries,
        options: {},
        item: (candle, previous) => {
          const up = rises(candle, previous);
          const border = up ? borderUp : borderDown;
          return {
            ...ohlc(candle),
            color: candle[4] >= candle[1] ? look.background : border,
            borderColor: border,
            wickColor: up ? look.wickUp : look.wickDown,
          };
        },
      };
    case "line":
    case "markers":
    case "step":
      return {
        series: LineSeries,
        options: {
          color: line,
          lineWidth: 2,
          lineType: type === "step" ? LineType.WithSteps : LineType.Simple,
          pointMarkersVisible: type === "markers",
        },
        item: close,
      };
    case "area":
      return {
        series: AreaSeries,
        options: { lineColor: line, topColor: `${line}47`, bottomColor: `${line}00`, lineWidth: 2 },
        item: close,
      };
    case "baseline":
      return {
        series: BaselineSeries,
        options: {
          topLineColor: borderUp,
          topFillColor1: `${borderUp}47`,
          topFillColor2: `${borderUp}0d`,
          bottomLineColor: borderDown,
          bottomFillColor1: `${borderDown}0d`,
          bottomFillColor2: `${borderDown}47`,
          lineWidth: 2,
        },
        item: close,
      };
    case "columns":
      return {
        series: HistogramSeries,
        options: {},
        item: (candle, previous) => ({ ...close(candle), color: rises(candle, previous) ? borderUp : borderDown }),
      };
    case "highlow":
      return {
        series: CandlestickSeries,
        options: { upColor: line, borderUpColor: line, wickVisible: false },
        item: ([, , high, low]) => ({ open: low, high, low, close: high }),
      };
  }
}

/**
 * Averaged candles. Each one leans on the one before it, half as much every time, so where the list starts makes no
 * visible difference after some 50 candles.
 */
export function heikinAshi(candles: Candle[]): Candle[] {
  let before: Candle | undefined;
  return candles.map(([time, o, h, l, c, volume]) => {
    const open: number = before ? (before[1] + before[4]) / 2 : (o + c) / 2;
    const close = (o + h + l + c) / 4;
    return (before = [time, open, Math.max(h, open, close), Math.min(l, open, close), close, volume]);
  });
}
