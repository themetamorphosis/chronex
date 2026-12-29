import type { IPrimitivePaneView, ISeriesPrimitive, ISeriesPrimitiveAxisView, Logical, SeriesAttachedParameter, Time } from "lightweight-charts";
import { getPlaces } from "../api";
import type { Drawings } from "./Drawings";
import { clip, direction, distance } from "./geometry";
import { FONT } from "../chart/look";
import { inkOf, textOn, type Area, type Box, type Drawing, type Handle, type Label, type Market, type Note, type Pixel, type Point, type Style, type Tool } from "./model";
import { boxOf, drawLabel, drawPin, onLabel, onPin } from "./labels";
import { Finer } from "./Finer";
import { PARTS, priceOf, type Part, type Snap } from "./moment";
import { exactly, Places, type Loaded } from "./places";
import { lineLabel } from "./annotations";
import { label as intervalLabel, length as intervalLength } from "../intervals";
import { rectangleLabel } from "./tools/rectangle";
import { styleOf, toolOf } from "./tools";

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
export interface Shown extends Loaded, Omit<Market, "placeOf"> {
  background: string;
  /** Whether the candles are averaged. Then what is drawn isn't what really happened. */
  averaged: boolean;
}

/** Draws the drawings on the chart, and knows what is where. */
export class Painter implements ISeriesPrimitive<Time> {
  /** Which point of a new drawing follows the mouse. Those before it are placed. */
  placing = 0;
  editor?: { id: string; place: (label: Label) => void };
  private preview?: Pick<Drawing, "id" | "style"> & { points?: readonly Point[] };

  previewStyle(id: string, style?: Style, points?: readonly Point[]) {
    this.preview = style && { id, style, points };
    this.repaint();
  }
  /** Only of points that lie exactly on a price of a candle. */
  readonly snaps = new WeakMap<Point, Snap>();
  readonly places: Places;
  private readonly finer: Finer;
  private chart?: SeriesAttachedParameter<Time>;
  private labels: ISeriesPrimitiveAxisView[] = [];
  /** The drawing under the mouse. */
  private over?: string;
  private timeLabels: ISeriesPrimitiveAxisView[] = [];

  constructor(
    readonly shown: () => Shown | undefined,
    private readonly drawings: Drawings,
    private readonly text: (price: number) => string,
    private readonly when: (time: number) => string,
  ) {
    const count = async ({ symbol, tf, session }: Loaded, times: number[]) => {
      const { places, around } = await getPlaces(symbol, tf, times, session);
      return exactly(places, around, tf, times);
    };
    this.places = new Places(shown, count, () => this.repaint());
    this.finer = new Finer(shown, () => this.repaint());
  }

  attached(chart: SeriesAttachedParameter<Time>) {
    this.chart = chart;
  }

  detached() {
    this.chart = undefined;
  }

  repaint() {
    this.labels = this.visible().flatMap((drawing) => {
      const style = styleOf(drawing);
      return (toolOf(drawing.tool)?.labels?.(drawing.points, style) ?? []).map(({ price, color }) => this.label(price, color ? { ...style, color } : style));
    });
    this.timeLabels = this.visible().flatMap((drawing) =>
      (toolOf(drawing.tool)?.times?.(drawing.points) ?? []).map((time) => this.timeLabel(time, styleOf(drawing))),
    );
    this.chart?.requestUpdate();
  }

  /** It names the candle the line is on, as the crosshair does. */
  private timeLabel(time: number, style: Style): ISeriesPrimitiveAxisView {
    const ink = () => inkOf(style, this.shown()?.background ?? "#ffffff");
    return {
      coordinate: () => (this.chart && this.shown() ? this.x(this.places.placeOf(time)) : -100),
      text: () => (this.shown() ? this.when(this.places.timeAt(Math.floor(this.places.placeOf(time)))) : ""),
      textColor: () => textOn(ink()),
      backColor: ink,
      visible: () => this.shown() !== undefined,
      tickVisible: () => false,
    };
  }

