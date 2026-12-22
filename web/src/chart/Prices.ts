import {
  HistogramSeries,
  MismatchDirection,
  PriceScaleMode,
  type IChartApi,
  type ISeriesApi,
  type SeriesType,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle } from "../api";
import * as format from "../format";
import { isDated } from "../intervals";
import { endOf, shifted } from "../zones";
import type { View } from "./History";
import { LastPrice } from "./LastPrice";
import { colors, THEMES, type Look, type ThemeName } from "./look";
import { heikinAshi, styleOf, type ChartType } from "./types";

export interface Appearance {
  type: ChartType;
  theme: ThemeName;
  look: Look;
  zone: string;
}

/** Draws the candles the way the user chose: type, colors and timezone. It never decides which candles. */
export class Prices {
  private readonly lastPrice = new LastPrice();
  private readonly middle = { updateAllViews: () => this.centerBaseline() };
  private series?: ISeriesApi<SeriesType>;
  private volume?: ISeriesApi<"Histogram">;
  private drawnType?: ChartType;
  private view?: View;
  private candles: Candle[] = [];
  private centering?: number;

  constructor(
    private readonly chart: IChartApi,
    private appearance: Appearance,
  ) {
    this.restyle();
  }

  dispose() {
    if (this.centering !== undefined) cancelAnimationFrame(this.centering);
    this.lastPrice.dispose();
  }

  /** The candles as this chart type shows them. */
  shape = (candles: Candle[]) => (this.appearance.type === "heikin" ? heikinAshi(candles) : candles);

  change(appearance: Appearance) {
    this.appearance = appearance;
    this.restyle();
  }

  private restyle() {
    const { chart, lastPrice } = this;
    const { type, theme, look } = this.appearance;
    chart.applyOptions(colors(theme, look));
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

    const { series: kind, options } = styleOf(type, look);
    if (type === this.drawnType) {
      this.series!.applyOptions(options);
      this.redraw();
      return;
    }
    // The new one is filled before the old one goes: without any candles the chart would lose its position.
    const old = this.series;
    this.series = chart.addSeries(kind, { ...options, priceLineVisible: false, lastValueVisible: false });
    // Columns start at 0, which would leave the prices themselves as one flat edge.
    if (type === "columns") this.series.applyOptions({ autoscaleInfoProvider: () => this.closesOnScreen() });
    this.drawnType = type;
    this.formatPrices();
    this.redraw();
    if (old) {
      old.detachPrimitive(lastPrice);
      old.detachPrimitive(this.middle);
      chart.removeSeries(old);
    }
    this.series.attachPrimitive(lastPrice);
    this.series.attachPrimitive(this.middle);
  }

  /** Changes symbol or interval. */
  show(view: View, newest?: Candle) {
    this.view = view;
    const dated = isDated(view.tf);
    this.chart.applyOptions({
      localization: { timeFormatter: dated ? format.crosshairDate : format.crosshairTime },
      timeScale: { timeVisible: !dated },
    });
    this.formatPrices();
    if (!newest) return;
    const [time, , , , close] = newest;
    this.lastPrice.set({
      ticker: format.ticker(view.symbol.symbol),
      close,
      text: () => this.priceText(close),
      end: endOf(time, view.tf),
    });
  }

  draw(candles: Candle[]) {
    this.candles = candles;
    this.redraw();
  }

  private redraw() {
    if (!this.view) return;
    const { type, look, zone } = this.appearance;
    const { item } = styleOf(type, look);
    const dated = isDated(this.view.tf);
    const times = this.candles.map(([time]) => (dated ? format.tradingDay(time) : shifted(time, zone)) as UTCTimestamp);
    // Emptied first, so that old and new times are never on the chart together, which would move it.
    this.volume?.setData([]);
    this.series!.setData(this.shape(this.candles).map((candle, i, all) => ({ time: times[i], ...item(candle, all[i - 1]) })));
    this.volume?.setData(
      this.candles.map(([, open, , , close, value], i) => ({
        time: times[i],
        value,
        color: close >= open ? look.volumeUp : look.volumeDown,
      })),
    );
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

  /** In percent the axis counts from the first candle on screen. */
  private priceText(price: number) {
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
