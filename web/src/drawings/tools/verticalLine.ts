import type { Tool } from "../model";
import { VERTICAL_LINE } from "../../icons";

export const verticalLine: Tool = {
  name: "vertical-line",
  title: "Vertical line",
  key: "Alt+V",
  icon: VERTICAL_LINE,
  points: 1,
  rows: [{ name: "Time", time: true }],
  times: ([{ time }]) => [time],
  lines: ([{ x }], { height }) => [[{ x, y: 0 }, { x, y: height }]],
};
