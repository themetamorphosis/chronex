import { ColorType, CrosshairMode, LineStyle, type CandlestickSeriesPartialOptions, type ChartOptions, type DeepPartial } from "lightweight-charts";

/** "My setup", SPEC.md 1.1. The bars' colors are in style.css. */
export const BACKGROUND = "#f4f4f4";
export const AXIS_TEXT = "#0f0f0f";
export const FONT = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';

const crosshairLine = { color: "#9c9c9c", width: 1, style: LineStyle.LargeDashed, labelBackgroundColor: "#000000" } as const;

export const CHART: DeepPartial<ChartOptions> = {
  autoSize: true,
  layout: {
    background: { type: ColorType.Solid, color: BACKGROUND },
    textColor: AXIS_TEXT,
    fontFamily: FONT,
    fontSize: 12,
  },
  grid: { vertLines: { visible: false }, horzLines: { visible: false } },
  crosshair: { mode: CrosshairMode.Normal, vertLine: crosshairLine, horzLine: crosshairLine },
  rightPriceScale: { borderVisible: false, minimumWidth: 61 },
  timeScale: {
    borderVisible: false,
    timeVisible: true,
    minimumHeight: 28,
    allowBoldLabels: false,
    barSpacing: 3.83,
    rightOffset: 20, // leaves room for the symbol name beside the last price
    rightBarStaysOnScroll: true,
  },
};

export const CANDLES: CandlestickSeriesPartialOptions = {
  upColor: BACKGROUND,
  borderUpColor: "#787878",
  wickUpColor: "#5f5f5f",
  downColor: "#414141",
  borderDownColor: "#414141",
  wickDownColor: "#555555",
  priceLineVisible: false,
  lastValueVisible: false,
};
