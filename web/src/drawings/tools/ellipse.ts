import type { Pixel, Tool } from "../model";
import { ELLIPSE } from "../../icons";

const PARTS = 120;

/** The first two points are the ends of one axis. It is as wide as the third point is away from that axis. */
export function ellipseOf([a, b, c]: Pixel[]) {
  const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const [x, y] = [(b.x - a.x) / 2, (b.y - a.y) / 2];
  const length = Math.hypot(x, y);
  // At a right angle to the axis, one pixel long.
  const [nx, ny] = length ? [-y / length, x / length] : [0, 1];
  const half = (c.x - middle.x) * nx + (c.y - middle.y) * ny;
  const at = (angle: number) => ({
    x: middle.x + x * Math.cos(angle) + nx * half * Math.sin(angle),
    y: middle.y + y * Math.cos(angle) + ny * half * Math.sin(angle),
  });
  return { at, around: Array.from({ length: PARTS }, (_, i) => at((2 * Math.PI * i) / PARTS)) };
}

export const ellipse: Tool = {
  name: "ellipse",
  title: "Ellipse",
  icon: ELLIPSE,
  points: 3,
  style: { fill: { color: "#90b8f4", opacity: 20 } },
  joined: true,
  lines: (points) => {
    const { around } = ellipseOf(points);
    return around.map((from, i) => [from, around[(i + 1) % PARTS]]);
  },
  shapes: (points, { style }) => ({ areas: [{ points: ellipseOf(points).around, fill: style.fill! }] }),
  handles: (points) => [points[0], points[1], ellipseOf(points).at(Math.PI / 2)],
};
