import type { Tool } from "../model";
import { brush } from "./brush";
import { HIGHLIGHTER } from "../../icons";

/** A wide see-through brush. */
export const highlighter: Tool = {
  ...brush,
  name: "highlighter",
  title: "Highlighter",
  icon: HIGHLIGHTER,
  style: { color: "#e6474e", width: 20 },
  widths: [10, 20, 30, 40],
  alpha: 0.25,
};
