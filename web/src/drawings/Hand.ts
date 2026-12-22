import type { Drawings } from "./Drawings";
import { simplify } from "./geometry";
import type { Pixel, Point } from "./model";
import { momentOf } from "./moment";
import type { Painter } from "./Painter";
import { toolOf } from "./tools";

/** Moving less than this while the button is down is still a click. */
const STILL = 4;
/** Drawing by hand: how far apart points are at least, how much leaving some out may show, and how many there can be. */
const APART = 2;
const ROUGH = 0.6;
const MOST_POINTS = 9000;

/** What the mouse is doing with its button down. */
interface Grip {
  /** Where it went down. */
  from: Pixel;
  moved: boolean;
  move: (at: Pixel) => void;
  drop: () => void;
}

/** The mouse on the chart. Whatever it does with drawings, the chart itself never gets to see. */
export class Hand {
  /** While a click on the chart means something else. */
  resting = false;
  /** Something else that can be dragged and lies above the drawings. */
  busyAt: (y: number) => boolean = () => false;
  private grip?: Grip;
  /** Which point of the draft follows the mouse. */
  private placing = 0;
  private at?: Pixel;
  private keys = { ctrlKey: false, shiftKey: false };
  /** A press beside all drawings, which could become a click. */
  private beside?: Pixel;

  constructor(
    private readonly box: HTMLElement,
    private readonly painter: Painter,
    private readonly drawings: Drawings,
    private readonly onMenu: (at: Pixel, id: string) => void,
  ) {
    // Before the chart takes the mouse for scrolling.
    box.addEventListener("mousedown", this.press, true);
    box.addEventListener("contextmenu", this.menu, true);
    window.addEventListener("mousemove", this.move);
    window.addEventListener("mouseup", this.release);
    window.addEventListener("keydown", this.modify);
    window.addEventListener("keyup", this.modify);
    drawings.onTravel = () => this.letGo();
  }

  dispose() {
    this.box.removeEventListener("mousedown", this.press, true);
    this.box.removeEventListener("contextmenu", this.menu, true);
    window.removeEventListener("mousemove", this.move);
    window.removeEventListener("mouseup", this.release);
    window.removeEventListener("keydown", this.modify);
    window.removeEventListener("keyup", this.modify);
    this.drawings.onTravel = undefined;
  }

  private where(e: MouseEvent): Pixel {
    const { left, top } = this.box.getBoundingClientRect();
    return { x: e.clientX - left, y: e.clientY - top };
  }
  private isInside({ x, y }: Pixel) {
    const { width, height } = this.painter.area();
    return x >= 0 && y >= 0 && x < width && y < height;
  }

  /** Control turns the magnet on or off for a moment, Shift holds the line at 45 degrees. */
  private point(at: Pixel, from?: Point, square?: boolean) {
    const { magnet, strength } = this.drawings.options;
    // Zooming takes the place itself, not the nearest price of a candle.
    const snaps = magnet !== this.keys.ctrlKey && toolOf(this.drawings.tool ?? "")?.passing !== "zooms";
    return this.painter.pointAt(at, snaps ? strength : undefined, this.keys.shiftKey ? from : undefined, square);
  }

  private press = (e: MouseEvent) => {
    this.beside = undefined;
    if (e.button !== 0 || this.resting || this.grip) return;
    const at = this.where(e);
    if (!this.isInside(at)) return;
    this.keys = e;
    const { drawings } = this;
    drawings.forget();
    if (drawings.tool) {
      this.take(e);
      return this.place(at);
    }
    const found = this.painter.hit(at);
    if (!found || (found.handle === undefined && this.busyAt(at.y))) {
      this.beside = at;
      return;
    }
    this.take(e);
    const { drawing, handle } = found;
    drawings.select(drawing.id);
    const still = { from: at, moved: false, move: () => {}, drop: () => {} };
    if (drawings.isLocked(drawing)) return void (this.grip = still);

    const { points } = drawing;
    const put = (points: readonly Point[]) => drawings.sketch({ ...drawing, points });
    const place = this.painter.placeAt(at.x) ?? 0;
    const move = (to: Pixel) => {
      if (handle !== undefined) {
        const { drag, across } = toolOf(drawing.tool)!;
        const moved = this.point(to, drag ? across?.(points, handle) : points[handle ? handle - 1 : 1], drag !== undefined);
        if (!moved) return;
        return put(drag ? drag(points, handle, moved, this.painter.shown()!.decimals) : points.map((p, i) => (i === handle ? moved : p)));
      }
      put(this.painter.moved(drawing, (this.painter.placeAt(to.x) ?? place) - place, to.y - at.y));
    };
    this.grip = { ...still, move, drop: () => this.finish() };
  };

