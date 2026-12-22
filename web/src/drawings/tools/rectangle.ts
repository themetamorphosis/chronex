import type { Point, Tool } from "../model";

/** For each handle the point it takes its time from and the one it takes its price from. The last four are edges. */
const HANDLES: [time?: number, price?: number][] = [[0, 0], [1, 1], [1, 0], [0, 1], [0], [1], [undefined, 0], [undefined, 1]];

export const rectangle: Tool = {
  name: "rectangle",
  title: "Rectangle",
  key: "Alt+Shift+R",
  icon: "M9 7h10M9 21h10M7.5 8.5v11M20.5 8.5v11M9 7a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M22 7a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M9 21a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M22 21a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0",
  points: 2,
  // On the chart's own background that is #e0e8f4 (SPEC.md 1.1), and it fits other backgrounds too.
  style: { width: 0, fill: { color: "#90b8f4", opacity: 20 } },
  lines: ([a, b]) => {
    const [c, d] = [{ x: b.x, y: a.y }, { x: a.x, y: b.y }];
    return [[a, c], [c, b], [b, d], [d, a]];
  },
  boxes: ([from, to], { fill }) => [{ from, to, fill: fill! }],
  handles: (points) =>
    HANDLES.map(([time, price]) => ({
      x: time === undefined ? (points[0].x + points[1].x) / 2 : points[time].x,
      y: price === undefined ? (points[0].y + points[1].y) / 2 : points[price].y,
      square: time === undefined || price === undefined,
    })),
  drag: (points, handle, to) => {
    const [time, price] = HANDLES[handle];
    return points.map((point, i): Point => {
      // The point itself where it can be, because it may be known which minute it was snapped to.
      if (i === time && i === price) return to;
      return { time: i === time ? to.time : point.time, price: i === price ? to.price : point.price };
    });
  },
  across: (points, handle) => {
    const [time, price] = HANDLES[handle];
    return time === undefined || price === undefined ? undefined : { time: points[1 - time].time, price: points[1 - price].price };
  },
};
