import type { Tool } from "../model";
import { HORIZONTAL_LINE } from "../../icons";

export const horizontalLine: Tool = {
  name: "horizontal-line",
  title: "Horizontal line",
  key: "Alt+H",
  icon: HORIZONTAL_LINE,
  text: "optional",
  points: 1,
  rows: [{ name: "Price", price: true }],
  labels: ([{ price }]) => [{ price }],
  lines: ([{ y }], { width }) => [[{ x: 0, y }, { x: width, y }]],
};
