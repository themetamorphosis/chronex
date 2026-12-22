import type { IPrimitivePaneView, ISeriesPrimitive, ISeriesPrimitiveAxisView, Logical, SeriesAttachedParameter, Time } from "lightweight-charts";
import type { Fill } from "../api";
import { BUY, isBought, isEntry, keyOf, SELL, type Line } from "./lines";

/** How close to a line the mouse takes hold of it. */
const REACH = 5;

/** Draws the lines of orders and positions, their prices on the axis, and an arrow where something filled. */
export class TradeLines implements ISeriesPrimitive<Time> {
  /** After every drawing: how far down each line is, and the height of the chart without its time axis. */
  onDraw?: (places: Map<string, number>, height: number) => void;
  private chart?: SeriesAttachedParameter<Time>;
  private lines: Line[] = [];
  private fills: Fill[] = [];
  private axis: ISeriesPrimitiveAxisView[] = [];
  private background = "";

  constructor(
    /** The place of the candle a time belongs to, if it is loaded. */
    private readonly indexOf: (time: number) => number | undefined,
    private readonly text: (price: number) => string,
  ) {}

  attached(chart: SeriesAttachedParameter<Time>) {
    this.chart = chart;
  }

  detached() {
    this.chart = undefined;
  }

  style(background: string) {
    this.background = background;
  }

  set(lines: Line[], fills: Fill[]) {
    this.lines = lines;
    this.fills = fills;
    this.axis = lines.map(({ price, color }) => ({
      coordinate: () => this.y(price) ?? -100,
      text: () => this.text(price),
      textColor: () => "#ffffff",
      backColor: () => color,
      visible: () => this.y(price) !== null,
      tickVisible: () => false,
    }));
    this.chart?.requestUpdate();
  }

  priceAt = (y: number) => this.chart?.series.coordinateToPrice(y) ?? undefined;
  private y = (price: number) => this.chart?.series.priceToCoordinate(price) ?? null;

  /** The line that would be dragged from here. */
  near(y: number): Line | undefined {
    // Under the prices there can be panes of indicators.
    if (this.chart && y > this.chart.chart.paneSize().height) return undefined;
    const far = (line: Line) => Math.abs((this.y(line.price) ?? Infinity) - y);
    return this.lines.filter((line) => line.what !== "entry" && far(line) <= REACH).sort((a, b) => far(a) - far(b))[0];
  }

  hitTest(_x: number, y: number) {
    const line = this.near(y);
    return line ? { externalId: keyOf(line), zOrder: "top" as const, cursorStyle: "ns-resize" } : null;
  }

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => ({
      draw: (target) =>
        target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
          context.lineWidth = 1;
          this.drawFills(context, width);
          const places = new Map<string, number>();
          for (const line of this.lines) {
            const y = this.y(line.price);
            if (y === null) continue;
            places.set(keyOf(line), y);
            context.strokeStyle = line.color;
            context.setLineDash(line.dashed ? [5, 4] : []);
            context.beginPath();
            context.moveTo(0, Math.round(y) + 0.5);
            context.lineTo(width, Math.round(y) + 0.5);
            context.stroke();
          }
          context.setLineDash([]);
          this.onDraw?.(places, height);
        }),
    }),
  };

  /** Up from below where something was bought, down from above where it was sold. Entries are filled, exits hollow. */
  private drawFills(context: CanvasRenderingContext2D, width: number) {
    const scale = this.chart?.chart.timeScale();
    if (!scale) return;
    for (const fill of this.fills) {
      // A fill has the time at which its minute ended.
      const index = this.indexOf(fill.time - 60);
      const x = index === undefined ? null : scale.logicalToCoordinate(index as Logical);
      const y = this.y(fill.price);
      if (x === null || y === null || x < -6 || x > width + 6) continue;
      const bought = isBought(fill);
      const base = y + (bought ? 9 : -9);
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x - 5, base);
      context.lineTo(x + 5, base);
      context.closePath();
      context.strokeStyle = bought ? BUY : SELL;
      context.fillStyle = isEntry(fill) ? context.strokeStyle : this.background;
      context.fill();
      context.stroke();
    }
  }

  private readonly views = [this.view];
  paneViews = () => this.views;
  priceAxisViews = () => this.axis;
}