  private take(e: MouseEvent) {
    e.preventDefault();
    e.stopImmediatePropagation();
    // That also keeps the focus where it was, for example in the price of an order.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  /** A click for each point, or the first two in one drag. */
  private place(at: Pixel) {
    const { drawings } = this;
    const tool = toolOf(drawings.tool!)!;
    if (tool.freehand) return this.scribble(at, tool.name);
    const last = tool.points - 1;
    if (!drawings.draft) {
      const point = this.point(at);
      if (!point) return;
      this.placing = 0;
      const points = tool.make ? this.painter.make(tool, point) : Array(tool.points).fill(point);
      if (!points) return;
      drawings.sketch(drawings.start(tool.name, points));
    } else {
      this.follow(at);
    }
    const next = () => {
      if (tool.open) return this.extend();
      const points = drawings.draft?.points;
      // Two clicks at the same place are no line.
      if (!points || (this.placing > 0 && same(points[this.placing], points[this.placing - 1]))) return;
      if (this.placing === last) return this.finish();
      this.placing++;
    };
    const grip: Grip = {
      from: at,
      moved: false,
      move: (to) => {
        // The first point stays where the mouse went down, unless it's the only one.
        if (this.placing === 0 && last > 0) this.placing = 1;
        this.follow(to);
      },
      drop: next,
    };
    this.grip = grip;
  }

  /** The next point of a tool that takes any number of them. A click on the one before ends it. */
  private extend() {
    const { draft } = this.drawings;
    if (!draft) return;
    const { points } = draft;
    const before = points[this.placing - 1];
    const pixel = before && this.painter.pixelOf(before);
    if (before && (same(points[this.placing], before) || (pixel && this.at && Math.hypot(this.at.x - pixel.x, this.at.y - pixel.y) < STILL))) {
      // With only one there is nothing yet.
      if (this.placing < 2) return;
      this.drawings.sketch({ ...draft, points: points.slice(0, this.placing) });
      return this.finish();
    }
    this.placing++;
    if (this.placing === MOST_POINTS) return this.finish();
    this.drawings.sketch({ ...draft, points: [...points, points[this.placing - 1]] });
  }

  /** With the button down, until it's let go. */
  private scribble(at: Pixel, tool: string) {
    const { drawings, painter } = this;
    const first = painter.exactPointAt(at);
    if (!first) return;
    const [pixels, points] = [[at], [first]];
    this.grip = {
      from: at,
      moved: false,
      move: (to) => {
        const last = pixels[pixels.length - 1];
        const point = Math.hypot(to.x - last.x, to.y - last.y) >= APART && points.length < MOST_POINTS && painter.exactPointAt(to);
        if (!point) return;
        pixels.push(to);
        points.push(point);
        drawings.sketch(drawings.draft ? { ...drawings.draft, points: [...points] } : drawings.start(tool, [...points]));
      },
      drop: () => {
        if (!drawings.draft) return;
        drawings.sketch({ ...drawings.draft, points: simplify(pixels, ROUGH).map((i) => points[i]) });
        this.finish();
      },
    };
  }

  private follow(at: Pixel) {
    const { draft } = this.drawings;
    const tool = draft && toolOf(draft.tool)!;
    const point = draft && this.point(at, draft.points[this.placing - 1], tool!.across !== undefined);
    if (point && tool!.make) {
      const points = this.painter.make(tool!, point);
      return points && this.drawings.sketch({ ...draft, points });
    }
    // What comes after it isn't placed yet.
    if (point) this.drawings.sketch({ ...draft, points: draft.points.map((p, i) => (i >= this.placing ? point : p)) });
  }

  private move = (e: MouseEvent) => {
    this.keys = e;
    this.moveTo(this.where(e));
  };

  private moveTo(at: Pixel) {
    this.at = at;
    const { grip, drawings } = this;
    if (grip) {
      // After Escape there is nothing to move any more until the button goes down again.
      grip.moved ||= Math.hypot(at.x - grip.from.x, at.y - grip.from.y) >= STILL;
      if (grip.moved) grip.move(at);
    } else if (drawings.tool && !this.resting) {
      if (drawings.draft) return this.follow(at);
      this.painter.hover = this.isInside(at) ? this.point(at) : undefined;
      this.painter.repaint();
    } else {
      this.painter.under(this.isInside(at) ? at : undefined);
    }
  }

  private release = (e: MouseEvent) => {
    if (e.button !== 0) return;
    const { grip, beside } = this;
    const at = this.where(e);
    if (grip) {
      this.keys = e;
      this.moveTo(at);
      this.grip = undefined;
      // A click without moving only selects.
      if (grip.moved || this.drawings.tool) grip.drop();
    } else if (beside && Math.hypot(at.x - beside.x, at.y - beside.y) < STILL) {
      this.drawings.select();
    }
    this.beside = undefined;
  };

  /** Pressing or letting go of a key counts at once, not only when the mouse moves. */
  private modify = (e: KeyboardEvent) => {
    if (e.key !== "Control" && e.key !== "Shift") return;
    this.keys = { ctrlKey: e.ctrlKey, shiftKey: e.shiftKey };
    if (this.at && (this.grip?.moved || (this.drawings.tool && !this.grip))) this.moveTo(this.at);
  };

  /** The button is still down, but until it goes down again there is nothing to move any more. */
  private letGo() {
    if (this.grip) this.grip = { ...this.grip, moved: false, move: () => {}, drop: () => {} };
  }

  /** Escape. */
  cancel() {
    this.letGo();
    if (this.drawings.draft && !this.drawings.tool) return this.drawings.sketch();
    this.drawings.cancel();
  }

  private finish() {
    const { draft, symbol } = this.drawings;
    this.painter.hover = undefined;
    this.drawings.finish();
    if (!draft || !symbol) return;
    for (const point of new Set(draft.points)) {
      const snap = this.painter.snaps.get(point);
      if (!snap) continue;
      // If that can't be found out, it stays at the start of its candle.
      momentOf(snap, point.price).then((time) => this.drawings.refine(symbol, point, time), () => {});
    }
  }

  private menu = (e: MouseEvent) => {
    const at = this.where(e);
    if (this.resting || !this.isInside(at)) return;
    // With a tool, the right button puts it away.
    if (this.drawings.tool) {
      this.take(e);
      return this.cancel();
    }
    const found = this.painter.hit(at);
    if (!found) return;
    this.take(e);
    this.drawings.select(found.drawing.id);
    this.onMenu(at, found.drawing.id);
  };
}

const same = (a: Point, b: Point) => a.time === b.time && a.price === b.price;
