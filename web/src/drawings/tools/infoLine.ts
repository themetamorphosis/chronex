import type { Tool } from "../model";
import { priceSpan, signed, timeSpan } from "./spans";

/** From the line's end to its text. */
const ROOM = 14;
const PLATE = "#dbdbdb";

/** A trend line that says how far it goes: in price, in candles and time, and how steeply. */
export const infoLine: Tool = {
  name: "info-line",
  title: "Info line",
  icon: "M8.4 19.6L19.6 8.4M8.5 21a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M22.5 7a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M20 17.5v5M20 15v.01",
  points: 2,
  always: true,
  lines: ([from, to]) => [[from, to]],
  notes: ([from, to], { points: [a, b] }, market) => {
    // As it looks on screen, where up is a smaller y.
    const angle = Math.round((Math.atan2(from.y - to.y, to.x - from.x) * 180) / Math.PI);
    const above = to.y < from.y;
    return [
      {
        at: { x: to.x, y: to.y + (above ? -ROOM : ROOM) },
        above,
        color: PLATE,
        lines: [priceSpan(a, b, market), timeSpan(a, b, market), `${signed(angle, 0)}\u00b0`],
      },
    ];
  },
};
