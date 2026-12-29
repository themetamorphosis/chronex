import type { Pixel, Tool } from "../model";
import { ARROW } from "../../icons";

/** Of each of the two strokes of the head, in pixels, and how far they open to each side. */
const LENGTH = 12;
const OPEN = Math.PI / 7;

/** The two strokes at the end of a line that points somewhere. */
export function arrowHead(from: Pixel, to: Pixel): [Pixel, Pixel][] {
  if (from.x === to.x && from.y === to.y) return [];
  const back = Math.atan2(from.y - to.y, from.x - to.x);
  return [-OPEN, OPEN].map((turn) => [to, { x: to.x + LENGTH * Math.cos(back + turn), y: to.y + LENGTH * Math.sin(back + turn) }]);
}

export const arrow: Tool = {
  name: "arrow",
  title: "Arrow",
  icon: ARROW,
  text: "optional",
  points: 2,
  lines: ([from, to]) => [[from, to]],
  head: ([from, to]) => arrowHead(from, to),
};
