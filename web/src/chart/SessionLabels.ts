import type { IPrimitivePaneView, ISeriesPrimitive, Logical, SeriesAttachedParameter, Time } from "lightweight-charts";
import { isDated, length } from "../intervals";
import { SESSIONS, type Starts } from "../sessions";
import { offsetAt } from "../zones";
import { FONT } from "./look";

/** Longer candles would put the labels too close to tell apart. */
const LONGEST = 60;
/** Pixels a day must be wide, for the same reason. */
const NARROWEST = 150;
const DAY = 86400;

/** Thin labels at the top of the time axis, under the candle in which a session starts. */
export class SessionLabels implements ISeriesPrimitive<Time> {
  private chart?: SeriesAttachedParameter<Time>;
  private starts?: Starts;

  /** The real start of a candle, not shifted for the timezone, and the chart's interval. */
  constructor(
    private readonly timeOf: (index: number) => number | undefined,
    private readonly interval: () => string | undefined,
  ) {}

  attached(chart: SeriesAttachedParameter<Time>) {
    this.chart = chart;
  }

  detached() {
    this.chart = undefined;
  }

  /** Without times nothing is shown. */
  set(starts?: Starts) {
    this.starts = starts;
    this.chart?.requestUpdate();
  }

  /** The sessions that start during this candle. */
  private startingIn(time: number, seconds: number) {
    return SESSIONS.filter(({ id, zone }) => {
      const [hours, minutes] = this.starts![id].split(":").map(Number);
      const until = (hours * 3600 + minutes * 60 - ((time + offsetAt(zone, time)) % DAY) + DAY) % DAY;
      return until < seconds;
    });
  }

  private readonly view: IPrimitivePaneView = {
    renderer: () => ({
      draw: (target) =>
        target.useMediaCoordinateSpace(({ context }) => {
          const tf = this.interval();
          if (!this.chart || !this.starts || !tf || isDated(tf) || length(tf) > LONGEST) return;
          const scale = this.chart.chart.timeScale();
          const range = scale.getVisibleLogicalRange();
          if (!range || (scale.options().barSpacing * DAY) / 60 / length(tf) < NARROWEST) return;
          context.font = `9px ${FONT}`;
          context.textAlign = "center";
          context.textBaseline = "top";
          for (let i = Math.max(Math.floor(range.from), 0); i <= range.to; i++) {
            const time = this.timeOf(i);
            if (time === undefined) break;
            const found = this.startingIn(time, length(tf) * 60);
            const x = found.length ? scale.logicalToCoordinate(i as Logical) : null;
            if (x === null) continue;
            context.fillStyle = found[0].color;
            context.fillText(found.map((s) => s.name).join(" · "), x, 0);
          }
        }),
    }),
  };

  private readonly views = [this.view];
  timeAxisPaneViews = () => this.views;
}
