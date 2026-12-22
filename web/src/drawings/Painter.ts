import type { IPrimitivePaneView, ISeriesPrimitive, ISeriesPrimitiveAxisView, Logical, SeriesAttachedParameter, Time } from "lightweight-charts";
import { getPlaces } from "../api";
import type { Drawings } from "./Drawings";
import { clip, direction, distance } from "./geometry";
import { inkOf, textOn, type Drawing, type Pixel, type Point, type Style } from "./model";
import { PARTS, priceOf, type Part } from "./moment";
import { Places, type Loaded } from "./places";
import { toolOf } from "./tools";

const BLUE = "#2962ff";
/** How close the mouse must be, in pixels. */
const REACH = 6;
const HANDLE_REACH = 9;
const HANDLE = 5;
/** How close the weak magnet needs a price to be. */
const WEAK = 16;
const DASHED: Record<Style["dash"], (width: number) => number[]> = {
  solid: () => [],
  dashed: (width) => [5 + width, 4 + width],
  dotted: (width) => [width, 2 + width],
};

/** What the chart tells about its candles. */
export interface Shown extends Loaded {
  decimals: number;
  background: string;
  /** Whether the candles are averaged. Then what is drawn isn't what really happened. */
  averaged: boolean;
}

/** Where a point was snapped to. */
export interface Snap {
  start: number;
  part: Part;
}

/** Draws the drawings on the chart, and knows what is where. */
export class Painter implements ISeriesPrimitive<Time> {
  /** With a tool, before the first click: where the first point would be. */
  hover?: Point;
  /** Only of points that lie exactly on a price of a candle. */
  readonly snaps = new WeakMap<Point, Snap>();
  readonly places: Places;
  private chart?: SeriesAttachedParameter<Time>;
  private labels: ISeriesPrimitiveAxisView[] = [];

  constructor(
    readonly shown: () => Shown | undefined,
    private readonly drawings: Drawings,
    private readonly text: (price: number) => string,
  ) {
    const count = ({ symbol, tf, session }: Loaded, times: number[]) => getPlaces(symbol, tf, times, session);
    this.places = new Places(shown, count, () => this.repaint());
  }

  attached(chart: SeriesAttachedParameter<Time>) {
    this.chart = chart;
  }

  detached() {
    this.chart = undefined;
  }

  repaint() {
    this.labels = this.visible().flatMap((drawing) => (toolOf(drawing.tool)?.label ? [this.label(drawing)] : []));
    this.chart?.requestUpdate();
  }

  private label({ points: [{ price }], style }: Drawing): ISeriesPrimitiveAxisView {
    const ink = () => inkOf(style, this.shown()?.background ?? "#ffffff");
    return {
      coordinate: () => this.y(price) ?? -100,
      text: () => this.text(price),
      textColor: () => textOn(ink()),
      backColor: ink,
      visible: () => this.y(price) !== null,
      tickVisible: () => false,
    };
  }

  /** While another symbol is loading, the old candles are still on screen. */
  private visible = () => (this.shown()?.symbol === this.drawings.symbol ? this.drawings.visible : []);
  private y = (price: number) => this.chart?.series.priceToCoordinate(price) ?? null;

  private x(place: number) {
    const scale = this.chart!.chart.timeScale();
    // The chart only knows whole places.
    const [first, second] = [0, 1].map((i) => scale.logicalToCoordinate(i as Logical) ?? 0);
    return first + place * (second - first);
  }

  area() {
    const chart = this.chart?.chart;
    return { width: chart?.timeScale().width() ?? 0, height: chart?.paneSize().height ?? 0 };
  }

  pixelOf({ time, price }: Point): Pixel | undefined {
    const y = this.y(price);
    return y === null ? undefined : { x: this.x(this.places.placeOf(time)), y };
  }

  /** The candle at x, also where there are none. */
  placeAt = (x: number) => this.chart?.chart.timeScale().coordinateToLogical(x) ?? undefined;

  priceAt(y: number) {
    const price = this.chart?.series.coordinateToPrice(y);
    const decimals = this.shown()?.decimals;
    if (price === null || price === undefined || decimals === undefined) return undefined;
    return Math.max(Number(price.toFixed(decimals)), 10 ** -decimals);
  }

  /** The point under the mouse. `from` holds it at 45 degrees seen from there. */
  pointAt({ x, y }: Pixel, magnet?: "weak" | "strong", from?: Point): Point | undefined {
    const place = this.placeAt(x);
    if (place === undefined || !this.shown()) return undefined;
    const start = from && this.pixelOf(from);
    if (start) {
      const [right, down] = direction(start, { x, y });
      if (right === 0) return point(from.time, this.priceAt(y));
      const time = this.places.timeAt(place);
      if (down === 0) return { time, price: from.price };
      return point(time, this.priceAt(start.y + down * Math.abs(this.x(place) - start.x)));
    }
    return (magnet && this.snap(place, y, magnet)) || point(this.places.timeAt(place), this.priceAt(y));
  }

