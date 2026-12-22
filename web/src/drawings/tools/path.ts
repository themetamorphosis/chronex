import type { Tool } from "../model";
import { arrowHead } from "./arrow";

export const path: Tool = {
  name: "path",
  title: "Path",
  icon: "M5 21l5-10 6 6 7-10M18.5 7.5L23 7v4.5",
  // At least. A click on the last one ends it.
  points: 2,
  open: true,
  joined: true,
  lines: (points) => points.slice(1).map((to, i) => [points[i], to]),
  head: (points) => arrowHead(points[points.length - 2], points[points.length - 1]),
  rows: [],
};
