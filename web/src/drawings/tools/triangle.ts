import type { Tool } from "../model";

export const triangle: Tool = {
  name: "triangle",
  title: "Triangle",
  icon: "M6 21L12 7l11 11z",
  points: 3,
  style: { fill: { color: "#90b8f4", opacity: 20 } },
  joined: true,
  lines: ([a, b, c]) => [[a, b], [b, c], [c, a]],
  shapes: (points, { style }) => ({ areas: [{ points, fill: style.fill! }] }),
};