  private snap(place: number, y: number, magnet: "weak" | "strong") {
    const { candles, averaged } = this.shown()!;
    const candle = candles[place];
    if (!candle) return undefined;
    const drawn = averaged ? (this.chart!.series.dataByIndex(place) as Record<Part, number> | null) : undefined;
    const prices = PARTS.map((part) => ({ part, price: drawn?.[part] ?? priceOf(candle, part) }));
    const far = ({ price }: { price: number }) => Math.abs((this.y(price) ?? Infinity) - y);
    // Between equal ones the high and low count, because those are what people draw from.
    const [near] = prices.sort((a, b) => far(a) - far(b) || rank(a.part) - rank(b.part));
    if (magnet === "weak" && far(near) > WEAK) return undefined;
    const found = { time: candle[0], price: near.price };
    if (near.price === priceOf(candle, near.part)) this.snaps.set(found, { start: candle[0], part: near.part });
    return found;
  }

  private linesOf(drawing: Drawing) {
    const points = drawing.points.map((p) => this.pixelOf(p));
    if (points.includes(undefined)) return undefined;
    const pixels = points as Pixel[];
    return { pixels, lines: toolOf(drawing.tool)?.lines(pixels, this.area()) ?? [] };
  }

  /** What a click here takes hold of. The front one wins, and the handles of the selected one before all. */
  hit(at: Pixel): { drawing: Drawing; handle?: number } | undefined {
    if (!this.chart) return undefined;
    const { current } = this.drawings;
    const visible = this.visible();
    if (current && visible.includes(current)) {
      const far = this.linesOf(current)?.pixels.map((p) => Math.hypot(p.x - at.x, p.y - at.y)) ?? [];
      const nearest = Math.min(...far);
      if (nearest <= HANDLE_REACH) return { drawing: current, handle: far.indexOf(nearest) };
    }
    const drawing = visible.findLast((d) => this.linesOf(d)?.lines.some((line) => distance(at, line) <= REACH + d.style.width / 2));
    return drawing && { drawing };
  }

  hitTest(x: number, y: number) {
    if (this.drawings.tool) return null;
    const found = this.hit({ x, y });
    return found ? { externalId: found.drawing.id, zOrder: "top" as const, cursorStyle: "pointer" } : null;
  }

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => ({
      draw: (target) =>
        target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
          const background = this.shown()?.background ?? "#ffffff";
          for (const drawing of this.visible()) {
            const { id, style } = drawing;
            const found = this.linesOf(drawing);
            if (!found) continue;
            context.strokeStyle = inkOf(style, background);
            context.lineWidth = style.width;
            context.setLineDash(DASHED[style.dash](style.width));
            for (const [from, to] of found.lines) {
              const start = sharp(from, style.width);
              const part = clip([start, sharp(to, style.width)], width, height);
              if (!part) continue;
              // The dashes stay in place while the chart scrolls.
              context.lineDashOffset = Math.hypot(part[0].x - start.x, part[0].y - start.y);
              context.beginPath();
              context.moveTo(part[0].x, part[0].y);
              context.lineTo(part[1].x, part[1].y);
              context.stroke();
            }
            context.setLineDash([]);
            if (id === this.drawings.selected || id === this.drawings.draft?.id) found.pixels.forEach((p) => this.handle(context, p, background));
          }
          const hover = this.drawings.tool && !this.drawings.draft && this.hover && this.pixelOf(this.hover);
          if (hover) this.handle(context, hover, background);
        }),
    }),
  };

  private handle(context: CanvasRenderingContext2D, at: Pixel, background: string) {
    const { x, y } = sharp(at, 1);
    context.beginPath();
    context.arc(x, y, HANDLE, 0, 2 * Math.PI);
    context.fillStyle = background;
    context.fill();
    context.strokeStyle = BLUE;
    context.lineWidth = 1.5;
    context.stroke();
  }

  private readonly views = [this.view];
  paneViews = () => this.views;
  priceAxisViews = () => this.labels;
}

const rank = (part: Part) => (part === "high" || part === "low" ? 0 : 1);
const point = (time: number, price: number | undefined) => (price === undefined ? undefined : { time, price });
/** The middle of a pixel, where the chart draws its wicks. Even widths fall between two. */
const sharp = ({ x, y }: Pixel, width: number) => ({ x: Math.round(x) + 0.5, y: Math.round(y) + (width % 2) / 2 });
