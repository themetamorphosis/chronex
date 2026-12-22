import type { Tool } from "../model";
import { TRIANGLE } from "../../icons";

export const triangle: Tool = {
  name: "triangle",
  title: "Triangle",
  icon: TRIANGLE,
  points: 3,
  style: { fill: { color: "#90b8f4", opacity: 20 } },
  joined: true,
  lines: ([a, b, c]) => [[a, b], [b, c], [c, a]],
  shapes: (points, { style }) => ({ areas: [{ points, fill: style.fill! }] }),
};
