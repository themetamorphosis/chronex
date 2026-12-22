import type { IPrimitivePaneView, ISeriesPrimitive, Logical, SeriesAttachedParameter, Time } from "lightweight-charts";

const BLUE = "#2962ff";
const SCISSORS = new Path2D(
  "M8.5 8.5L20 19M8.5 17.5L20 7M9 6.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M9 19.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0",
);

/** Choosing where a replay starts: a line with scissors at the candle under the mouse. Everything after it fades. */
export class CutLine implements ISeriesPrimitive<Time> {
  private chart?: SeriesAttachedParameter<Time>;
  private background = "";
  private at?: { x: number; y: number };

  /** `newest` is the place of the last candle: the line doesn't go past it. */
  constructor(private readonly newest: () => number) {}

  attached(chart: SeriesAttachedParameter<Time>) {
    this.chart = chart;
  }

  detached() {
    this.chart = undefined;
  }

  style(background: string) {
    this.background = background;
  }

  set(at?: { x: number; y: number }) {
    this.at = at;
    this.chart?.requestUpdate();
  }

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => ({
      draw: (target) =>
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          if (!this.at || !this.chart) return;
          const scale = this.chart.chart.timeScale();
          const index = scale.coordinateToLogical(this.at.x);
          if (index === null) return;
          const x = scale.logicalToCoordinate(Math.min(Math.max(index, 0), this.newest()) as Logical);
          if (x === null) return;
          const left = Math.round(x);
          context.globalAlpha = 0.7;
          context.fillStyle = this.background;
          const edge = x + scale.options().barSpacing / 2;
          context.fillRect(edge, 0, mediaSize.width - edge, mediaSize.height);
          context.globalAlpha = 1;
          context.fillStyle = BLUE;
          context.fillRect(left, 0, 1, mediaSize.height);
          context.beginPath();
          context.arc(left + 0.5, this.at.y, 14, 0, 2 * Math.PI);
          context.fill();
          context.translate(left + 0.5 - 12, this.at.y - 13);
          context.strokeStyle = "#ffffff";
          context.lineWidth = 1.5;
          context.stroke(SCISSORS);
        }),
    }),
  };

  private readonly views = [this.view];
  paneViews = () => this.views;
}
