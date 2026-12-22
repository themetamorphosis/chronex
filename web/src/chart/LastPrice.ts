import type { IPrimitivePaneView, ISeriesPrimitive, ISeriesPrimitiveAxisView, SeriesAttachedParameter, Time } from "lightweight-charts";
import { countdown } from "../zones";
import { FONT } from "./look";

interface Last {
  ticker: string;
  close: number;
  text: () => string;
  /** When its candle ends, in unix seconds. */
  end: number;
  /** The replay time. Without it, the real time counts. */
  now?: number;
}

interface Style {
  text: string;
  background: string;
  showLast: boolean;
  showCountdown: boolean;
}

/** Where the axis writes its own prices, and how far the countdown is below the last price. */
const AXIS_INSET = 10;
const LINE = 14;

/**
 * The newest close as plain text on the price axis, with the symbol's name to its left and below it how long its
 * candle still runs.
 */
export class LastPrice implements ISeriesPrimitive<Time> {
  private chart?: SeriesAttachedParameter<Time>;
  private last?: Last;
  private look?: Style;
  private readonly timer = setInterval(() => this.left() !== this.shownLeft && this.chart?.requestUpdate(), 250);
  private shownLeft = "";

  dispose() {
    clearInterval(this.timer);
  }

  attached(chart: SeriesAttachedParameter<Time>) {
    this.chart = chart;
  }

  detached() {
    this.chart = undefined;
  }

  set(last?: Last) {
    this.last = last;
    this.chart?.requestUpdate();
  }

  style(look: Style) {
    this.look = look;
    this.chart?.requestUpdate();
  }

  private y = () => (this.last && this.chart?.series.priceToCoordinate(this.last.close)) ?? null;
  /** Empty when the candle has ended, as it has in old prices. */
  private left = () => (this.last && this.look?.showCountdown ? countdown(this.last.end - (this.last.now ?? Date.now() / 1000)) : "");

  private readonly axis: ISeriesPrimitiveAxisView = {
    coordinate: () => this.y() ?? -100,
    text: () => this.last?.text() ?? "",
    textColor: () => this.look!.text,
    backColor: () => this.look!.background,
    visible: () => this.look!.showLast && this.y() !== null,
    tickVisible: () => false,
  };

  private readonly time: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => ({
      draw: (target) =>
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          const left = (this.shownLeft = this.left());
          const y = this.y();
          if (!left || y === null || y < 0 || y > mediaSize.height) return;
          context.fillStyle = this.look!.background;
          context.fillRect(0, y + LINE / 2, mediaSize.width, LINE);
          context.font = `12px ${FONT}`;
          context.fillStyle = this.look!.text;
          context.textAlign = "left";
          context.textBaseline = "middle";
          context.fillText(left, AXIS_INSET, y + LINE);
        }),
    }),
  };

  private readonly name: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => ({
      draw: (target) =>
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          const y = this.y();
          if (!this.look!.showLast || y === null || !this.last || y < 0 || y > mediaSize.height) return;
          const inside = Math.min(Math.max(y, 7), mediaSize.height - 7);
          context.font = `12px ${FONT}`;
          context.fillStyle = this.look!.text;
          context.textAlign = "right";
          context.textBaseline = "middle";
          context.fillText(this.last.ticker, mediaSize.width - 5, inside);
        }),
    }),
  };

  private readonly axisViews = [this.axis];
  private readonly axisPaneViews = [this.time];
  private readonly views = [this.name];
  priceAxisViews = () => this.axisViews;
  priceAxisPaneViews = () => this.axisPaneViews;
  paneViews = () => this.views;
}
