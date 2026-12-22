import type { Tool } from "../model";
import { arrowHead } from "./arrow";
import { PATH } from "../../icons";

export const path: Tool = {
  name: "path",
  title: "Path",
  icon: PATH,
  // At least. A click on the last one ends it.
  points: 2,
  open: true,
  joined: true,
  lines: (points) => points.slice(1).map((to, i) => [points[i], to]),
  head: (points) => arrowHead(points[points.length - 2], points[points.length - 1]),
  rows: [],
};
