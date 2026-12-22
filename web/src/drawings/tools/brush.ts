import type { Tool } from "../model";

export const brush: Tool = {
  name: "brush",
  title: "Brush",
  icon: "M5.5 21.5c3-1.5 3-7 7-9 3-1.3 6 1.5 4.7 4.7-1.5 4-7.5 4.3-11.7 4.3zM19.5 7c-2 2.5-1.2 5.2 1 4.8 1.8-.4 2.5-3 5-5.8",
  points: 1,
  freehand: true,
  lines: (points) => points.slice(1).map((to, i) => [points[i], to]),
  handles: (points) => [points[0], points[points.length - 1]],
  rows: [],
};
