import { PriceScaleMode, type IChartApi, type Logical } from "lightweight-charts";
import { candleBack, countNewer, getCandles, moveSession, Refusal, type Candle, type CandlePage, type Move, type SymbolInfo } from "../api";
import type { Pixel } from "../drawings/model";
import type { Place, PriceRange } from "../memory";
import { countIn, type Range } from "../ranges";
import type { Clock } from "../replay/Clock";
import { endOf } from "../zones";
import { START } from "./look";
import { Motion, speedOf, type Sample } from "./Motion";
import type { Appearance, Prices } from "./Prices";

export interface View {
  symbol: SymbolInfo;
  tf: string;
  /** Where to go: `newest` is how many pixels to leave beside the newest candle. Without it the same date stays in view, or for another interval see `Kept`. */
  goto?: { range: Range } | { time: number } | { newest: number };
  /** Only while replaying: then nothing after its time is ever loaded. */
  clock?: Clock;
}

/** Where a replay can start: the end of a candle, and how many pixels that candle is from the right edge. */
export interface Start {
  time: number;
  room: number;
}

/**
 * What stays the same when the interval changes: the zoom, and how many candles there are from the newest one to the
 * right edge, or the date at the left edge. Until the user moves the chart it is what the first of several changes
 * began with, so going through all intervals ends exactly there, also when one had too few candles.
 */
interface Kept {
  /** The interval it began with. */
  tf: string;
  spacing: number;
  distance: number;
  left?: { time: number; offset: number };
}

/** Where the chart goes, which can depend on its width: its place counted from the last loaded candle. */
type Spot = (width: number) => { position: number; spacing: number; place: Place };

/** The candle the legend describes, and the one before it. */
export interface Pointed extends View {
  candle?: Candle;
  previous?: Candle;
}

interface Events {
  onPoint: (pointed: Pointed) => void;
  onMove: () => void;
  onProblem: (problem?: string) => void;
}

const PAGE = 5000;
/** Candles further away than this are dropped and loaded again when needed, so long scrolling stays fast. */
const KEEP = 20000;
/** The newest candles are kept for the legend. Heikin Ashi needs some more before them. */
const NEWEST = 100;
const FEW = 50;
const RETRY_MS = 2000;
/** Pixels right of the newest candle after picking a date range, so the symbol name doesn't cover candles. */
const RANGE_ROOM = 80;

/** From this many pixels on it's a drag and not a click. */
const DRAG = 4;
/** Of the mouse, enough to tell how fast it is. */
const SAMPLES = 100;

/** Keeps the candles around the visible part loaded, and the visible part where the user left it. */
export class History {
  private view?: View;
  /** What was last asked for. Until it has loaded, `view` is still on screen. */
  private wanted?: View;
  private candles: Candle[] = [];
  private newest: Candle[] = [];
  /** The same candles as the chart type draws them. */
  private shaped: Candle[] = [];
  private shapedNewest: Candle[] = [];
  private moreBefore = false;
  private moreAfter = false;
  /** Nothing in these candles is from after this time. Outside a replay there is no such time. */
  private until = Infinity;

  private place: Place;
  /** Where the chart was put for `place`. While it's still there, the user hasn't moved it. */
  private placed?: { position: number; spacing: number; width: number };
  /** The frame in which the chart moves to where it was put. Until then it still reports its old position. */
  private moving?: number;
  private goal?: { position: number; spacing: number };

  /** What the last change of interval kept, while the chart is still at the place where that put it. */
  private kept?: { what: Kept; place: Place };
  /** Whether that is the date at the left edge. */
  keepLeft = false;

  /** Where it was before the width of the axis changed. */
  private held?: { place: Place; position: number; spacing: number; width: number };

  private opening?: AbortController;
  private paging?: AbortController;
  private retry?: number;
  private mouseX?: number;
  private pointed?: Pointed;
  private pressed = false;
  readonly motion: Motion;

