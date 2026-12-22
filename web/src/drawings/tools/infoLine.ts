import { duration } from "../../format";
import type { Tool } from "../model";

/** From the line's end to its text. */
const ROOM = 14;
const PLATE = "#dbdbdb";

const signed = (value: number, decimals: number) => value.toFixed(decimals).replace("-", "\u2212");

/** A trend line that says how far it goes: in price, in candles and time, and how steeply. */
export const infoLine: Tool = {
  name: "info-line",
  title: "Info line",
  icon: "M8.4 19.6L19.6 8.4M8.5 21a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M22.5 7a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M20 17.5v5M20 15v.01",
  points: 2,
  always: true,
  lines: ([from, to]) => [[from, to]],
  notes: ([from, to], { points: [a, b] }, { decimals, placeOf }) => {
    const by = b.price - a.price;
    const bars = Math.round(placeOf(b.time) - placeOf(a.time));
    const span = `${b.time < a.time ? "\u2212" : ""}${duration(Math.abs(b.time - a.time))}`;
    // As it looks on screen, where up is a smaller y.
    const angle = Math.round((Math.atan2(from.y - to.y, to.x - from.x) * 180) / Math.PI);
    const above = to.y < from.y;
    return [
      {
        at: { x: to.x, y: to.y + (above ? -ROOM : ROOM) },
        above,
        color: PLATE,
        lines: [
          `${signed(by, decimals)} (${signed((by / a.price) * 100, 2)}%) ${signed(by * 10 ** (decimals - 1), 1)}`,
          `${signed(bars, 0)} bars, ${span}`,
          `${signed(angle, 0)}\u00b0`,
        ],
      },
    ];
  },
};
