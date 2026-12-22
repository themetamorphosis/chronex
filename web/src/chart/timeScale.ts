import {
  createChartEx,
  defaultHorzScaleBehavior,
  type ChartOptions,
  type DeepPartial,
  type IChartApi,
  type LocalizationOptions,
  type TickMark,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";

const Usual = defaultHorzScaleBehavior();
type Item = ReturnType<InstanceType<typeof Usual>["convertHorzItemToInternal"]>;
type Points = Parameters<InstanceType<typeof Usual>["fillWeightsForPoints"]>[0];

/**
 * The chart knows candles by their real times, which always go up. A clock in some city doesn't: when summer time ends
 * an hour comes twice, and in a few cities that is while the market is open. So only what is written on the axis, and
 * which of it is a new hour or day, goes by that clock.
 */
export class TimeScale extends Usual {
  /** What the clock shows at a real time, written as if it were UTC. */
  local = (time: number) => time;

  private shown = (item: Item) => this.convertHorzItemToInternal(this.local(Number(this.key(item))) as UTCTimestamp);

  override fillWeightsForPoints(points: Points, start: number) {
    // Only the one before the first new one matters, and there can be tens of thousands.
    const from = Math.max(start - 1, 0);
    const local = points.slice(from).map((point) => ({ ...point, time: this.shown(point.time) }));
    super.fillWeightsForPoints(local, start - from);
    for (let i = start; i < points.length; i++) points[i].timeWeight = local[i - from].timeWeight;
  }

  override formatTickmark(mark: TickMark, options: LocalizationOptions<Time>) {
    return super.formatTickmark({ ...mark, time: this.shown(mark.time) }, options);
  }

  /** The library remembers what it wrote for a time, and after choosing another timezone that is something else. */
  override cacheKey(item: Item) {
    return super.cacheKey(this.shown(item));
  }
}

export function makeChart(box: HTMLElement, options: DeepPartial<ChartOptions>) {
  const scale = new TimeScale();
  return { chart: createChartEx(box, scale, options) as IChartApi, scale };
}
