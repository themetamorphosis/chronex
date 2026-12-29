import { beyond } from "../geometry";
import type { Tool } from "../model";
import { EXTENDED_LINE } from "../../icons";

export const extendedLine: Tool = {
  name: "extended-line",
  title: "Extended line",
  icon: EXTENDED_LINE,
  text: "optional",
  points: 2,
  lines: ([from, to], area) => [[beyond(to, from, area), beyond(from, to, area)]],
};
