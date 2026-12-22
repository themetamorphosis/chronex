import type { AutoscaleInfo, IPrimitivePaneView, ISeriesPrimitive, Logical, SeriesAttachedParameter, Time } from "lightweight-charts";
import type { Indicators } from "./Indicators";
import { isShown, KINDS, shapesOf, type Dash, type Indicator, type Plot } from "./kinds";
import type { Current, Values } from "./Values";

const DASH: Record<Dash, (width: number) => number[]> = {
  solid: () => [],
  dashed: (width) => [5 + width, 4 + width],
  dotted: (width) => [width, 2 + width],
};

/** Where the candles are on screen. */
interface Screen {
  now: Current;
  x: (index: number) => number;
  y: (price: number) => number | null;
  /** The first and last candle to draw. */
  from: number;
  to: number;
  height: number;
}

/** Indicators that lie over the candles: lines at prices, and the boxes and lines of the timings behind them. */
export class Overlay implements ISeriesPrimitive<Time> {
  private chart?: SeriesAttachedParameter<Time>;

  constructor(
    private readonly current: () => Current | undefined,
    private readonly indicators: Indicators,
    private readonly values: Values,
    /** Whenever the chart draws itself, for what has to follow its size. */
    private readonly onDraw: () => void,
  ) {}

  attached(chart: SeriesAttachedParameter<Time>) {
    this.chart = chart;
  }

  detached() {
    this.chart = undefined;
  }

  repaint = () => this.chart?.requestUpdate();

  private shown = (tf: string) => this.indicators.list.filter((it) => !KINDS[it.kind].pane && isShown(it, tf));

  private screen(width: number, height: number): Screen | undefined {
    const now = this.current();
    if (!now || !this.chart) return undefined;
    const { chart, series } = this.chart;
    const scale = chart.timeScale();
    const range = scale.getVisibleLogicalRange();
    const [first, second] = [0, 1].map((i) => scale.logicalToCoordinate(i as Logical));
    if (!range || first === null || second === null || width <= 0) return undefined;
    return {
      now,
      x: (index) => first + index * (second - first),
      y: (price) => series.priceToCoordinate(price),
      from: Math.max(Math.floor(range.from) - 1, 0),
      to: Math.min(Math.ceil(range.to) + 1, now.candles.length - 1),
      height,
    };
  }

  /** Lines at prices take part in what fits on the price axis, as candles do. */
  autoscaleInfo(from: Logical, to: Logical): AutoscaleInfo | null {
    const now = this.current();
    if (!now) return null;
    let [minValue, maxValue] = [Infinity, -Infinity];
    const last = Math.min(Math.ceil(to), now.candles.length - 1);
    for (const { id, kind, settings } of this.shown(now.tf)) {
      const plots = KINDS[kind].plots.map((plot) => !plot.show || settings[plot.show]);
      if (!plots.length) continue;
      for (let i = Math.max(Math.floor(from), 0); i <= last; i++) {
        this.values.row(id, now.candles[i][0])?.forEach((value, line) => {
          if (value === null || !plots[line]) return;
          minValue = Math.min(minValue, value);
          maxValue = Math.max(maxValue, value);
        });
      }
    }
    return minValue <= maxValue ? { priceRange: { minValue, maxValue } } : null;
  }

