import type { Tool } from "../model";
import { BRUSH } from "../../icons";

export const brush: Tool = {
  name: "brush",
  title: "Brush",
  icon: BRUSH,
  points: 1,
  freehand: true,
  lines: (points) => points.slice(1).map((to, i) => [points[i], to]),
  handles: (points) => [points[0], points[points.length - 1]],
  rows: [],
};
