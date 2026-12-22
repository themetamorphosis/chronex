import { beyond } from "../geometry";
import type { Tool } from "../model";

export const extendedLine: Tool = {
  name: "extended-line",
  title: "Extended line",
  icon: "M4.5 23.5l4.4-4.4M11.1 16.9l5.8-5.8M19.1 8.9l4.4-4.4M11.5 18a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M19.5 10a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0",
  points: 2,
  lines: ([from, to], area) => [[beyond(to, from, area), beyond(from, to, area)]],
};
