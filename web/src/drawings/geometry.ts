import type { Pixel } from "./model";

type Line = [from: Pixel, to: Pixel];

/** From a point to a line that ends at both ends. */
export function distance({ x, y }: Pixel, [a, b]: Line) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = dx * dx + dy * dy;
  const part = length ? Math.min(Math.max(((x - a.x) * dx + (y - a.y) * dy) / length, 0), 1) : 0;
  return Math.hypot(x - a.x - part * dx, y - a.y - part * dy);
}

/**
 * The part of a line on screen, with some room around it. A line can be millions of pixels long on a short timeframe,
 * and drawing dashes for all of that would stop the browser.
 */
export function clip([a, b]: Line, width: number, height: number, room = 10): Line | undefined {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  let [from, to] = [0, 1];
  for (const [step, space] of [[-dx, a.x + room], [dx, width + room - a.x], [-dy, a.y + room], [dy, height + room - a.y]]) {
    if (step === 0 && space < 0) return undefined;
    if (step < 0) from = Math.max(from, space / step);
    if (step > 0) to = Math.min(to, space / step);
  }
  if (from > to) return undefined;
  const at = (part: number) => ({ x: a.x + part * dx, y: a.y + part * dy });
  return [at(from), at(to)];
}

/** The numbers of the points that matter: leaving out the others moves the line no more than `most`. */
export function simplify(points: Pixel[], most: number): number[] {
  const keep = new Set([0, points.length - 1]);
  const parts = [[0, points.length - 1]];
  for (let part = parts.pop(); part; part = parts.pop()) {
    const [from, to] = part;
    let [far, at] = [most, 0];
    for (let i = from + 1; i < to; i++) {
      const away = distance(points[i], [points[from], points[to]]);
      if (away > far) [far, at] = [away, i];
    }
    if (!at) continue;
    keep.add(at);
    parts.push([from, at], [at, to]);
  }
  return [...keep].sort((a, b) => a - b);
}

/** Which of the eight directions from `from` is nearest: -1, 0 or 1 to the right and down. */
export function direction(from: Pixel, to: Pixel): [right: number, down: number] {
  const angle = (Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) * Math.PI) / 4;
  return [Math.round(Math.cos(angle)), Math.round(Math.sin(angle))];
}

/** Far along the ray from `from` through `through`: beyond the whole chart. */
export function beyond(from: Pixel, through: Pixel, { width, height }: { width: number; height: number }): Pixel {
  const [dx, dy] = [through.x - from.x, through.y - from.y];
  const length = Math.hypot(dx, dy);
  if (!length) return from;
  // Nothing on the chart is farther from `from` than this.
  const reach = (Math.hypot(from.x, from.y) + width + height) / length;
  return { x: from.x + dx * reach, y: from.y + dy * reach };
}
