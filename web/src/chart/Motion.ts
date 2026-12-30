import type { IChartApi } from "lightweight-charts";

/** What is left of the speed after every millisecond, as measured in TradingView. */
const SLOWS = 0.987;
/** Pixels per millisecond. The hardest flick glides about 145 pixels. */
const FASTEST = 1.9;
/** The speed when letting go is that of this many last milliseconds. */
const RECENT_MS = 50;
/** One notch of the wheel makes candles this much wider. */
const NOTCH = Math.log(1.1);
/** How long two thirds of a zoom, or of a change of the price axis, take. After five times that it's done. */
const EASE_MS = 46;
/** Pixels for one notch with Shift. */
const SIDEWAYS = 80;
/** Closer than this, in logarithms or in parts of the axis, nobody sees a difference. */
const CLOSE = 0.0005;

export interface Sample {
  x: number;
  time: number;
}

/** How fast the mouse was when it let go. Zero if it had stopped before. */
export function speedOf(samples: Sample[], released: number) {
  const last = samples.at(-1);
  if (!last || released - last.time > RECENT_MS) return 0;
  const first = samples.find(({ time }) => last.time - time <= RECENT_MS)!;
  const speed = last.time > first.time ? (last.x - first.x) / (last.time - first.time) : 0;
  return Math.min(Math.max(speed, -FASTEST), FASTEST);
}

/** How far a glide has come after so many milliseconds, and whether less than a pixel is left. */
export function glide(speed: number, ms: number) {
  const all = speed / -Math.log(SLOWS);
  const left = all * SLOWS ** ms;
  return { distance: all - left, done: Math.abs(left) < 1 };
}

/** What is left of a distance after so many milliseconds. */
export const eased = (distance: number, ms: number) => distance * Math.exp(-Math.max(ms, 0) / EASE_MS);

/** A computer that is set to less movement gets none here. */
export const isCalm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The wheel in notches, whatever a mouse or a touchpad counts in. */
function notches(delta: number, mode: number) {
  const pixels = mode === WheelEvent.DOM_DELTA_PAGE ? 120 : mode === WheelEvent.DOM_DELTA_LINE ? 32 : 1;
  return Math.min(Math.max((delta * pixels) / 100, -1), 1);
}

interface Zoom {
  /** The logarithm of the width of a candle. */
  to: number;
  /** The place that doesn't move. Without it that is the right edge. */
  x?: number;
  time: number;
}

/** Everything that moves the chart over time. It moves by steps from where the chart is, so candles can come meanwhile. */
export class Motion {
  /** What the user chose in Settings. */
  smooth = true;
  private zooming?: Zoom;
  private gliding?: { speed: number; since: number; distance: number };
  /** Pixels that the chart still has to move. */
  private waiting = { x: 0, y: 0 };
  private frame?: number;
  /** The chart was told to move, which it does when it draws the next time. */
  private asked = false;
  private onDrawn: (() => void)[] = [];

  constructor(
    private readonly chart: IChartApi,
    private readonly box: HTMLElement,
    /** Whether the chart is being put somewhere else right now. */
    private readonly isBusy: () => boolean,
    /** Moves prices that were scaled by hand. */
    private readonly movePrices: (pixels: number) => void,
    /** The user is moving it now. */
    private readonly onTurn: () => void,
  ) {
    box.addEventListener("wheel", this.turn, { passive: false });
    window.addEventListener("keydown", this.stopGlide, true);
  }

  dispose() {
    this.stop();
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.box.removeEventListener("wheel", this.turn);
    window.removeEventListener("keydown", this.stopGlide, true);
  }

  get isSmooth() {
    return this.smooth && !isCalm();
  }

  /** Follows the mouse. */
  pan(x: number, y = 0) {
    this.waiting.x += x;
    this.waiting.y += y;
    this.plan();
  }

  /** After letting go. */
  glide(speed: number) {
    if (!speed || !this.isSmooth) return;
    this.gliding = { speed, since: performance.now(), distance: 0 };
    this.plan();
  }

  stopGlide = () => void (this.gliding = undefined);

  stop() {
    this.stopGlide();
    this.zooming = undefined;
    this.waiting = { x: 0, y: 0 };
  }

  /** Until the chart is where it was told to go. Before that, changing its candles would put it in the wrong place. */
  drawn() {
    return this.asked ? new Promise<void>((done) => this.onDrawn.push(done)) : Promise.resolve();
  }

