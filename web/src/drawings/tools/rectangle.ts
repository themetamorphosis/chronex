import type { Label, Pixel, Point, Shapes, Style, Tool } from "../model";
import { EMPTY } from "./text";
import { RECTANGLE } from "../../icons";

/** For each handle the point it takes its time from and the one it takes its price from. The last four are edges. */
const HANDLES: [time?: number, price?: number][] = [[0, 0], [1, 1], [1, 0], [0, 1], [0], [1], [undefined, 0], [undefined, 1]];

/** The original corners can cross while resizing, and the price axis can be inverted. */
function resizeCursor(points: Pixel[], time?: number, price?: number) {
  if (time === undefined) return "ns-resize";
  if (price === undefined) return "ew-resize";
  const right = points[time].x >= points[1 - time].x;
  const down = points[price].y >= points[1 - price].y;
  return right === down ? "nwse-resize" : "nesw-resize";
}

/** Both the editable field and the painted label use the same anchor. */
export function rectangleLabel([a, b]: Pixel[], style: Style, ink: string): Label {
  const { align = "center", placement = "inside", size = 14, bold, italic } = style;
  const x = align === "center" ? (a.x + b.x) / 2 : align === "left" ? Math.min(a.x, b.x) + 8 : Math.max(a.x, b.x) - 8;
  const y = placement === "inside" ? (a.y + b.y) / 2 : placement === "above" ? Math.min(a.y, b.y) - 6 : Math.max(a.y, b.y) + 6;
  const valign = placement === "inside" ? "middle" : placement === "above" ? "bottom" : "top";
  return { at: { x, y }, align, valign, lineAlign: align, lines: (style.text ?? "").split("\n"), size, bold, italic, color: style.textColor ?? ink };
}

export const rectangle: Tool = {
  name: "rectangle",
  title: "Rectangle",
  key: "Alt+Shift+R",
  icon: RECTANGLE,
  points: 2,
  text: "optional",
  // The outline, fill and middle line share the projected edges. Handles stay on the anchors.
  style: { width: 0, textColor: "#ab47bc", fill: { color: "#90b8f4", opacity: 20 } },
  lines: () => [],
  shapes: (pixels, { style, points }, view) => {
    const [a, b] = pixels;
    const left = Math.min(a.x, b.x, style.extendLeft ? 0 : Infinity);
    const right = Math.max(a.x, b.x, style.extendRight ? view.width : -Infinity);
    const from = { x: left, y: a.y }, to = { x: right, y: b.y };
    const c = { x: right, y: a.y }, d = { x: left, y: b.y };
    const lines: NonNullable<Shapes["lines"]> = [];
    if (style.width) {
      lines.push([from, c], [d, to]);
      if (!style.extendLeft) lines.push([from, d]);
      if (!style.extendRight) lines.push([c, to]);
    }
    if (style.middle) {
      const y = view.y((points[0].price + points[1].price) / 2);
      const { color, width, dash } = style.middle;
      if (y !== null) lines.push([{ x: left, y }, { x: right, y }, color, dash, width]);
    }
    const shapes: Shapes = { lines, boxes: [{ from, to, fill: style.fill! }] };
    const label = rectangleLabel(pixels, style, view.ink);
    if (style.text?.trim()) shapes.texts = [label];
    else if (view.open && Math.abs(a.x - b.x) >= 70 && Math.abs(a.y - b.y) >= 28) {
      shapes.texts = [{ ...label, lines: [EMPTY], color: "#888888", size: 13 }];
    }
    return shapes;
  },
  handles: (points) =>
    HANDLES.map(([time, price]) => ({
      x: time === undefined ? (points[0].x + points[1].x) / 2 : points[time].x,
      y: price === undefined ? (points[0].y + points[1].y) / 2 : points[price].y,
      square: time === undefined || price === undefined,
      cursor: resizeCursor(points, time, price),
    })),
  drag: (points, handle, to) => {
    const [time, price] = HANDLES[handle];
    return points.map((point, i): Point => {
      // The point itself where it can be, because it may be known which minute it was snapped to.
      if (i === time && i === price) return to;
      return { time: i === time ? to.time : point.time, price: i === price ? to.price : point.price };
    });
  },
  across: (points, handle) => {
    const [time, price] = HANDLES[handle];
    return time === undefined || price === undefined ? undefined : { time: points[1 - time].time, price: points[1 - price].price };
  },
};
