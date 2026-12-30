import {
  CrosshairMode,
  HistogramSeries,
  MismatchDirection,
  PriceScaleMode,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
  type ISeriesPrimitive,
  type Logical,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle } from "../api";
import type { Shown } from "../drawings/Painter";
import type { Current } from "../indicators/Values";
import * as format from "../format";
import { isDated } from "../intervals";
import { TradeLines } from "../trading/TradeLines";
import { endOf, shifted } from "../zones";
import { CutLine } from "./CutLine";
import type { View } from "./History";
import { LastPrice } from "./LastPrice";
import { colors, THEMES, type Look, type ThemeName } from "./look";
import { SoftPrices } from "./Motion";
import type { TimeScale } from "./timeScale";
import { heikinAshi, styleOf, type ChartType } from "./types";

export interface Appearance {
  type: ChartType;
  theme: ThemeName;
  look: Look;
  zone: string;
}

/** Something that shows more about the same candles. */
export interface Follower {
  /** Before the candles are replaced. */
  empty: () => void;
  /** After any of them changed. */
  changed: () => void;
  /** What it draws, under the drawings. */
  overlay: ISeriesPrimitive<Time>;
}

/** From this many changed candles on, drawing all of them again is quicker. */
const MANY = 200;

/** Draws the candles the way the user chose: type, colors and timezone. It never decides which candles. */
export class Prices {
  showCrosshair(show: boolean) {
    this.chart.applyOptions({ crosshair: { mode: show ? CrosshairMode.Normal : CrosshairMode.Hidden } });
  }

  readonly cut = new CutLine(() => this.candles.length - 1);
  readonly trades = new TradeLines(
    (time) => this.indexOf(time),
    (price) => this.priceText(price),
  );
  readonly soft = new SoftPrices(() => this.series?.applyOptions({}));
  private readonly lastPrice = new LastPrice();
  private readonly middle = { updateAllViews: () => this.centerBaseline() };
  private series?: ISeriesApi<SeriesType>;
  private volume?: ISeriesApi<"Histogram">;
  private drawnType?: ChartType;
  private drawing?: ReturnType<typeof styleOf>;
  private view?: View;
  private candles: Candle[] = [];
  /** While another timezone is being drawn. */
  private rezoned = false;
  private centering?: number;
  /** The start of the newest candle, also when that isn't loaded. */
  private newest?: number;
  /** The drawings. */
  private guest?: ISeriesPrimitive<Time>;
  /** The indicators. */
  private follower?: Follower;

  constructor(
    private readonly chart: IChartApi,
    scale: TimeScale,
    private appearance: Appearance,
  ) {
    scale.local = this.local;
    this.restyle();
  }

  dispose() {
    if (this.centering !== undefined) cancelAnimationFrame(this.centering);
    this.lastPrice.dispose();
    this.soft.dispose();
  }

  /** The candles as this chart type shows them. */
  shape = (candles: Candle[]) => (this.appearance.type === "heikin" ? heikinAshi(candles) : candles);

  change(appearance: Appearance) {
    this.rezoned = appearance.zone !== this.appearance.zone;
    this.appearance = appearance;
    this.restyle();
    this.rezoned = false;
  }

  private restyle() {
    this.soft.on = false;
    const { chart, lastPrice } = this;
    const { type, theme, look } = this.appearance;
    chart.applyOptions(colors(theme, look));
    this.cut.style(look.background);
    this.trades.style(look.background);
    lastPrice.style({
      text: THEMES[theme].axisText,
      background: look.background,
      showLast: look.showLast,
      showCountdown: look.showCountdown,
    });

    if (look.showVolume && !this.volume) {
      const options = { priceScaleId: "volume", priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "volume" } } as const;
      this.volume = chart.addSeries(HistogramSeries, options);
      this.volume.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
      this.volume.setSeriesOrder(0);
    } else if (!look.showVolume && this.volume) {
      chart.removeSeries(this.volume);
      this.volume = undefined;
    }