  private drawTimings(context: CanvasRenderingContext2D, screen: Screen, { id, settings }: Indicator) {
    const { x, y, from, to, height } = screen;
    const { candles } = screen.now;
    const { boxes, lines } = shapesOf(settings);
    const [oldest, newest] = [candles[0][0], candles.at(-1)![0]];
    this.values.boxes(id).forEach((list, question) => {
      const look = boxes[question];
      if (!look) return;
      for (const [, first, last, high, low] of list.values()) {
        // One that isn't loaded to its end could have prices from after the last candle.
        if (last < oldest || last > newest) continue;
        const [left, right] = [indexOf(candles, first), indexOf(candles, last)];
        if (right < from || left > to) continue;
        const [top, bottom] = [y(high), y(low)];
        if (top === null || bottom === null) continue;
        const [x1, x2] = [Math.round(x(left)), Math.round(x(right))];
        const [y1, y2] = [Math.min(top, bottom), Math.max(top, bottom)].map(Math.round);
        // A box of one candle still has a width.
        const [w, h] = [Math.max(x2 - x1, 1), Math.max(y2 - y1, 1)];
        if (look.fill) {
          context.fillStyle = look.fill;
          context.fillRect(x1, y1, w, h);
        }
        if (look.outline) {
          context.strokeStyle = look.outline;
          context.lineWidth = look.width;
          context.setLineDash([]);
          const half = (look.width % 2) / 2;
          context.strokeRect(x1 + half, y1 + half, w, h);
        }
      }
    });
    const taken = new Set<number>();
    this.values.moments(id).forEach((times, question) => {
      const look = lines[question - boxes.length];
      if (!look) return;
      context.strokeStyle = look.color;
      context.lineWidth = look.width;
      context.setLineDash(DASH[look.dash](look.width));
      for (const time of times) {
        if (time < oldest || time > newest) continue;
        const index = indexOf(candles, time);
        // On long candles two of them can be in the same one.
        if (index < from || index > to || taken.has(index)) continue;
        taken.add(index);
        const at = Math.round(x(index)) + (look.width % 2) / 2;
        context.beginPath();
        context.moveTo(at, 0);
        context.lineTo(at, height);
        context.stroke();
      }
    });
    context.setLineDash([]);
  }

  private drawLine(context: CanvasRenderingContext2D, screen: Screen, { id, settings }: Indicator, plot: Plot, line: number) {
    if (plot.show && !settings[plot.show]) return;
    const { now, x, y, from, to } = screen;
    context.strokeStyle = settings[plot.color] as string;
    context.lineWidth = settings[plot.width!] as number;
    context.lineJoin = "round";
    context.beginPath();
    const half = plot.draw === "steps" ? (x(1) - x(0)) / 2 : 0;
    let last: number | null | undefined;
    for (let i = from; i <= to; i++) {
      const value = this.values.row(id, now.candles[i][0])?.[line];
      const height = value === null || value === undefined ? null : y(value);
      if (height !== null) {
        if (plot.draw === "steps") {
          // On whole pixels, because a level is a straight line.
          const level = Math.round(height) + 0.5;
          if (last !== value) context.moveTo(x(i) - half, level);
          context.lineTo(x(i) + half, level);
        } else if (last === null || last === undefined) context.moveTo(x(i), height);
        else context.lineTo(x(i), height);
      }
      last = height === null ? null : value;
    }
    context.stroke();
  }

  private view(zOrder: "bottom" | "normal", draw: (context: CanvasRenderingContext2D, screen: Screen) => void): IPrimitivePaneView {
    return {
      zOrder: () => zOrder,
      renderer: () => ({
        draw: (target) =>
          target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            const screen = this.screen(mediaSize.width, mediaSize.height);
            if (screen) draw(context, screen);
          }),
      }),
    };
  }

  private readonly views = [
    this.view("bottom", (context, screen) => {
      this.onDraw();
      for (const it of this.shown(screen.now.tf)) if (it.kind === "timings") this.drawTimings(context, screen, it);
    }),
    this.view("normal", (context, screen) => {
      for (const it of this.shown(screen.now.tf)) KINDS[it.kind].plots.forEach((plot, line) => this.drawLine(context, screen, it, plot, line));
    }),
  ];
  paneViews = () => this.views;
}

/** The candle that starts at this time. Before the first one it's the first. */
function indexOf(candles: Current["candles"], time: number) {
  let [from, to] = [0, candles.length - 1];
  while (from < to) {
    const middle = (from + to + 1) >> 1;
    if (candles[middle][0] <= time) from = middle;
    else to = middle - 1;
  }
  return from;
}
