/** What is used like a drawing but never kept: measuring and zooming in. */
import type { Tool } from "../model";
import { arrow } from "./arrow";
import { beyond, sideways, upright } from "./ranges";
import { priceSpan, timeSpan } from "./spans";

/** Up and down, as the buy and sell buttons (SPEC.md 1.1). */
const UP = "#2962ff";
const DOWN = "#f23645";
const SHADE = 20;

/** It stays until the next click on the chart. */
export const measure: Tool = {
  name: "measure",
  title: "Measure",
  icon: "M5 18.5L18.5 5l4.5 4.5L9.5 23zM8.5 15l2 2M11.5 12l3.5 3.5M14.5 9l2 2",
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
  icon: "M19.500 12.500a7 7 0 1 1-14 0 7 7 0 0 1 14 0M17.500 17.500L23 23M9.500 12.500h6M12.500 9.500v6",
  points: 2,
  passing: "zooms",
  handles: () => [],
  lines: ([a, b]) => {
    const [c, d] = [{ x: b.x, y: a.y }, { x: a.x, y: b.y }];
    return [[a, c], [c, b], [b, d], [d, a]];
  },
  boxes: ([from, to]) => [{ from, to, fill: { color: "#90b8f4", opacity: SHADE } }],
};
