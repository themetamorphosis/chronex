import type { Tool } from "../model";
import { HORIZONTAL_RAY } from "../../icons";

export const horizontalRay: Tool = {
  name: "horizontal-ray",
  title: "Horizontal ray",
  key: "Alt+J",
  icon: HORIZONTAL_RAY,
  text: "optional",
  points: 1,
  labels: ([{ price }]) => [{ price }],
  lines: ([from], { width }) => [[from, { x: Math.max(from.x, width), y: from.y }]],
};