  private turn = (e: WheelEvent) => {
    e.preventDefault();
    this.stopGlide();
    this.onTurn();
    const [x, y] = [notches(e.deltaX, e.deltaMode), notches(e.deltaY, e.deltaMode)];
    // Some browsers turn the wheel sideways themselves while Shift is down.
    const sideways = e.shiftKey ? x || y : x;
    if (sideways) this.pan(-sideways * SIDEWAYS);
    if (!y || e.shiftKey) return;
    const { barSpacing, minBarSpacing, maxBarSpacing } = this.chart.timeScale().options();
    const widest = maxBarSpacing || this.chart.timeScale().width() / 2;
    const from = this.zooming?.to ?? Math.log(barSpacing);
    this.zooming = {
      to: Math.min(Math.max(from - y * NOTCH, Math.log(minBarSpacing)), Math.log(widest)),
      x: e.ctrlKey || e.metaKey ? e.clientX - this.box.getBoundingClientRect().left : undefined,
      time: this.zooming?.time ?? performance.now(),
    };
    this.plan();
  };

  private plan() {
    this.frame ??= requestAnimationFrame(this.move);
  }

  /** The chart asked for its own frame before this one, so by now it has drawn what it was told before. */
  private move = (now: number) => {
    this.frame = undefined;
    this.asked = false;
    const waited = this.onDrawn;
    this.onDrawn = [];
    waited.forEach((done) => done());
    // Whoever waited goes first, and this comes in the next frame.
    if (!waited.length && !this.isBusy()) this.step(now);
    if (this.asked || this.gliding || this.zooming || this.waiting.x || this.waiting.y) this.plan();
  };

  private step(now: number) {
    const scale = this.chart.timeScale();
    let pixels = this.waiting.x;
    const { y } = this.waiting;
    this.waiting = { x: 0, y: 0 };
    if (this.gliding) {
      const { distance, done } = glide(this.gliding.speed, Math.max(now - this.gliding.since, 0));
      pixels += distance - this.gliding.distance;
      this.gliding = done ? undefined : { ...this.gliding, distance };
    }
    const spacing = scale.options().barSpacing;
    let position = scale.scrollPosition() - pixels / spacing;
    let moved = pixels !== 0;

    if (this.zooming) {
      const { to, x, time } = this.zooming;
      const left = this.isSmooth ? eased(to - Math.log(spacing), now - time) : 0;
      const isDone = Math.abs(left) < CLOSE;
      const wider = Math.exp(isDone ? to : to - left);
      scale.applyOptions({ barSpacing: wider });
      if (x !== undefined) {
        const beside = scale.width() - 1 - x;
        position += beside / wider - beside / spacing;
        moved = true;
      }
      this.zooming = isDone ? undefined : { to, x, time: Math.max(now, time) };
      this.asked = true;
    }
    if (moved) {
      scale.scrollToPosition(position, false);
      this.asked = true;
    }
    if (y) this.movePrices(y);
  }
}

export interface Ends {
  minValue: number;
  maxValue: number;
}

/** Lets the prices that fit the screen follow softly while the user moves the chart. */
export class SoftPrices {
  /** Off, they fit at once, as for other candles or a step of the replay. */
  on = false;
  private shown?: Ends;
  /** When it last came closer. Undefined at rest, and then the way begins with a usual frame. */
  private time?: number;
  private frame?: number;

  /** `again` makes the chart ask once more. */
  constructor(private readonly again: () => void) {}

  dispose() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
  }

  /** The prices to show now, on the way to the ones that fit. */
  next(fit: Ends): Ends {
    const now = performance.now();
    const { shown, time = now - 16 } = this;
    this.time = undefined;
    if (!this.on || !shown) return (this.shown = fit);
    const [low, high] = [eased(fit.minValue - shown.minValue, now - time), eased(fit.maxValue - shown.maxValue, now - time)];
    const height = Math.max(fit.maxValue - fit.minValue, shown.maxValue - shown.minValue);
    if (Math.max(Math.abs(low), Math.abs(high)) <= height * CLOSE * 2) return (this.shown = fit);
    this.time = now;
    this.frame ??= requestAnimationFrame(() => {
      this.frame = undefined;
      this.again();
    });
    return (this.shown = { minValue: fit.minValue - low, maxValue: fit.maxValue - high });
  }
}
