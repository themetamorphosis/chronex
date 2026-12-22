import type { Pixel, Tool } from "../model";
import { arrow } from "./arrow";
import { priceSpan, timeSpan } from "./spans";

/** From the drawing to its text. */
const ROOM = 8;
const PLATE = "#dbdbdb";
/** The rectangle's color (SPEC.md 1.1). */
const FILL = { color: "#90b8f4", opacity: 20 };

const middle = (a: number, b: number) => (a + b) / 2;
/** Upwards or downwards through the middle, from the first point's price to the second's. */
export const upright = (a: Pixel, b: Pixel): [Pixel, Pixel] => [{ x: middle(a.x, b.x), y: a.y }, { x: middle(a.x, b.x), y: b.y }];
/** Sideways through the middle, from the first point's time to the second's. */
export const sideways = (a: Pixel, b: Pixel): [Pixel, Pixel] => [{ x: a.x, y: middle(a.y, b.y) }, { x: b.x, y: middle(a.y, b.y) }];
/** The two sides at the first and second price. */
export const levels = (a: Pixel, b: Pixel): [Pixel, Pixel][] => [[a, { x: b.x, y: a.y }], [{ x: a.x, y: b.y }, b]];
/** The two sides at the first and second time. */
export const posts = (a: Pixel, b: Pixel): [Pixel, Pixel][] => [[a, { x: a.x, y: b.y }], [{ x: b.x, y: a.y }, b]];
/** Where a text goes that is beyond the second point's price. */
export const beyond = (a: Pixel, b: Pixel) => {
  const above = b.y < a.y;
  return { at: { x: middle(a.x, b.x), y: b.y + (above ? -ROOM : ROOM) }, above };
};

export const priceRange: Tool = {
  name: "price-range",
  title: "Price range",
  icon: "M6 5.5h16M6 22.5h16M14 20V8M10.5 11.5L14 8l3.5 3.5",
  points: 2,
  style: { fill: FILL },
  always: true,
  lines: ([a, b]) => [...levels(a, b), upright(a, b)],
  head: ([a, b]) => arrow.head!(upright(a, b)),
  boxes: ([from, to], { fill }) => [{ from, to, fill: fill! }],
  notes: ([from, to], { points: [a, b] }, market) => [{ ...beyond(from, to), color: PLATE, lines: [priceSpan(a, b, market)] }],
};

export const dateRange: Tool = {
  name: "date-range",
  title: "Date range",
  icon: "M5.5 6v16M22.5 6v16M8 14h12M16.5 10.5L20 14l-3.5 3.5",
  points: 2,
  style: { fill: FILL },
  always: true,
  lines: ([a, b]) => [...posts(a, b), sideways(a, b)],
  head: ([a, b]) => arrow.head!(sideways(a, b)),
  boxes: ([from, to], { fill }) => [{ from, to, fill: fill! }],
  notes: ([from, to], { points: [a, b] }, market) => [
    { at: { x: middle(from.x, to.x), y: Math.max(from.y, to.y) + ROOM }, above: false, color: PLATE, lines: [timeSpan(a, b, market)] },
  ],
};