    this.drawing = styleOf(type, look);
    const { series: kind, options } = this.drawing;
    if (type === this.drawnType) {
      this.series!.applyOptions(options);
      this.redraw();
      return;
    }
    // The new one is filled before the old one goes: without any candles the chart would lose its position.
    const old = this.series;
    this.series = chart.addSeries(kind, { ...options, priceLineVisible: false, lastValueVisible: false });
    this.series.applyOptions({
      autoscaleInfoProvider: (usual: () => AutoscaleInfo | null) => {
        // Columns start at 0, which would leave the prices themselves as one flat edge.
        const fit = type === "columns" ? this.closesOnScreen() : usual();
        return fit?.priceRange ? { ...fit, priceRange: this.soft.next(fit.priceRange) } : fit;
      },
    });
    this.drawnType = type;
    this.formatPrices();
    this.redraw();
    if (old) {
      old.detachPrimitive(lastPrice);
      old.detachPrimitive(this.middle);
      old.detachPrimitive(this.cut);
      old.detachPrimitive(this.trades);
      if (this.follower) old.detachPrimitive(this.follower.overlay);
      if (this.guest) old.detachPrimitive(this.guest);
      chart.removeSeries(old);
    }
    this.series.attachPrimitive(lastPrice);
    this.series.attachPrimitive(this.middle);
    this.series.attachPrimitive(this.cut);
    this.series.attachPrimitive(this.trades);
    if (this.follower) this.series.attachPrimitive(this.follower.overlay);
    if (this.guest) this.series.attachPrimitive(this.guest);
  }

  attach(guest: ISeriesPrimitive<Time>) {
    this.guest = guest;
    this.series!.attachPrimitive(guest);
  }

  follow(follower: Follower) {
    this.follower = follower;
    this.series!.attachPrimitive(follower.overlay);
  }

  /** What indicators need to know. */
  current = (): Current | undefined => {
    const { view, candles } = this;
    if (!view || !candles.length) return undefined;
    const { symbol, decimals } = view.symbol;
    return { symbol, decimals, tf: view.tf, candles, session: view.clock?.id, now: view.clock?.now, averaged: this.appearance.type === "heikin" };
  };

  /** The prices the ends of the axis would have if what is between these heights now filled the chart. */
  pricesBetween(top: number, bottom: number) {
    const range = this.chart.priceScale("right").getVisibleRange();
    const height = this.chart.paneSize().height;
    // A selection without height says nothing about prices.
    if (!range || bottom - top < 8) return undefined;
    const base = this.percentBase();
    // The ends of the range keep their places on screen, which leaves the margins as they are.
    const after = (end: number) => {
      const y = this.series!.priceToCoordinate(base ? base * (1 + end / 100) : end);
      return y === null ? null : this.series!.coordinateToPrice(top + (y * (bottom - top)) / height);
    };
    const [from, to] = [after(range.from), after(range.to)];
    return from === null || to === null ? undefined : { from, to };
  }

  /**
   * The same range as the axis counts it, which in percent is from the first candle on screen. That is candle
   * number `first`, which the chart may only know in its next frame.
   */
  onAxis({ from, to }: { from: number; to: number }, first?: number) {
    const base = this.percentBase(first);
    const value = (price: number) => (base ? (price / base - 1) * 100 : price);
    return { from: value(from), to: value(to) };
  }

  /** The price that is 0% on the axis, if it counts in percent. */
  private percentBase(from: number | undefined = this.chart.timeScale().getVisibleLogicalRange()?.from) {
    if (from === undefined || this.chart.priceScale("right").options().mode !== PriceScaleMode.Percentage) return undefined;
    const first = this.series!.dataByIndex(Math.max(Math.floor(from), 0) as Logical, MismatchDirection.NearestRight);
    return first && ("close" in first ? first.close : "value" in first ? first.value : undefined);
  }

  /** What drawings need to know to find their place. */
  shown = (): Shown | undefined => {
    const { view, candles, newest, appearance } = this;
    if (!view || !candles.length || newest === undefined) return undefined;
    const { symbol, decimals } = view.symbol;
    const averaged = appearance.type === "heikin";
    return { symbol, decimals, tf: view.tf, session: view.clock?.id, now: view.clock?.now, candles, newest, background: appearance.look.background, averaged };
  };

  /** Changes symbol or interval. Without a newest candle there is no last price. */
  show(view: View, newest?: Candle) {
    this.soft.on = false;
    this.view = view;
    const dated = isDated(view.tf);
    this.chart.applyOptions({
      localization: { timeFormatter: (time: number) => (dated ? format.crosshairDate(time) : format.crosshairTime(this.local(time))) },
      timeScale: { timeVisible: !dated },
    });
    this.formatPrices();
    this.newest = newest?.[0];
    if (newest) this.setLast(newest);
    else this.lastPrice.set(undefined);
  }

  /**
   * The replay that the candles are for from now on, while its own ones are still loading. Whoever asks for more
   * about them must ask that session, or it could get later prices.
   */
  replay(clock?: View["clock"]) {
    if (!this.view || this.view.clock === clock) return;
    this.view = { ...this.view, clock };
    this.follower?.changed();
  }

  private setLast([time, , , , close]: Candle) {
    const { symbol, tf, clock } = this.view!;
    this.newest = time;
    this.lastPrice.set({
      ticker: format.ticker(symbol.symbol),
      close,
      text: () => this.priceText(close),
      end: endOf(time, tf),
      now: clock?.now,
    });
  }

  /**
   * After a move of the replay clock: the candles from `first` on are new. There were `old` of them before.
   * With `follow` the newest candle stays where it is on screen, otherwise the older ones do.
   */
  update(candles: Candle[], first: number, old: number, follow: boolean) {
    this.soft.on = false;
    this.candles = candles;
    this.setLast(candles.at(-1)!);
    const removed = Math.max(old - candles.length, 0);
    // The chart can only change its last candle and add new ones.
    const onlyTheEnd = first >= Math.min(old, candles.length) - 1;
    this.chart.timeScale().applyOptions({ shiftVisibleRangeOnNewBar: follow });
    if (!onlyTheEnd || candles.length - first > MANY || removed > MANY) {
      this.redraw();
    } else {
      if (removed) {
        this.follower?.empty();
        this.volume?.pop(removed);
        this.series!.pop(removed);
      }
      const shaped = this.shape(candles);
      for (let i = first; i < candles.length; i++) {
        this.series!.update(this.item(shaped, i));
        this.volume?.update(this.volumeItem(i));
      }
    }
    this.chart.timeScale().applyOptions({ shiftVisibleRangeOnNewBar: false });
    this.follower?.changed();
  }

  draw(candles: Candle[]) {
    this.candles = candles;
    this.redraw();
  }

  private redraw() {
    if (!this.view) return;
    // Emptied first, so that old and new times are never on the chart together, which would move it.
    this.volume?.setData([]);
    this.follower?.empty();
    const items = this.shape(this.candles).map((_, i, all) => this.item(all, i));
    if (this.rezoned && items.length) {
      // The library only looks again at which candle begins an hour or a day from the first one with another time.
      this.series!.setData([{ ...items[0], time: ((items[0].time as number) - 1) as UTCTimestamp }, ...items.slice(1)]);
    }
    this.series!.setData(items);
    this.volume?.setData(this.candles.map((_, i) => this.volumeItem(i)));
    this.follower?.changed();
  }

  /** By which the chart knows a candle: its real start, or its date. */
  timeOf(i: number) {
    const [time] = this.candles[i];
    return (isDated(this.view!.tf) ? format.tradingDay(time) : time) as UTCTimestamp;
  }

  /** What the chosen clock shows then. A date is the same on all of them. */
  private local = (time: number) => (this.view && isDated(this.view.tf) ? time : shifted(time, this.appearance.zone));

  /** The candle that has this minute in it, if it is loaded. */
  private indexOf(time: number) {
    let [from, to] = [0, this.candles.length];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (this.candles[middle][0] <= time) from = middle + 1;
      else to = middle;
    }
    // Later candles may not be loaded, and then the last one isn't the right one.
    if (from === 0 || (from === this.candles.length && endOf(this.candles[from - 1][0], this.view!.tf) <= time)) return undefined;
    return from - 1;
  }

  private item(shaped: Candle[], i: number) {
    return { time: this.timeOf(i), ...this.drawing!.item(shaped[i], shaped[i - 1]) };
  }

  private volumeItem(i: number) {
    const [, open, , , close, value] = this.candles[i];
    const { volumeUp, volumeDown } = this.appearance.look;
    return { time: this.timeOf(i), value, color: close >= open ? volumeUp : volumeDown };
  }

  private formatPrices() {
    if (!this.view) return;
    const { decimals } = this.view.symbol;
    const formatter = (value: number) => format.price(value, decimals);
    this.series!.applyOptions({ priceFormat: { type: "custom", minMove: 10 ** -decimals, formatter } });
  }

  private closesOnScreen() {
    const range = this.chart.timeScale().getVisibleLogicalRange();
    const closes = range ? this.candles.slice(Math.max(Math.floor(range.from), 0), Math.max(Math.ceil(range.to) + 1, 0)).map((c) => c[4]) : [];
    if (!closes.length) return null;
    const [minValue, maxValue] = [closes.reduce((a, b) => Math.min(a, b)), closes.reduce((a, b) => Math.max(a, b))];
    return { priceRange: { minValue, maxValue } };
  }

  /** As the crosshair writes it on the time axis. */
  timeText(time: number) {
    const dated = this.view && isDated(this.view.tf);
    return dated ? format.crosshairDate(format.tradingDay(time)) : format.crosshairTime(shifted(time, this.appearance.zone));
  }

  /** In percent the axis counts from the first candle on screen. */
  priceText(price: number) {
    const range = this.chart.timeScale().getVisibleLogicalRange();
    if (range && this.chart.priceScale("right").options().mode === PriceScaleMode.Percentage) {
      const first = this.series!.dataByIndex(Math.max(Math.floor(range.from), 0), MismatchDirection.NearestRight);
      const base = first && ("close" in first ? first.close : "value" in first ? first.value : undefined);
      if (base) return `${format.price(((price - base) / base) * 100, 2)}%`.replace("-", "\u2212");
    }
    return format.price(price, this.view!.symbol.decimals);
  }

  /** The base line stays halfway up the chart, also while scrolling and zooming. */
  private centerBaseline() {
    if (this.drawnType !== "baseline" || this.centering !== undefined) return;
    this.centering = requestAnimationFrame(() => {
      this.centering = undefined;
      if (this.drawnType !== "baseline") return;
      const series = this.series as ISeriesApi<"Baseline">;
      const half = this.chart.paneSize().height / 2;
      const price = series.coordinateToPrice(half);
      const now = series.priceToCoordinate(series.options().baseValue.price);
      if (price === null || (now !== null && Math.abs(now - half) < 0.5)) return;
      series.applyOptions({ baseValue: { type: "price", price } });
    });
  }
}