  private label(price: number, style: Style): ISeriesPrimitiveAxisView {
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
  isVisible(drawing: Drawing, shown = this.shown()) {
    if (!shown || shown.symbol !== this.drawings.symbol || drawing.style.hidden || drawing.style.hiddenUnits?.includes(intervalLabel(shown.tf).slice(-1))) return false;
    const rule = drawing.style.interval;
    if (!rule) return true;
    const diff = intervalLength(shown.tf) - intervalLength(rule.tf);
    return rule.range === "above" ? diff >= 0 : rule.range === "below" ? diff <= 0 : diff === 0;
  }

  private visible = () => {
    const shown = this.shown();
    const visible = shown ? this.drawings.visible.filter((d) => this.isVisible(d, shown)) : [];
    const preview = this.preview;
    return preview ? visible.map((d) => d.id === preview.id ? { ...d, style: preview.style, points: preview.points ?? d.points } : d) : visible;
  };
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

  /** Between two candles as well: for what is drawn by hand. */
  private exactPixelOf({ time, price }: Point): Pixel | undefined {
    const y = this.y(price);
    return y === null ? undefined : { x: this.x(this.places.exactPlaceOf(time)), y };
  }

  exactPointAt({ x, y }: Pixel): Point | undefined {
    const price = this.chart?.series.coordinateToPrice(y);
    if (!this.shown() || price === null || price === undefined || price <= 0) return undefined;
    const first = this.x(0);
    return { time: this.places.exactTimeAt((x - first) / (this.x(1) - first)), price };
  }

  /** All points of a tool that is placed with one click. */
  make(tool: Tool, first: Point): Point[] | undefined {
    const start = this.pixelOf(first);
    const shown = this.shown();
    if (!start || !shown) return undefined;
    const place = this.places.placeOf(first.time);
    const at = (right: number, down: number) => ({
      time: right ? this.places.timeAt(Math.round(place + Math.max(right / (this.x(1) - this.x(0)), 1))) : first.time,
      price: this.priceAt(start.y + down) ?? first.price,
    });
    return tool.make!(first, at, shown.decimals);
  }

  /** The points of a drawing that is moved by this many candles and pixels. */
  moved({ tool: name, points }: Drawing, by: number, down: number): Point[] {
    const tool = toolOf(name);
    const lower = (point: Point) => {
      // In pixels, so that it keeps its form on a logarithmic axis.
      const y = down ? this.y(point.price) : null;
      if (y === null) return point.price;
      return (tool?.freehand ? this.chart!.series.coordinateToPrice(y + down) : this.priceAt(y + down)) ?? point.price;
    };
    // The distances of a trade are what it is about, so those stay exactly the same.
    const step = tool?.side && lower(points[0]) - points[0].price;
    const decimals = this.shown()?.decimals ?? 5;
    return points.map((point) => ({
      time: this.places.shift(point.time, by),
      price: Math.max(step === undefined ? lower(point) : Number((point.price + step).toFixed(decimals)), 10 ** -decimals),
    }));
  }

  /** The candle at x, also where there are none. */
  placeAt = (x: number) => this.chart?.chart.timeScale().coordinateToLogical(x) ?? undefined;

  priceAt(y: number) {
    const price = this.chart?.series.coordinateToPrice(y);
    const decimals = this.shown()?.decimals;
    if (price === null || price === undefined || decimals === undefined) return undefined;
    return Math.max(Number(price.toFixed(decimals)), 10 ** -decimals);
  }

  /** The point under the mouse. `from` holds it at 45 degrees seen from there, or with `square` only on the slanting lines. */
  pointAt({ x, y }: Pixel, from?: Point, square = false): Point | undefined {
    const place = this.placeAt(x);
    if (place === undefined || !this.shown()) return undefined;
    const start = from && this.pixelOf(from);
    if (start) {
      const [right, down] = square ? [x < start.x ? -1 : 1, y < start.y ? -1 : 1] : direction(start, { x, y });
      if (right === 0) return point(from.time, this.priceAt(y));
      const time = this.places.timeAt(place);
      if (down === 0) return { time, price: from.price };
      return point(time, this.priceAt(start.y + down * Math.abs(this.x(place) - start.x)));
    }
    return point(this.places.timeAt(place), this.priceAt(y));
  }

  /** Use the series time here because daily candles are charted by date. */
  crosshairAt({ x, y }: Pixel, snap?: Point) {
    const place = this.placeAt(x);
    if (!this.chart || place === undefined) return;
    const { chart, series } = this.chart;
    const item = series.dataByIndex(place);
    const price = snap?.price ?? series.coordinateToPrice(y);
    if (item && price != null) chart.setCrosshairPosition(price, item.time, series);
  }

  snapAt({ x, y }: Pixel, magnet: "weak" | "strong") {
    const place = this.placeAt(x);
    const shown = this.shown();
    if (place === undefined || !shown) return undefined;
    const { candles, averaged, symbol, tf, session, now } = shown;
    const candle = candles[place];
    if (!candle) return undefined;
    const drawn = averaged ? (this.chart!.series.dataByIndex(place) as Record<Part, number> | null) : undefined;
    const prices = PARTS.map((part) => ({ part, price: drawn?.[part] ?? priceOf(candle, part) }));
    const far = ({ price }: { price: number }) => Math.abs((this.y(price) ?? Infinity) - y);
    // Between equal ones the high and low count, because those are what people draw from.
    const [near] = prices.sort((a, b) => far(a) - far(b) || rank(a.part) - rank(b.part));
    if (magnet === "weak" && far(near) > WEAK) return undefined;
    const found = { time: candle[0], price: near.price };
    if (near.price === priceOf(candle, near.part)) this.snaps.set(found, { symbol, tf, session, now, start: candle[0], part: near.part });
    return found;
  }

  /** Move exactly one tick or candle, independently of the current zoom. */
  nudge(key: string) {
    const shown = this.shown();
    const drawings = this.drawings;
    const chosen = drawings.chosen.filter((d) => this.isVisible(d));
    if (!shown || !chosen.length || chosen.some(drawings.isLocked)) return;
    const by = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
    const sign = this.chart?.series.priceScale().options().invertScale ? -1 : 1;
    const step = (key === "ArrowUp" ? 1 : key === "ArrowDown" ? -1 : 0) * sign * 10 ** -shown.decimals;
    const moved = chosen.map((d) => ({
      ...d,
      points: d.points.map(({ time, price }) => ({
        time: this.places.shift(time, by),
        price: step ? Number((price + step).toFixed(shown.decimals + (toolOf(d.tool)?.freehand ? 8 : 0))) : price,
      })),
    }));
    if (moved.every((d) => d.points.every((p) => p.price > 0) && !toolOf(d.tool)?.refuse?.(d.points))) drawings.commit(moved);
  }

  private marquee?: [Pixel, Pixel];
  selectArea(area?: [Pixel, Pixel]) {
    this.marquee = area;
    this.chart?.requestUpdate();
  }

  /** Include any visible stroke, fill or label intersecting the selection. */
  inside(from: Pixel, to: Pixel) {
    const x = Math.min(from.x, to.x), y = Math.min(from.y, to.y);
    const w = Math.abs(to.x - from.x), h = Math.abs(to.y - from.y);
    const crosses = (a: Pixel, b: Pixel) => !!clip([{ x: a.x - x, y: a.y - y }, { x: b.x - x, y: b.y - y }], w, h, 0);
    const overlaps = (a: Pixel, b: Pixel) => Math.max(a.x,b.x) >= x && Math.min(a.x,b.x) <= x+w &&
      Math.max(a.y,b.y) >= y && Math.min(a.y,b.y) <= y+h;
    return this.visible().filter((d) => {
      if (d === this.drawings.passed) return false;
      const form = this.formOf(d);
      if (!form) return false;
      return [...form.lines, ...form.head].some(([a,b]) => crosses(a,b)) ||
        form.boxes.some((box) => box.fill.opacity > 0 && overlaps(box.from, box.to)) ||
        form.areas.some((area) => area.fill.opacity > 0 && (isWithin(from, area) || area.points.some((p,i,a) => crosses(p,a[(i+1)%a.length])))) ||
        (form.pin && crosses(form.pin.at, { ...form.pin.at, y: form.pin.at.y - 20 })) ||
        form.texts.some((label) => {
          const { left, top, width, height } = boxOf(label);
          return overlaps({x:left, y:top}, {x:left+width, y:top+height});
        });
    });
  }

  private formOf(drawing: Drawing) {
    const tool = toolOf(drawing.tool);
    const points = drawing.points.map((p) => (tool?.freehand ? this.exactPixelOf(p) : this.pixelOf(p)));
    if (!tool || points.includes(undefined)) return undefined;
    const pixels = points as Pixel[];
    const style = styleOf(drawing);
    const ink = inkOf(style, this.shown()?.background ?? "#ffffff");
    const open = this.drawings.isPicked(drawing.id) || drawing.id === this.over;
    const shapes = tool.shapes?.(pixels, { points: drawing.points, style }, { y: this.y, text: this.text, ink, open, width: this.area().width });
    const segments = tool.lines?.(pixels, this.area()) ?? [];
    const texts = shapes?.texts ?? [];
    const isLine = tool.text === "optional" && tool.name !== "rectangle";
    const editing = drawing.id === this.editor?.id;
    if (isLine && (style.text?.trim() || editing || (!this.drawings.draft && this.drawings.isPicked(drawing.id)))) {
      const { width, height } = this.area();
      const label = lineLabel(segments, style, ink, width, height);
      if (label) texts.push(label);
    }
    return {
      tool,
      style,
      pixels,
      lines: [...(style.width ? segments : []), ...(shapes?.lines ?? [])],
      head: (style.width && tool.head?.(pixels)) || [],
      boxes: [...(tool.boxes?.(pixels, style) ?? []), ...(shapes?.boxes ?? [])],
      areas: shapes?.areas ?? [],
      texts,
      pin: shapes?.pin,
      handles: tool.handles?.(pixels) ?? (pixels as Handle[]),
    };
  }

  /** While it's being drawn, only the points that are placed. */
  private handlesOf({ id }: Drawing, { tool, pixels, handles }: { tool: Tool; pixels: Pixel[]; handles: Handle[] }): Handle[] {
    if (id !== this.drawings.draft?.id || this.drawings.list.some((d) => d.id === id)) return handles;
    // The first one is placed as soon as the button goes down, unless it's the only one.
    return tool.freehand || tool.points === 1 ? [] : pixels.slice(0, Math.max(1, this.placing));
  }

  /** The same target drives the cursor and the first press, even before selection. */
  hit(at: Pixel): { drawing: Drawing; handle?: number; cursor: string } | undefined {
    if (!this.chart) return undefined;
    const { current } = this.drawings;
    const visible = this.visible().filter((d) => d !== this.drawings.passed);
    const selected = current && visible.includes(current) ? this.formOf(current) : undefined;
    // Visible handles of the selected drawing take priority over overlapping drawings.
    if (current && selected && !selected.tool.freehand && !this.drawings.isLocked(current)) {
      const hit = handleAt(at, selected.handles);
      if (hit) return { drawing: current, ...hit };
    }
    for (let i = visible.length - 1; i >= 0; i--) {
      const drawing = visible[i];
      const form = drawing === current ? selected : this.formOf(drawing);
      if (!form) continue;
      const { tool, style } = form;
      if (tool.resizeEdges && !this.drawings.isLocked(drawing)) {
        // Corners win over the two adjacent edges. Other drawings still respect layer order.
        if (drawing !== current) {
          const hit = handleAt(at, form.handles, true);
          if (hit) return { drawing, ...hit };
        }
        let nearest = REACH;
        let edge;
        for (const [a, b, handle] of tool.resizeEdges(form.pixels, style, this.area().width)) {
          const gap = distance(at, [a, b]);
          if (gap <= nearest) {
            nearest = gap;
            edge = { drawing, handle, cursor: a.y === b.y ? "ns-resize" : "ew-resize" };
          }
        }
        if (edge) return edge;
      }
      if (form.texts.some((label) => onLabel(at, label))) return { drawing, cursor: tool.text ? "text" : "pointer" };
      if ((form.pin && onPin(at, form.pin.at)) ||
          [...form.lines, ...form.head].some(([from, to, , , width]) => distance(at, [from, to]) <= REACH + (width ?? style.width) / 2) ||
          form.boxes.some((box) => box.fill.opacity > 0 && isIn(at, box)) ||
          form.areas.some((area) => area.fill.opacity > 0 && isWithin(at, area))) {
        return { drawing, cursor: "pointer" };
      }
    }
  }

  /** The chart and the level editor use the same sorted, projected lines and labels. */
  removeLevel(at: Pixel) {
    const hit = this.hit(at);
    if (!hit || this.drawings.isLocked(hit.drawing)) return;
    const form = this.formOf(hit.drawing);
    const levels = form?.style.levels;
    if (!form || !levels || levels.length <= 1) return;
    const lines = form.lines.slice(hit.drawing.points.length - 1);
    const closest = form.texts.map((label, i) => ({
      index: label.levelIndex,
      distance: onLabel(at, label) ? 0 : distance(at, [lines[i][0], lines[i][1]]),
    })).sort((a, b) => a.distance - b.distance)[0];
    if (closest?.index === undefined || closest.distance > REACH + form.style.width / 2) return;
    const remaining = levels.filter((_, i) => i !== closest.index);
    if (remaining.some((l) => l.on)) this.drawings.change(hit.drawing.id, { style: { levels: remaining } });
  }

  /** Some drawings show more while the mouse is on them. */
  under(at?: Pixel) {
    const found = at && this.hit(at);
    if (found?.drawing.id !== this.over) {
      this.over = found?.drawing.id;
      this.chart?.requestUpdate();
    }
    return found;
  }

  hitTest(x: number, y: number) {
    if (this.drawings.tool) return null;
    const found = this.hit({ x, y });
    return found ? { externalId: found.drawing.id, zOrder: "top" as const, cursorStyle: this.drawings.isLocked(found.drawing) ? "default" : found.cursor } : null;
  }

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => ({
      draw: (target) =>
        target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
          const background = this.shown()?.background ?? "#ffffff";
          const handles: { point: Handle; radius: number }[] = [];
          for (const drawing of this.visible()) {
            const { id } = drawing;
            const found = this.formOf(drawing);
            if (!found) continue;
            const { style } = found;
            context.strokeStyle = inkOf(style, background);
            context.lineWidth = style.width;
            context.setLineDash(DASHED[style.dash](style.width));
            const { freehand, joined, alpha = 1 } = found.tool;
            const single = freehand || joined;
            context.globalAlpha = alpha;
            context.lineCap = alpha < 1 ? "round" : "butt";
            if (single) this.stroke(context, found.lines.map(([from, to]) => [from, to]), width, height);
            for (const line of single ? found.head : [...found.lines, ...found.head]) {
              const [from, to, color, dash, weight = style.width] = line;
              context.lineWidth = weight;
              context.strokeStyle = color ?? inkOf(style, background);
              context.setLineDash((found.head as unknown[]).includes(line) ? [] : DASHED[dash ?? style.dash](weight));
              const start = sharp(from, weight);
              const part = clip([start, sharp(to, weight)], width, height);
              if (!part) continue;
              // The dashes stay in place while the chart scrolls.
              context.lineDashOffset = Math.hypot(part[0].x - start.x, part[0].y - start.y);
              context.beginPath();
              context.moveTo(part[0].x, part[0].y);
              context.lineTo(part[1].x, part[1].y);
              context.stroke();
            }
            context.setLineDash([]);
            context.globalAlpha = 1;
            context.lineCap = "butt";
            if (found.pin) drawPin(context, found.pin.at, found.pin.color);
            if (style.trend?.midpoint && found.tool.name === "trend-line") {
              const [a, b] = found.pixels;
              context.beginPath();
              context.arc((a.x + b.x) / 2, (a.y + b.y) / 2, 3 + style.width / 2, 0, Math.PI * 2);
              context.fillStyle = inkOf(style, background);
              context.fill();
            }
            if (this.editor?.id === id) {
              const label = drawing.tool === "rectangle" ? rectangleLabel(found.pixels, style, inkOf(style, background), width) : found.texts[0];
              if (label) this.editor.place({ ...label, color: style.textColor ?? inkOf(style, background) });
            }
            else found.texts.forEach((label) => drawLabel(context, label));
            const picked = this.drawings.isPicked(id);
            const box = !!found.tool.resizeEdges;
            const hover = id === this.over && !this.drawings.draft && !this.drawings.tool;
            if (picked || (box && hover && !this.drawings.isLocked(drawing) && this.drawings.cursor !== "Eraser")) {
              const controls = this.handlesOf(drawing, found);
              // Reduce the painted size on tight boxes without shrinking the mouse target.
              let radius = HANDLE;
              if (box) {
                radius = 5.5;
                for (const [i, a] of controls.entries()) {
                  for (const b of controls.slice(i + 1)) {
                    const gap = Math.hypot(a.x - b.x, a.y - b.y);
                    radius = Math.min(radius, Math.max(2.5, (gap - 3) / 2));
                  }
                }
              }
              controls.forEach((point) => handles.push({ point, radius }));
            }
            const showPositionStats = found.tool.side && (hover || style.position?.always);
            if (!picked && !found.tool.always && !showPositionStats) continue;
            const market = { ...this.shown()!, placeOf: (time: number) => this.places.placeOf(time), since: (time: number) => this.finer.since(time) };
            found.tool.notes?.(found.pixels, { points: drawing.points, style }, market).forEach((note) => write(context, note));
          }
          // Controls stay above the statistics of every drawing, even in overlapping selections.
          for (const { point, radius } of handles) this.handle(context, point, background, radius);
          if (this.marquee) {
            const [a, b] = this.marquee;
            context.fillStyle = "rgba(41,98,255,.10)";
            context.strokeStyle = BLUE;
            context.lineWidth = 1;
            context.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
            context.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
          }
        }),
    }),
  };

  /** Behind the candles, as in the user's setup. */
  private readonly back: IPrimitivePaneView = {
    zOrder: () => "bottom",
    renderer: () => ({
      draw: (target) =>
        target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
          for (const drawing of this.visible()) {
            const form = this.formOf(drawing);
            for (const { points, fill } of form?.areas ?? []) {
              context.globalAlpha = fill.opacity / 100;
              context.fillStyle = fill.color;
              context.beginPath();
              points.forEach(({ x, y }) => context.lineTo(x, y));
              context.fill();
            }
            for (const { from, to, fill } of form?.boxes ?? []) {
              const [left, right] = [from.x, to.x].sort((a, b) => a - b).map((x) => Math.round(Math.min(Math.max(x, 0), width)));
              const [top, bottom] = [from.y, to.y].sort((a, b) => a - b).map((y) => Math.round(Math.min(Math.max(y, 0), height)));
              context.globalAlpha = fill.opacity / 100;
              context.fillStyle = fill.color;
              context.fillRect(left, top, right - left, bottom - top);
            }
          }
          context.globalAlpha = 1;
        }),
    }),
  };

  /** One line through all of them, so that the corners are round and there are no gaps. */
  private stroke(context: CanvasRenderingContext2D, lines: [Pixel, Pixel][], width: number, height: number) {
    context.lineDashOffset = 0;
    context.lineJoin = "round";
    context.beginPath();
    let end: Pixel | undefined;
    for (const line of lines) {
      const part = clip(line, width, height);
      if (!part) continue;
      if (!end || end.x !== part[0].x || end.y !== part[0].y) context.moveTo(part[0].x, part[0].y);
      context.lineTo(part[1].x, part[1].y);
      end = part[1];
    }
    context.stroke();
    context.lineJoin = "miter";
  }

  private handle(context: CanvasRenderingContext2D, at: Handle, background: string, radius: number) {
    const { x, y } = sharp(at, 1);
    context.beginPath();
    if (at.square) context.roundRect(x - radius, y - radius, 2 * radius, 2 * radius, Math.min(3, radius / 2));
    else context.arc(x, y, radius, 0, 2 * Math.PI);
    context.fillStyle = background;
    context.fill();
    context.strokeStyle = BLUE;
    context.lineWidth = radius > HANDLE ? 2 : 1.5;
    context.stroke();
  }

  private readonly views = [this.back, this.view];
  paneViews = () => this.views;
  private readonly priceBand: IPrimitivePaneView = {
    zOrder: () => "bottom",
    renderer: () => ({
      draw: (target) => target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
        context.fillStyle = "rgba(41,98,255,0.15)";
        for (const d of this.visible()) {
          if (!this.drawings.isPicked(d.id) || d.tool === "vertical-line") continue;
          const ys = d.points.map((p) => this.y(p.price)).filter((y) => y !== null);
          if (!ys.length) continue;
          const top = Math.min(...ys), bottom = Math.max(...ys);
          if (bottom < 0 || top > height) continue;
          context.fillRect(0, top - (top === bottom ? 3 : 0), width, Math.max(1, bottom - top || 6));
        }
      }),
    }),
  };
  priceAxisPaneViews = () => [this.priceBand];
  priceAxisViews = () => this.labels;
  timeAxisViews = () => this.timeLabels;
}

