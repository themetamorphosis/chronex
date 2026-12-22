import { beyond } from "../geometry";
import type { Tool } from "../model";

export const ray: Tool = {
  name: "ray",
  title: "Ray",
  icon: "M7.6 20.4l5.3-5.3M15.1 12.9L23 5M8 21a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M15.5 14a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0",
  points: 2,
  lines: ([from, to], area) => [[from, beyond(from, to, area)]],
};
