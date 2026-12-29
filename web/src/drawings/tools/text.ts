import { wrapLabel } from "../labels";
import type { Label, Tool } from "../model";
import { NOTE, TEXT } from "../../icons";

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
  icon: TEXT,
  points: 1,
  text: true,
  style: { size: 14, text: "" },
  shapes: ([at], { style }, view) => ({
    texts: [wrapLabel({ at, align: "left", valign: "top", lines: linesOf(style.text), color: view.ink, size: style.size!,
      lineAlign: style.align, bold: style.bold, italic: style.italic, wrap: style.wrap, background: style.textBackground, border: style.textBorder })],
  }),
};

/** A pin that shows its words while the mouse is on it or it is selected. */
export const noteTool: Tool = {
  name: "note",
  title: "Note",
  icon: NOTE,
  points: 1,
  text: true,
  style: { size: 14, text: "", color: "#2962ff" },
  shapes: ([at], { style }, view) => ({
    pin: { at, color: view.ink },
    texts: view.open
      ? [{ at: { x: at.x, y: at.y - ABOVE }, align: "center", valign: "bottom", lines: linesOf(style.text), color: view.ink, size: style.size!, lineAlign: style.align, bold: style.bold, italic: style.italic, plate: true } satisfies Label]
      : [],
  }),
};
