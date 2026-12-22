import type { Tool } from "../model";

export const horizontalLine: Tool = {
  name: "horizontal-line",
  title: "Horizontal line",
  key: "Alt+H",
  icon: "M4 14h8M16 14h8M16 14a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  points: 1,
  rows: [{ name: "Price", price: true }],
  labels: ([{ price }]) => [{ price }],
  lines: ([{ y }], { width }) => [[{ x: 0, y }, { x: width, y }]],
};
