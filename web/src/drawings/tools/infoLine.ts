import type { Tool } from "../model";
import { priceSpan, signed, timeSpan } from "./spans";
import { INFO_LINE } from "../../icons";

/** From the line's end to its text. */
const ROOM = 14;
const PLATE = "#dbdbdb";

/** A trend line that says how far it goes: in price, in candles and time, and how steeply. */
export const infoLine: Tool = {
  name: "info-line",
  title: "Info line",
  icon: INFO_LINE,
  text: "optional",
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
