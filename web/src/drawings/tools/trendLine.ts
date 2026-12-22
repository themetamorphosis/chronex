import type { Tool } from "../model";
import { TREND_LINE } from "../../icons";

export const trendLine: Tool = {
  name: "trend-line",
  title: "Trend line",
  key: "Alt+T",
  icon: TREND_LINE,
  points: 2,
  lines: ([from, to]) => [[from, to]],
};
