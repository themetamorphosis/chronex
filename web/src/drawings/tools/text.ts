import type { Label, Tool } from "../model";

export const SIZES = [12, 14, 16, 20, 24, 32, 40];
/** Shown until something is typed in, so that an empty one can be seen and taken hold of. */
export const EMPTY = "Add text";
/** From the point of a note up to the lower edge of its text. */
const ABOVE = 30;

const linesOf = (text: string | undefined) => (text?.trim() ? text.split("\n") : [EMPTY]);

/** Words on the chart, their top left corner at the point. */
export const textTool: Tool = {
  name: "text",
  title: "Text",
  icon: "M6.5 9.5v-3h15v3M14 6.5v15M11 21.5h6",
  points: 1,
  text: true,
  style: { size: 14, text: "" },
  shapes: ([at], { style }, view) => ({
    texts: [{ at, align: "left", valign: "top", lines: linesOf(style.text), color: view.ink, size: style.size! } satisfies Label],
  }),
};

/** A pin that shows its words while the mouse is on it or it is selected. */
export const noteTool: Tool = {
  name: "note",
  title: "Note",
  icon: "M7 5.5h14v12l-5 5H7zM16 22.5v-5h5M10 10h8M10 14h8",
  points: 1,
  text: true,
  style: { size: 14, text: "", color: "#2962ff" },
  shapes: ([at], { style }, view) => ({
    pin: { at, color: view.ink },
    texts: view.open
      ? [{ at: { x: at.x, y: at.y - ABOVE }, align: "center", valign: "bottom", lines: linesOf(style.text), color: view.ink, size: style.size!, plate: true } satisfies Label]
      : [],
  }),
};