function handleAt(at: Pixel, handles: Handle[], resizeOnly = false) {
  let nearest = HANDLE_REACH;
  let hit;
  for (const [handle, point] of handles.entries()) {
    // Before selection the entire left edge resizes width, including the entry point.
    if (resizeOnly && !point.cursor) continue;
    const gap = Math.hypot(point.x - at.x, point.y - at.y);
    if (gap <= nearest) {
      nearest = gap;
      hit = { handle, cursor: point.cursor ?? "pointer" };
    }
  }
  return hit;
}

const isIn = ({ x, y }: Pixel, { from, to }: Box) =>
  x >= Math.min(from.x, to.x) && x <= Math.max(from.x, to.x) && y >= Math.min(from.y, to.y) && y <= Math.max(from.y, to.y);

/** Inside the outline: a ray to the right of it crosses that an odd number of times. */
const isWithin = ({ x, y }: Pixel, { points }: Area) =>
  points.reduce((inside, a, i) => {
    const b = points[(i + 1) % points.length];
    return a.y > y !== b.y > y && x < a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y) ? !inside : inside;
  }, false);

/** A text on a small plate. */
function write(context: CanvasRenderingContext2D, { at, above, lines, color, font, compact }: Note) {
  const size = font?.size ?? 12;
  const padding = compact ? 2 : 4;
  context.font = `${font?.italic ? "italic " : ""}${font?.bold ? "bold " : ""}${size}px ${FONT}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  const width = Math.ceil(Math.max(...lines.map((line) => context.measureText(line).width))) + 8;
  const height = lines.length * size + padding * 2;
  const [left, top] = [Math.round(at.x - width / 2), Math.round(above ? at.y - height : at.y)];
  context.beginPath();
  context.roundRect(left, top, width, height, 4);
  context.fillStyle = color;
  context.fill();
  context.fillStyle = font?.textColor ?? textOn(color);
  lines.forEach((line, i) => context.fillText(line, left + width / 2, top + padding + size * (i + 0.5) + 0.5));
}

const rank = (part: Part) => (part === "high" || part === "low" ? 0 : 1);
const point = (time: number, price: number | undefined) => (price === undefined ? undefined : { time, price });
/** The middle of a pixel, where the chart draws its wicks. Even widths fall between two. */
const sharp = ({ x, y }: Pixel, width: number) => ({ x: Math.round(x) + 0.5, y: Math.round(y) + (width % 2) / 2 });
