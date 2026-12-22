import type { Tool } from "../model";

export const horizontalRay: Tool = {
  name: "horizontal-ray",
  title: "Horizontal ray",
  key: "Alt+J",
  icon: "M8.5 14H24M8.5 14a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  points: 1,
  labels: ([{ price }]) => [{ price }],
  lines: ([from], { width }) => [[from, { x: Math.max(from.x, width), y: from.y }]],
};
