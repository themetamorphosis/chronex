import type { Tool } from "../model";
import { brush } from "./brush";

/** A wide see-through brush. */
export const highlighter: Tool = {
  ...brush,
  name: "highlighter",
  title: "Highlighter",
  icon: "M8 17l9-10 5 4.5-9 10zM8 17l-1.5 5 6.5-.5M5 24.5h18",
  style: { color: "#e6474e", width: 20 },
  widths: [10, 20, 30, 40],
  alpha: 0.25,
};
