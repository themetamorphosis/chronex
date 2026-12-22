import type { Pixel, Tool } from "../model";

/** How far the other line lies from the one through the first two points, so that it goes through the third. */
export function shiftOf([a, b, c]: Pixel[]): Pixel {
  // Beside an upright line there is no above or below.
  if (a.x === b.x) return { x: c.x - a.x, y: 0 };
  return { x: 0, y: c.y - a.y - ((b.y - a.y) * (c.x - a.x)) / (b.x - a.x) };
}

/** Its corners: along the first line, and back along the other one. */
function corners(points: Pixel[]) {
  const [a, b] = points;
  const by = shiftOf(points);
  const moved = ({ x, y }: Pixel) => ({ x: x + by.x, y: y + by.y });
  return [a, b, moved(b), moved(a)];
}

export const parallelChannel: Tool = {
  name: "parallel-channel",
  title: "Parallel channel",
  icon: "M5 17L19 5M9 23l14-12M7.5 19.5l2-1.7M11.5 16l2-1.7M15.5 12.5l2-1.7M19.5 9l1.5-1.3",
  points: 3,
  style: { fill: { color: "#90b8f4", opacity: 20 } },
  lines: (points) => {
    const [a, b, c, d] = corners(points);
    return [[a, b], [d, c]];
  },
  shapes: (points, { style }) => {
    const [a, b, c, d] = corners(points);
    const middle = (p: Pixel, q: Pixel) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
    return { areas: [{ points: [a, b, c, d], fill: style.fill! }], lines: [[middle(a, d), middle(b, c), undefined, "dashed"]] };
  },
  // The third one is on the other line, where that starts. Dragged, that line goes through the mouse.
  handles: (points) => [points[0], points[1], corners(points)[3]],
};
