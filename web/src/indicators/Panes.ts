import { HistogramSeries, LineSeries, LineStyle, type IChartApi, type IPaneApi, type ISeriesApi, type LineWidth, type Time } from "lightweight-charts";
import * as format from "../format";
import type { Indicators } from "./Indicators";
import { isShown, KINDS, type Indicator } from "./kinds";
import type { Current, Values } from "./Values";

/** How high a new pane is, as a part of the chart above it. */
const HEIGHT = 0.3;

interface Pane {
  series: ISeriesApi<"Line" | "Histogram">[];
  /** The start of the last candle that was drawn. Without it nothing is. */
  drawn?: number;
}

/** Indicators with a pane of their own under the chart. Their borders can be dragged. */
export class Panes {
  private panes = new Map<number, Pane>();

  constructor(
    private readonly chart: IChartApi,
    private readonly current: () => Current | undefined,
    /** A candle's time as the chart knows it. */
    private readonly timeOf: (index: number) => Time,
    private readonly indicators: Indicators,
    private readonly values: Values,
  ) {}

  private paneOf = (id: number): IPaneApi<Time> | undefined => this.panes.get(id)?.series[0]?.getPane();

  /** After an indicator was added, changed or removed. */
  restyle() {
    const list = this.indicators.list.filter((it) => KINDS[it.kind].pane);
    for (const [id, { series }] of this.panes) {
      if (list.some((it) => it.id === id)) continue;
      // The pane goes with the last thing in it.
      for (const it of series) this.chart.removeSeries(it);
      this.panes.delete(id);
    }
    for (const it of list) {
      if (!this.panes.has(it.id)) this.add(it);
      this.style(it);
    }
    this.draw();
  }

  private add({ id, kind, height }: Indicator) {
    const { pane, plots } = KINDS[kind];
    const index = this.chart.panes().length;
    const options = { priceLineVisible: false, lastValueVisible: false };
    const series = plots.map((plot) => (plot.draw === "columns" ? this.chart.addSeries(HistogramSeries, options, index) : this.chart.addSeries(LineSeries, options, index)));
    for (const price of pane!.levels ?? [])
      series[0].createPriceLine({ price, color: "#787b86", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "" });
    this.panes.set(id, { series });
    this.paneOf(id)?.setStretchFactor(this.chart.panes()[0].getStretchFactor() * (height ?? HEIGHT));
  }

  private style({ id, kind, settings, hidden, visible }: Indicator) {
    const now = this.current();
    const { plots, pane } = KINDS[kind];
    const digits = pane!.digits ?? now?.decimals ?? 5;
    const priceFormat = { type: "custom", minMove: 10 ** -digits, formatter: (value: number) => format.price(value, digits) } as const;
    const shown = now ? isShown({ id, kind, settings, hidden, visible }, now.tf) : !hidden;
    this.panes.get(id)!.series.forEach((series, i) => {
      const { color, width } = plots[i];
      series.applyOptions({ color: rgba(settings[color] as string), visible: shown, priceFormat, crosshairMarkerVisible: false, ...(width && { lineWidth: settings[width] as LineWidth }) });
    });
  }

  /** Before the candles are replaced: old and new times together would move the chart. */
  empty() {
    for (const pane of this.panes.values()) {
      for (const series of pane.series) series.setData([]);
      pane.drawn = undefined;
    }
  }

  /** Draws the values from this candle on. Without it, all of them. */
  draw(from = -Infinity) {
    const now = this.current();
    if (!now || from === Infinity) return;
    const { candles } = now;
    for (const it of this.indicators.list) {
      const pane = this.panes.get(it.id);
      if (!pane) continue;
      this.style(it);
      // The chart can only change its last value and add new ones.
      const whole = pane.drawn === undefined || from < pane.drawn;
      const start = whole ? 0 : candles.findLastIndex(([time]) => time < from) + 1;
      const { plots } = KINDS[it.kind];
      let drawn: number | undefined;
      pane.series.forEach((series, line) => {
        const { color, below } = plots[line];
        const points = [];
        for (let i = start; i < candles.length; i++) {
          const value = this.values.row(it.id, candles[i][0])?.[line];
          if (value === null || value === undefined) continue;
          points.push({ time: this.timeOf(i), value, ...(below && { color: rgba(it.settings[value < 0 ? below : color] as string) }) });
          drawn = Math.max(drawn ?? 0, candles[i][0]);
        }
        if (whole) series.setData(points);
        else for (const point of points) series.update(point);
      });
      pane.drawn = drawn ?? (whole ? undefined : pane.drawn);
    }
  }

  /** Where each pane begins, in pixels from the top of the chart. */
  tops(): Map<number, number> {
    const panes = this.chart.panes();
    const heights = panes.map((pane) => pane.getHeight());
    const tops = new Map<number, number>();
    for (const id of this.panes.keys()) {
      const index = this.paneOf(id)?.paneIndex() ?? 0;
      // One pixel is between them.
      tops.set(id, heights.slice(0, index).reduce((sum, height) => sum + height + 1, 0));
    }
    return tops;
  }

  /** Remembers how high the panes were made. */
  saveHeights() {
    const main = this.chart.panes()[0].getStretchFactor();
    for (const it of this.indicators.list) {
      const pane = this.paneOf(it.id);
      const height = pane && pane.getStretchFactor() / main;
      if (height && Math.abs(height - (it.height ?? HEIGHT)) > 1e-6) this.indicators.change(it.id, { height });
    }
  }
}

/** The chart library doesn't know colors with their opacity at the end. */
const rgba = (color: string) => {
  const [r, g, b, a] = [1, 3, 5, 7].map((i) => parseInt(color.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${a / 255})`;
};
