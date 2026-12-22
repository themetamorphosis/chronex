/** What is used like a drawing but never kept: measuring and zooming in. */
import type { Tool } from "../model";
import { arrow } from "./arrow";
import { beyond, sideways, upright } from "./ranges";
import { priceSpan, timeSpan } from "./spans";
import { MEASURE, ZOOM_IN } from "../../icons";

/** Up and down, as the buy and sell buttons (SPEC.md 1.1). */
const UP = "#2962ff";
const DOWN = "#f23645";
const SHADE = 20;

/** It stays until the next click on the chart. */
export const measure: Tool = {
  name: "measure",
  title: "Measure",
  icon: MEASURE,
  points: 2,
  passing: "stays",
  handles: () => [],
  always: true,
  shapes: ([from, to], { points: [a, b] }) => {
    const color = b.price < a.price ? DOWN : UP;
    const arrows = [upright(from, to), sideways(from, to)];
    return {
      lines: arrows.flatMap((line) => [line, ...arrow.head!(line)].map(([start, end]): [typeof start, typeof end, string, "solid"] => [start, end, color, "solid"])),
      boxes: [{ from, to, fill: { color, opacity: SHADE } }],
    };
  },
  notes: ([from, to], { points: [a, b] }, market) => [
    { ...beyond(from, to), color: b.price < a.price ? DOWN : UP, lines: [priceSpan(a, b, market), timeSpan(a, b, market)] },
  ],
};

export const zoomIn: Tool = {
  name: "zoom-in",
  title: "Zoom in",
  icon: ZOOM_IN,
  points: 2,
  passing: "zooms",
  handles: () => [],
  lines: ([a, b]) => {
    const [c, d] = [{ x: b.x, y: a.y }, { x: a.x, y: b.y }];
    return [[a, c], [c, b], [b, d], [d, a]];
  },
  boxes: ([from, to]) => [{ from, to, fill: { color: "#90b8f4", opacity: SHADE } }],
};
