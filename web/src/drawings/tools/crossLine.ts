import type { Tool } from "../model";
import { horizontalLine } from "./horizontalLine";
import { verticalLine } from "./verticalLine";
import { CROSS_LINE } from "../../icons";

export const crossLine: Tool = {
  name: "cross-line",
  title: "Cross line",
  key: "Alt+C",
  icon: CROSS_LINE,
  points: 1,
  labels: horizontalLine.labels,
  times: verticalLine.times,
  lines: (points, area) => [...horizontalLine.lines!(points, area), ...verticalLine.lines!(points, area)],
};
