import type { ISeriesPrimitive, ISeriesPrimitiveAxisView, IPrimitivePaneView, SeriesAttachedParameter, Time } from "lightweight-charts";
import { AXIS_TEXT, BACKGROUND, FONT } from "./theme";

/** The newest close as plain text on the price axis, with the symbol's name to its left. */
export class LastPrice implements ISeriesPrimitive<Time> {
  private chart?: SeriesAttachedParameter<Time, "Candlestick">;
  private last?: { ticker: string; close: number; text: string };

  attached(chart: SeriesAttachedParameter<Time>) {
    this.chart = chart as SeriesAttachedParameter<Time, "Candlestick">;
  }

  set(ticker: string, close: number, text: string) {
    this.last = { ticker, close, text };
    this.chart?.requestUpdate();
  }

  private y = () => (this.last && this.chart?.series.priceToCoordinate(this.last.close)) ?? null;

  private readonly axis: ISeriesPrimitiveAxisView = {
    coordinate: () => this.y() ?? -100,
    text: () => this.last?.text ?? "",
    textColor: () => AXIS_TEXT,
    backColor: () => BACKGROUND,
    visible: () => this.y() !== null,
    tickVisible: () => false,
  };

  private readonly name: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => ({
      draw: (target) =>
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          const y = this.y();
          if (y === null || !this.last || y < 0 || y > mediaSize.height) return;
          const inside = Math.min(Math.max(y, 7), mediaSize.height - 7);
          context.font = `12px ${FONT}`;
          context.fillStyle = AXIS_TEXT;
          context.textAlign = "right";
          context.textBaseline = "middle";
          context.fillText(this.last.ticker, mediaSize.width - 5, inside);
        }),
    }),
  };

  private readonly axisViews = [this.axis];
  private readonly views = [this.name];
  priceAxisViews = () => this.axisViews;
  paneViews = () => this.views;
}
