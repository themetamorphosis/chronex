import { arrowHead } from "./arrow";
import { signed, timeSpan } from "./spans";
import type { Tool } from "../model";
import { TREND_LINE } from "../../icons";

export const trendLine: Tool = {
  name: "trend-line",
  title: "Trend line",
  key: "Alt+T",
  icon: TREND_LINE,
  text: "optional",
  points: 2,
  lines: ([from, to]) => [[from, to]],
  always: true,
  labels: (points, style) => style.trend?.labels ? points.map(({ price }) => ({ price })) : [],
  shapes: ([a, b], { style: { trend } }) => ({
    lines: [...(trend?.startArrow ? arrowHead(b, a) : []), ...(trend?.endArrow ? arrowHead(a, b) : [])],
  }),
  notes: ([from, to], { points: [a, b], style: { trend } }, market) => {
    if (!trend) return [];
    const change = b.price - a.price;
    const fields = [];
    if (trend.angle) fields.push(signed(Math.atan2(from.y - to.y, to.x - from.x) * 180 / Math.PI, 1) + "°");
    if (trend.pips) fields.push(signed(change * 10 ** (market.decimals - 1), 1) + " pips");
    if (trend.percent) fields.push(signed(change / a.price * 100, 2) + "%");
    const [bars, duration] = timeSpan(a, b, market).split(", ");
    if (trend.bars) fields.push(bars);
    if (trend.duration) fields.push(duration);
    const above = to.y < from.y;
    return fields.length ? [{ at: { x: to.x, y: to.y + (above ? -14 : 14) }, above, lines: [fields.join(" · ")], color: "#dbdbdb" }] : [];
  },
};
