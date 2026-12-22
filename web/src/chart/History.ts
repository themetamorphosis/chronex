import { PriceScaleMode, type IChartApi } from "lightweight-charts";
import { getCandles, type Candle, type CandlePage, type SymbolInfo } from "../api";
import type { Place, PriceRange } from "../memory";
import { countIn, type Range } from "../ranges";
import { START } from "./look";
import type { Appearance, Prices } from "./Prices";

export interface View {
  symbol: SymbolInfo;
  tf: string;
  /** Where to go. Without it the same date stays in view. */
  goto?: { range: Range } | { time: number };
}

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
const RETRY_MS = 2000;
/** Pixels right of the newest candle after picking a date range, so the symbol name doesn't cover candles. */
const RANGE_ROOM = 80;

/** Keeps the candles around the visible part loaded, and the visible part where the user left it. */
export class History {
  private view?: View;
  private candles: Candle[] = [];
  private newest: Candle[] = [];
  /** The same candles as the chart type draws them. */
  private shaped: Candle[] = [];
  private shapedNewest: Candle[] = [];
  private moreBefore = false;
  private moreAfter = false;

  private place: Place;
  /** Where the chart was put for `place`. While it's still there, the user hasn't moved it. */
  private placed?: { position: number; spacing: number; width: number };
  /** The frame in which the chart moves to where it was put. Until then it still reports its old position. */
  private moving?: number;

  private opening?: AbortController;
  private paging?: AbortController;
  private retry?: number;
  private mouseX?: number;
  private pointed?: Pointed;
  private pressed = false;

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
    window.addEventListener("mouseup", this.release);
  }

  dispose() {
    this.opening?.abort();
    this.stopPaging();
    if (this.moving !== undefined) cancelAnimationFrame(this.moving);
    this.box.removeEventListener("mousedown", this.press, true);
    window.removeEventListener("mouseup", this.release);
  }

  private press = () => void (this.pressed = true);
  private release = () => void (this.pressed = false);

  /** Shows the same candles in another way, without moving. */
  restyle(appearance: Appearance) {
    this.prices.change(appearance);
    this.shape();
    this.point();
  }

  /** Back to the newest candle at the usual zoom. */
  reset() {
    if (this.view) void this.open(this.view, START);
  }

  /** Which prices are on screen, if the user chose them. */
  whichPrices(): PriceRange | undefined {
    if (this.startPrices) return this.startPrices;
    const scale = this.chart.priceScale("right");
    return scale.options().autoScale ? undefined : (scale.getVisibleRange() ?? undefined);
  }

  /** Changes symbol or interval. The old candles stay on screen until the new ones are here. */
  async open(view: View, start?: Place) {
    this.opening?.abort();
    const { signal } = (this.opening = new AbortController());
    const ask = (range: { before?: number; after?: number; limit: number }) =>
      getCandles(view.symbol.symbol, view.tf, range, signal);
    const goto = start ? undefined : view.goto;
    let place: Place & { bars?: number } = start ?? this.whereAmI();
    if (goto && "time" in goto) place = { time: goto.time, offset: 0, spacing: place.spacing };
    if (goto && "range" in goto) place = { time: null, offset: 0, spacing: place.spacing };
    try {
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
      if (goto && "range" in goto) place.bars = countIn(newest.candles, goto.range);
      this.stopPaging();
      this.view = view;
      this.candles = newer ? [...older.candles, ...newer.candles] : older.candles;
      this.newest = newest.candles.slice(-NEWEST);
      this.moreBefore = older.more_before;
      this.moreAfter = newer?.more_after ?? false;
      this.show(place, Math.max(older.candles.length - 1, 0));
      this.events.onProblem(undefined);
    } catch (e) {
      if (!signal.aborted) this.events.onProblem((e as Error).message);
    }
  }

  /** With `bars`, that many candles fill the width. */
  private show(place: Place & { bars?: number }, middle: number) {
    this.prices.show(this.view!, this.newest.at(-1));
    this.draw();
    this.chart.priceScale("right").setAutoScale(true);

    const { bars } = place;
    this.place = place;
    const put = () => {
      const width = this.chart.timeScale().width();
      const spacing = bars ? (width - RANGE_ROOM) / bars : place.spacing;
      const offset = bars ? RANGE_ROOM / spacing : place.offset;
      this.place = { time: place.time, offset, spacing };
      const half = (width / spacing - 1) / 2;
      const position = place.time === null ? offset : middle + offset + half - (this.candles.length - 1);
      this.moveTo(position, spacing, () => {
        // Other prices can make the price axis wider or narrower, which moves the middle.
        if (this.restorePrices() || this.chart.timeScale().width() !== width) put();
      });
    };
    put();
  }

  /** Moves the chart in the next frame, together with everything else that changed. */
  private moveTo(position: number, spacing: number, then?: () => void) {
    const scale = this.chart.timeScale();
    scale.applyOptions({ barSpacing: spacing });
    scale.scrollToPosition(position, false);
    if (this.moving !== undefined) cancelAnimationFrame(this.moving);
    this.moving = requestAnimationFrame(() => {
      this.moving = undefined;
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

    if (!this.moreAfter && position >= 0) {
      this.place = { time: null, offset: position, spacing };
    } else {
      const middle = (range.from + range.to) / 2;
      const index = Math.min(Math.max(Math.round(middle), 0), this.candles.length - 1);
      this.place = { time: this.candles[index][0], offset: middle - index, spacing };
    }
    this.placed = { position, spacing, width };
    return this.place;
  }

  /** Loads more candles until there are enough on both sides of the visible part. */
  private async fill() {
    if (this.paging || this.retry !== undefined || this.moving !== undefined) return;
    const { signal } = (this.paging = new AbortController());
    try {
      for (let side = this.missing(); side; side = this.missing()) {
        const { symbol, tf } = this.view!;
        const range = side === "older" ? { before: this.candles[0][0] } : { after: this.candles.at(-1)![0] };
        const page = await getCandles(symbol.symbol, tf, { ...range, limit: PAGE }, signal);
        if (signal.aborted) return;
        this.add(side, page);
        this.events.onProblem(undefined);
      }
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
