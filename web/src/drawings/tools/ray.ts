import { beyond } from "../geometry";
import type { Tool } from "../model";
import { RAY } from "../../icons";

export const ray: Tool = {
  name: "ray",
  title: "Ray",
  icon: RAY,
  text: "optional",
  points: 2,
  lines: ([from, to], area) => [[from, beyond(from, to, area)]],
};
