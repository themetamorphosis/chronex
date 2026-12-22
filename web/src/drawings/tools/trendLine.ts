import type { Tool } from "../model";

export const trendLine: Tool = {
  name: "trend-line",
  title: "Trend line",
  key: "Alt+T",
  icon: "M8.4 19.6L19.6 8.4M8.5 21a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M22.5 7a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0",
  points: 2,
  lines: ([from, to]) => [[from, to]],
};
