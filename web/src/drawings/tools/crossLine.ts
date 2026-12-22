import type { Tool } from "../model";
import { horizontalLine } from "./horizontalLine";
import { verticalLine } from "./verticalLine";

export const crossLine: Tool = {
  name: "cross-line",
  title: "Cross line",
  key: "Alt+C",
  icon: "M4 14h8M16 14h8M14 4v8M14 16v8M16 14a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  points: 1,
  labels: horizontalLine.labels,
  times: verticalLine.times,
  lines: (points, area) => [...horizontalLine.lines!(points, area), ...verticalLine.lines!(points, area)],
};