  constructor(
    private readonly chart: IChartApi,
    private readonly prices: Prices,
    private readonly box: HTMLElement,
    private readonly events: Events,
    start: Place,
    /** The part of the price axis to begin with. Without it the prices fit the screen. */
    private startPrices?: PriceRange,
  ) {
    this.place = start;
    this.motion = new Motion(chart, box, () => this.moving !== undefined, this.movePrices, this.soften);
    chart.subscribeCrosshairMove((at) => {
      this.mouseX = at.point?.x;
      this.point();
    });
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      if (!this.view || this.moving !== undefined) return;
      this.point();
      void this.fill();
      events.onMove();
    });
    box.addEventListener("mousedown", this.press, true);
    box.addEventListener("mousedown", this.grab);
    box.addEventListener("contextmenu", this.contextMenu, true);
    window.addEventListener("mousemove", this.drag);
    window.addEventListener("mouseup", this.release);
    window.addEventListener("blur", this.cancelPan);
  }

  dispose() {
    this.opening?.abort();
    this.stopPaging();
    if (this.moving !== undefined) cancelAnimationFrame(this.moving);
    this.motion.dispose();
    this.box.removeEventListener("mousedown", this.press, true);
    this.box.removeEventListener("mousedown", this.grab);
    this.box.removeEventListener("contextmenu", this.contextMenu, true);
    window.removeEventListener("mousemove", this.drag);
    window.removeEventListener("mouseup", this.release);
    window.removeEventListener("blur", this.cancelPan);
  }

  /** The right button is down. The chart has followed the mouse up to here. */
  private rightDrag?: { x: number; y: number; menu?: MouseEvent };
  /** The left button is down on the chart itself, not on something that lies on it. The library moves the chart then. */
  private leftDrag?: { position: number };
  private panned = false;
  private samples: Sample[] = [];

  /** Before anything on the chart can take the mouse for itself. */
  private press = (e: MouseEvent) => {
    this.motion.stop();
    this.pressed = true;
    this.panned = false;
    this.samples = [];
    this.leftDrag = undefined;
    if (e.button !== 2) return;
    const { left, top } = this.box.getBoundingClientRect();
    const { width, height } = this.chart.paneSize();
    if (e.clientX - left >= width || e.clientY - top >= height) return;
    this.rightDrag = { x: e.clientX, y: e.clientY };
  };

  /** Only when nothing took it. */
  private grab = (e: MouseEvent) => {
    if (e.button !== 0) return;
    this.leftDrag = { position: this.position().position };
    this.soften();
  };

  private drag = (e: MouseEvent) => {
    if (!this.pressed) return;
    this.samples.push({ x: e.clientX, time: e.timeStamp });
    if (this.samples.length > SAMPLES) this.samples.shift();
    const { rightDrag } = this;
    if (!rightDrag) return;
    if (!(e.buttons & 2)) return this.cancelPan();
    const [x, y] = [e.clientX - rightDrag.x, e.clientY - rightDrag.y];
    const upToo = !this.chart.priceScale("right").options().autoScale;
    if (!this.panned && Math.hypot(x, upToo ? y : 0) < DRAG) return;
    this.panned = true;
    this.soften();
    this.motion.pan(x, upToo ? y : 0);
    this.rightDrag = { ...rightDrag, x: e.clientX, y: e.clientY };
  };

  /** Only while the user moves the chart. */
  private soften = () => void (this.prices.soft.on = this.motion.isSmooth);

  /** Moves the prices up or down with the mouse. */
  private movePrices = (pixels: number) => {
    const prices = this.prices.pricesBetween(-pixels, this.chart.paneSize().height - pixels);
    if (!prices || this.chart.priceScale("right").options().autoScale) return;
    this.startPrices = this.prices.onAxis(prices);
    this.restorePrices();
  };

  // Some browsers request the menu on press, others on release. Only a click should open it.
  private contextMenu = (e: MouseEvent) => {
    if (e.button !== 2 || (!this.rightDrag && !this.panned)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (this.rightDrag) this.rightDrag.menu = e;
  };

  private release = (e: MouseEvent) => {
    this.pressed = false;
    // Dragging an axis or something on the chart doesn't move the candles sideways, and then nothing glides.
    const slid = this.leftDrag ? Math.abs(this.position().position - this.leftDrag.position) > 1e-6 : this.rightDrag && this.panned;
    this.leftDrag = undefined;
    if (slid) this.motion.glide(speedOf(this.samples, e.timeStamp));
    if (e.button !== 2) return;
    const menu = this.rightDrag?.menu;
    this.rightDrag = undefined;
    if (menu && !this.panned) this.box.dispatchEvent(new MouseEvent("contextmenu", menu));
  };

  private cancelPan = () => {
    this.pressed = false;
    this.rightDrag = this.leftDrag = undefined;
    this.panned = false;
  };

  /** Shows the same candles in another way, without moving. */
  restyle(appearance: Appearance) {
    this.prices.change(appearance);
    this.shape();
    this.point();
  }

  /** Back to the newest candle at the usual zoom. */
  reset() {
    if (this.wanted) void this.open(this.wanted, START);
  }

  /** Shows what lies between two places on the chart. */
  zoom(from: Pixel, to: Pixel) {
    const time = this.chart.timeScale();
    const [first, last] = [from.x, to.x].map((x) => time.coordinateToLogical(x)!).sort((a, b) => a - b);
    const prices = this.prices.pricesBetween(Math.min(from.y, to.y), Math.max(from.y, to.y));
    if (prices) this.chart.priceScale("right").setAutoScale(false);
    time.setVisibleLogicalRange({ from: first, to: last });
    if (!prices) return;
    this.startPrices = this.prices.onAxis(prices, first);
    this.restorePrices();
  }

  /**
   * Does something that can make the price axis wider or narrower, without moving what is in the middle. Otherwise the
   * chart would be a little further every time the page opens.
   */
  hold(change: () => void) {
    const waiting = this.held !== undefined;
    // Asking where it is while the axis is changing would already count as having moved.
    if (!waiting && !this.pressed) {
      const place = this.whereAmI();
      if (place.time !== null) this.held = { place, ...this.position() };
    }
    change();
    if (this.held && !waiting) requestAnimationFrame(this.settle);
  }

  /** The axis has its new width in the next frame. Several changes can come before that. */
  private settle = () => {
    if (this.moving !== undefined) return void requestAnimationFrame(this.settle);
    const { held } = this;
    this.held = undefined;
    const { position, spacing, width } = this.position();
    // Meanwhile it went somewhere else.
    if (!held || this.pressed || this.place !== held.place || position !== held.position || spacing !== held.spacing || width === held.width) return;
    this.moveTo(position + (width - held.width) / 2 / spacing, spacing);
  };

  /** Loads the same candles again. */
  async refresh() {
    if (this.wanted) await this.open({ ...this.wanted, goto: undefined });
  }

  /** Which prices are on screen, if the user chose them. */
  whichPrices(): PriceRange | undefined {
    if (this.startPrices) return this.startPrices;
    const scale = this.chart.priceScale("right");
    return scale.options().autoScale ? undefined : (scale.getVisibleRange() ?? undefined);
  }

  /**
   * Changes symbol or interval, or starts or ends a replay. The old candles stay on screen until the new ones are here,
   * but never one that the replay doesn't show yet.
   */
  async open(view: View, start?: Place) {
    this.opening?.abort();
    this.wanted = view;
    this.motion.stop();
    if (view.clock !== this.view?.clock) this.stopPaging();
    if (view.clock) this.hideAfter(view.clock.now);
    this.prices.replay(view.clock);
    const { signal } = (this.opening = new AbortController());
    const load = () => this.load(view, signal, start);
    // The replay clock stands still meanwhile, so all answers are of the same time.
    await (view.clock ? view.clock.turn(load) : load());
  }

  private async load(view: View, signal: AbortSignal, start?: Place): Promise<void> {
    if (signal.aborted) return;
    const ask = (range: { before?: number; after?: number; limit: number }) =>
      getCandles(view.symbol.symbol, view.tf, range, signal, view.clock?.id);
    const goto = start ? undefined : view.goto;
    const { view: old } = this;
    /** The same prices, so a part of them that the user chose stays on screen. */
    const same = !start && !goto && old?.symbol.symbol === view.symbol.symbol && old.clock === view.clock;
    let place: Place & { bars?: number } = start ?? this.whereAmI();
    if (goto && "time" in goto) place = { time: goto.time, offset: 0, spacing: place.spacing };
    if (goto && "range" in goto) place = { time: null, offset: 0, spacing: place.spacing };
    if (goto && "newest" in goto) place = { time: null, offset: goto.newest / place.spacing, spacing: place.spacing };
    try {
      const kept = same && old.tf !== view.tf ? await this.whatToKeep(old, signal) : undefined;
      if (signal.aborted) return;
      /** How many candles are newer than the last one in `older`. */
      let behind = 0;
      if (kept?.left) {
        place = { time: kept.left.time, offset: 0, spacing: kept.spacing };
      } else if (kept) {
        place = { time: null, offset: 0, spacing: kept.spacing };
        const { width } = this.position();
        if (width / kept.spacing - kept.distance > PAGE) {
          // Too far back for the newest candles.
          const found = await candleBack(view.symbol.symbol, view.tf, Math.floor(-kept.distance), signal, view.clock?.id);
          if (signal.aborted) return;
          if (found) [place.time, behind] = found;
        }
      }
      let newest: CandlePage, older: CandlePage, newer: CandlePage | undefined;
      if (place.time === null) {
        newest = older = await ask({ limit: PAGE });
      } else {
        // Together these are every candle around that time, each of them once.
        [newest, older, newer] = await Promise.all([
          ask({ limit: NEWEST }),
          ask({ before: place.time + 1, limit: PAGE }),
          ask({ after: place.time, limit: PAGE }),
        ]);
      }
      if (signal.aborted) return;
      const { clock } = view;
      if (clock && [newest, older, newer].some((page) => page && page.now !== clock.now)) {
        // Another tab moved it. These may be later than the time on screen.
        await clock.read();
        if (signal.aborted) return;
        this.hideAfter(clock.now);
        return this.load(view, signal, start);
      }
      if (goto && "range" in goto) place.bars = countIn(newest.candles, goto.range);
      this.stopPaging();
      this.view = view;
      this.candles = newer ? [...older.candles, ...newer.candles] : older.candles;
      this.newest = newest.candles.slice(-NEWEST);
      this.moreBefore = older.more_before;
      this.moreAfter = newer?.more_after ?? false;
      this.until = clock?.now ?? Infinity;
      const middle = Math.max(older.candles.length - 1, 0);
      this.show(kept ? this.keeping(kept, middle, behind) : this.around(place, middle), !same);
      this.kept = kept && { what: kept, place: this.place };
      this.events.onProblem(undefined);
    } catch (e) {
      if (!signal.aborted) this.events.onProblem((e as Error).message);
    }
  }

  /** Takes the candles away that weren't over yet at `now`, until the ones of that time are loaded. */
  private hideAfter(now: number) {
    if (!this.view || this.until <= now) return;
    this.until = now;
    this.kept = undefined;
    const { tf } = this.view;
    const seen = (list: Candle[]) => list.slice(0, list.findLastIndex(([time]) => endOf(time, tf) <= now) + 1);
    const place = this.whereAmI();
    // While it is moving, the chart doesn't know yet where it will be.
    const at = this.moving === undefined ? this.position() : undefined;
    const old = this.candles.length;
    this.candles = seen(this.candles);
    const removed = old - this.candles.length;
    if (removed) this.moreAfter = false;
    this.newest = this.moreAfter ? seen(this.newest) : this.candles.slice(-NEWEST);
    this.prices.show({ ...this.view, clock: this.wanted?.clock }, this.newest.at(-1));
    this.draw();
    this.place = place;
    if (removed && at) this.moveTo(at.position + removed, at.spacing);
    this.point();
  }

  /** Shows the loaded candles there. With `fit` the prices fill the height, otherwise the user's choice stays. */
  private show(spot: Spot, fit: boolean) {
    this.motion.stop();
    this.prices.show(this.view!, this.newest.at(-1));
    this.draw();
    if (fit) this.chart.priceScale("right").setAutoScale(true);

    const put = () => {
      const width = this.chart.timeScale().width();
      const { position, spacing, place } = spot(width);
      // Still the same place, however wide the chart is.
      if (this.kept?.place === this.place) this.kept.place = place;
      this.place = place;
      this.moveTo(position, spacing, () => {
        // Other prices can make the price axis wider or narrower, which moves the middle.
        if (this.restorePrices() || this.chart.timeScale().width() !== width) put();
      });
    };
    put();
  }

  /** Around the candle number `middle`, or at the newest. With `bars`, that many candles fill the width. */
  private around(place: Place & { bars?: number }, middle: number): Spot {
    const { bars } = place;
    return (width) => {
      const spacing = bars ? (width - RANGE_ROOM) / bars : place.spacing;
      const offset = bars ? RANGE_ROOM / spacing : place.offset;
      const half = (width / spacing - 1) / 2;
      const position = place.time === null ? offset : middle + offset + half - (this.candles.length - 1);
      return { position, spacing, place: { time: place.time, offset, spacing } };
    };
  }

  /** The zoom and distance from before the interval changed. Candle number `index` has `behind` newer ones. */
  private keeping({ tf, spacing, distance, left }: Kept, index: number, behind: number): Spot {
    const last = this.candles.length - 1;
    return (width) => {
      const screen = width / spacing - 1;
      let right = left ? index + left.offset + screen : index + behind + distance;
      // With too few candles for that, the oldest. But where the user began is always right.
      if (!left && !this.moreBefore && tf !== this.view!.tf) right = Math.max(right, Math.min(screen, last));
      return { position: right - last, spacing, place: this.placeAt(right - last, right - screen / 2, spacing) };
    };
  }

  private async whatToKeep(view: View, signal: AbortSignal): Promise<Kept> {
    const { kept } = this;
    if (kept && this.whereAmI() === kept.place && !kept.what.left === !this.keepLeft) return kept.what;
    const { position, spacing, width } = this.goal ? { ...this.position(), ...this.goal } : this.position();
    const last = this.candles.length - 1;
    const what = { tf: view.tf, spacing, distance: position };
    if (last < 0) return what;
    if (this.keepLeft) {
      const edge = last + position - (width / spacing - 1);
      const index = Math.min(Math.max(Math.round(edge), 0), last);
      return { ...what, left: { time: this.candles[index][0], offset: edge - index } };
    }
    if (!this.moreAfter) return what;
    const newer = await countNewer(view.symbol.symbol, view.tf, this.candles[last][0], signal, view.clock?.id);
    return { ...what, distance: position - newer };
  }

  /** Moves the chart in the next frame, together with everything else that changed. */
  private moveTo(position: number, spacing: number, then?: () => void) {
    const scale = this.chart.timeScale();
    this.goal = { position, spacing };
    scale.applyOptions({ barSpacing: spacing });
    scale.scrollToPosition(position, false);
    if (this.moving !== undefined) cancelAnimationFrame(this.moving);
    this.moving = requestAnimationFrame(() => {
      this.moving = this.goal = undefined;
      this.placed = this.position();
      then?.();
      if (this.moving !== undefined) return;
      this.point();
      this.events.onMove();
      void this.fill();
    });
  }

  /** Only after the prices were fitted once: the logarithmic axis chooses its formula while doing that. */
  private restorePrices() {
    const range = this.startPrices;
    if (!range) return false;
    this.startPrices = undefined;
    const scale = this.chart.priceScale("right");
    if (scale.options().mode === PriceScaleMode.Logarithmic) {
      // It reads a range in prices but wants it in its own logarithms, log10(price + 10^-shift) + shift. The shift
      // is a whole number that it doesn't tell, but a known logarithm gives it away.
      const known = 10;
      scale.setVisibleRange({ from: known, to: known + 1 });
      const shift = Math.round(known - Math.log10(scale.getVisibleRange()!.from));
      const logarithm = (price: number) => Math.log10(price + 10 ** -shift) + shift;
      scale.setVisibleRange({ from: logarithm(range.from), to: logarithm(range.to) });
    } else {
      scale.setVisibleRange(range);
    }
    return true;
  }

  private draw() {
    // First, because drawing already asks the legend which candle to show.
    this.shape();
    this.prices.draw(this.candles);
  }

  /** The legend tells what is drawn, which for Heikin Ashi isn't the real candle. */
  private shape() {
    this.shaped = this.prices.shape(this.candles);
    this.shapedNewest = this.prices.shape(this.newest);
  }

  private position() {
    const scale = this.chart.timeScale();
    return { position: scale.scrollPosition(), spacing: scale.options().barSpacing, width: scale.width() };
  }

  /**
   * The part of the history on screen. Until the user moves the chart this is exactly what was asked for, so going
   * through all intervals and back ends at the same candle, although a week can't say which minute was in the middle.
   */
  whereAmI(): Place {
    if (this.moving !== undefined) return this.place;
    const { position, spacing, width } = this.position();
    const range = this.chart.timeScale().getVisibleLogicalRange();
    if (!this.placed || !range || !this.candles.length) return this.place;
    const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
    if (same(position, this.placed.position) && same(spacing, this.placed.spacing) && width === this.placed.width) return this.place;

    this.place = this.placeAt(position, (range.from + range.to) / 2, spacing);
    this.placed = { position, spacing, width };
    return this.place;
  }

  /** That part, with candle number `middle` in the middle. */
  private placeAt(position: number, middle: number, spacing: number): Place {
    if (!this.candles.length || (!this.moreAfter && position >= 0)) return { time: null, offset: position, spacing };
    const index = Math.min(Math.max(Math.round(middle), 0), this.candles.length - 1);
    return { time: this.candles[index][0], offset: middle - index, spacing };
  }

  /** Loads more candles until there are enough on both sides of the visible part. */
  private async fill() {
    if (this.paging || this.retry !== undefined || this.moving !== undefined) return;
    // These candles are about to be replaced, and a replay must not be followed by ones without its limit.
    if (this.view?.clock !== this.wanted?.clock) return;
    const { signal } = (this.paging = new AbortController());
    try {
      const { clock } = this.view!;
      const next = () => this.loadMore(signal);
      while (!signal.aborted && this.missing()) await (clock ? clock.turn(next) : next());
      if (signal.aborted) return;
      this.paging = undefined;
    } catch (e) {
      if (signal.aborted) return;
      this.paging = undefined;
      this.events.onProblem((e as Error).message);
      this.retry = window.setTimeout(() => {
        this.retry = undefined;
        void this.fill();
      }, RETRY_MS);
    }
  }

  private async loadMore(signal: AbortSignal) {
    const side = this.missing();
    if (!side || signal.aborted) return;
    const { symbol, tf, clock } = this.view!;
    const range = side === "older" ? { before: this.candles[0][0] } : { after: this.candles.at(-1)![0] };
    const page = await getCandles(symbol.symbol, tf, { ...range, limit: PAGE }, signal, clock?.id);
    await this.motion.drawn();
    if (signal.aborted) return;
    if (clock && page.now !== clock.now) {
      await clock.read();
      void this.refresh();
      return;
    }
    this.add(side, page);
    this.events.onProblem(undefined);
  }

  /**
   * Moves the replay clock and shows what changed. Tells whether the clock moved. With `room`, a jump: the chart goes
   * to the newest candle and leaves that many pixels beside it. Going back over trades throws until `undo` says yes:
   * it is the revision that was asked about. If that isn't the session's any more, it throws too.
   */
  async move(clock: Clock, how: Move, room?: number, undo?: string) {
    this.motion.stopGlide();
    try {
      let complete = true;
      let stopped: string | null = null;
      const moved = await clock.send(async (revision) => {
        const jump = room !== undefined;
        const more = { ...(!jump && { tf: this.view!.tf }), ...(undo ? { undo: true, revision: undo } : { revision }) };
        const { candles, stopped: why, ...rest } = await moveSession(clock.id, { ...how, ...more });
        await this.motion.drawn();
        stopped = why;
        const before = clock.now;
        clock.set(rest);
        // Another session or none can be wanted by now, while this one's candles are still on screen.
        const mine = this.wanted?.clock === clock && this.view?.clock === clock;
        complete = !jump && candles !== null && mine && this.change(candles);
        if (complete) this.until = clock.now;
        else if (this.wanted?.clock === clock) this.hideAfter(clock.now);
        return clock.now !== before;
      });
      if (this.wanted?.clock !== clock) return false;
      if (complete) this.events.onProblem(undefined);
      // A jump that went nowhere leaves the chart where it is.
      else if (room === undefined) await this.open(this.wanted);
      else if (moved) await this.open({ ...this.wanted, goto: { newest: room } });
      if (stopped && this.wanted?.clock === clock) this.events.onProblem(stopped);
      return moved;
    } catch (e) {
      if (e instanceof Refusal && (e.status === 409 || (undo && e.status === 412))) throw e;
      if (this.wanted?.clock === clock) this.events.onProblem((e as Error).message);
      return false;
    }
  }

  /**
   * Puts these in place of the candles from the first of them on. False if that would leave a hole or too little for
   * the legend, so everything has to be loaded again.
   */
  private change(changed: Candle[]) {
    const from = changed[0][0];
    const upTo = (list: Candle[]) => {
      const end = list.findLastIndex(([time]) => time < from) + 1;
      return end === list.length && from > list.at(-1)![0] ? undefined : end;
    };
    this.kept = undefined;
    if (!this.newest.length || !this.candles.length) return false;
    const [end, newestEnd] = [upTo(this.candles), upTo(this.newest)];
    // The newest candles aren't loaded while the user looks at much older ones.
    if (end === undefined && !this.moreAfter) return false;
    if (end === undefined) {
      if (newestEnd === undefined) return false;
      this.newest = [...this.newest.slice(0, newestEnd), ...changed].slice(-NEWEST);
      if (this.newest.length < FEW) return false;
      this.shape();
      this.prices.show(this.view!, this.newest.at(-1));
      this.point();
      return true;
    }

    const place = this.whereAmI();
    const { position, spacing } = this.position();
    const range = this.chart.timeScale().getVisibleLogicalRange();
    const old = this.candles.length;
    const follow = place.time === null || (range !== null && range.to >= old - 1);
    if (end === 0) this.moreBefore = true;
    this.moreAfter = false;
    this.candles.splice(end, old - end, ...changed);
    this.newest = this.candles.slice(-NEWEST);
    this.shape();
    const removed = Math.max(old - this.candles.length, 0);
    this.prices.update(this.candles, end, old, follow);
    this.place = place;
    if (!follow && removed) {
      // The chart counts from the newest candle, and now that's an older one.
      this.moveTo(position + removed, spacing);
      return true;
    }
    // When it follows, the candle that was in the middle no longer is.
    this.placed = follow && place.time !== null ? { position: NaN, spacing, width: 0 } : this.position();
    this.dropOld();
    this.point();
    void this.fill();
    return true;
  }

  /** Shows where a replay would start if you clicked there. */
  cut = (at?: { x: number; y: number }) => this.prices.cut.set(at);

  /** The candle at x, as a place to start a replay. Right of the newest candle it's the newest. */
  startAt(x: number, exact = false): Start | undefined {
    const scale = this.chart.timeScale();
    const at = scale.coordinateToLogical(x);
    if (at === null || !this.view || !this.candles.length) return undefined;
    if (exact && !this.candles[at]) return undefined;
    const index = Math.min(Math.max(at, 0), this.candles.length - 1);
    const next = this.candles[index + 1];
    const time = next ? next[0] : (this.view.clock?.now ?? endOf(this.candles[index][0], this.view.tf));
    // At most half the screen stays empty.
    const right = scale.width() - (scale.logicalToCoordinate(index as Logical) ?? 0);
    return { time, room: Math.min(right, scale.width() / 2) };
  }

  private stopPaging() {
    this.paging?.abort();
    this.paging = undefined;
    clearTimeout(this.retry);
    this.retry = undefined;
  }

  private missing(): "older" | "newer" | undefined {
    const range = this.chart.timeScale().getVisibleLogicalRange();
    if (!range || !this.candles.length || this.moving !== undefined) return undefined;
    const margin = this.margin(range);
    if (this.moreBefore && range.from < margin) return "older";
    if (this.moreAfter && range.to > this.candles.length - margin) return "newer";
  }

  private margin = (range: { from: number; to: number }) => Math.max(1000, 2 * (range.to - range.from));

  /**
   * The chart counts its position from the last candle. It corrects that itself when candles are added at the right,
   * also in the middle of a drag, and nothing changes when they are added or removed at the left.
   */
  private add(side: "older" | "newer", page: CandlePage) {
    const place = this.whereAmI();
    if (side === "older") {
      this.candles = [...page.candles, ...this.candles];
      this.moreBefore = page.more_before;
      this.draw();
      const extra = this.extra();
      // Removing at the right does need a correction, which a drag would undo.
      if (extra > 0 && !this.pressed) {
        const { position, spacing } = this.position();
        this.candles = this.candles.slice(0, -extra);
        this.moreAfter = true;
        this.draw();
        this.place = place;
        this.moveTo(position + extra, spacing);
        return;
      }
    } else {
      const extra = this.extra(page.candles.length);
      if (extra > 0) {
        this.candles = this.candles.slice(extra);
        this.moreBefore = true;
        this.draw();
      }
      this.candles = [...this.candles, ...page.candles];
      this.moreAfter = page.more_after;
      this.draw();
    }
    this.place = place;
    this.placed = this.position();
    this.point();
  }

  /**
   * While a replay plays, candles only come. Once there is a page too many, the oldest go, as far as they aren't on
   * screen. Not one at a time, because then everything is drawn again.
   */
  private dropOld() {
    const range = this.chart.timeScale().getVisibleLogicalRange();
    const extra = this.extra();
    if (!range || extra < PAGE) return;
    const drop = Math.min(extra, Math.floor(range.from - this.margin(range)));
    if (drop < PAGE) return;
    this.candles = this.candles.slice(drop);
    this.moreBefore = true;
    this.draw();
  }

  /** How many candles are more than needed. Zoomed far out on a wide screen, more are kept. */
  private extra(coming = 0) {
    const range = this.chart.timeScale().getVisibleLogicalRange();
    const keep = Math.max(KEEP, range ? 3 * this.margin(range) + PAGE : 0);
    return this.candles.length + coming - keep;
  }

  /** Tells the legend which candle is under the mouse. Without one, or beside the candles, it's the newest. */
  private point() {
    if (!this.view) return;
    const index = this.mouseX === undefined ? null : this.chart.timeScale().coordinateToLogical(this.mouseX);
    const found = index !== null && this.shaped[index];
    const candle = found || this.shapedNewest.at(-1);
    const previous = found ? this.shaped[index - 1] : this.shapedNewest.at(-2);
    const { view, pointed } = this;
    if (pointed?.candle === candle && pointed?.previous === previous && pointed?.tf === view.tf) return;
    this.pointed = { ...view, candle, previous };
    this.events.onPoint(this.pointed);
  }
}
