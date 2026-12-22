import type { Tool } from "../model";

export const verticalLine: Tool = {
  name: "vertical-line",
  title: "Vertical line",
  key: "Alt+V",
  icon: "M14 4v8M14 16v8M16 14a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  points: 1,
  rows: [{ name: "Time", time: true }],
  times: ([{ time }]) => [time],
  lines: ([{ x }], { height }) => [[{ x, y: 0 }, { x, y: height }]],
};
