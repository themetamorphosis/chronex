/** The texts and pins of drawings: where they are, and drawing them. */
import { FONT } from "../chart/look";
import { textOn, type Label, type Pixel } from "./model";

/** Between a text on a plate and the edge of the plate. */
const PAD = 6;
/** Of a pin: its round head, and how far above the point that is. */
const HEAD = 8;
const HIGH = 16;

export const fontOf = ({ size, bold, italic }: Label) => `${italic ? "italic " : ""}${bold ? "bold " : ""}${size}px ${FONT}`;
let ruler: CanvasRenderingContext2D | undefined;

/** Wrap at word boundaries, falling back to characters for words wider than the box. */
export function wrapLabel(label: Label) {
  const max = label.wrap;
  if (!max) return label;
  ruler ??= document.createElement("canvas").getContext("2d")!;
  ruler.font = fontOf(label);
  const fits = (s: string) => ruler!.measureText(s).width <= max;
  const lines: string[] = [];
  for (const paragraph of label.lines) {
    let current = "";
    for (const word of paragraph.split(/(\s+)/)) {
      if (current && !fits(current + word)) {
        lines.push(current.trimEnd());
        current = "";
        if (!word.trim()) continue;
      }
      for (const char of word) {
        if (current && !fits(current + char)) {
          lines.push(current);
          current = "";
        }
        current += char;
      }
    }
    lines.push(current);
  }
  return { ...label, lines };
}

/** The rectangle a text takes. */
export function boxOf(label: Label) {
  ruler ??= document.createElement("canvas").getContext("2d")!;
  ruler.font = fontOf(label);
  const pad = label.plate || label.border || label.background ? PAD : 0;
  const width = (label.wrap ?? Math.ceil(Math.max(...label.lines.map((line) => ruler!.measureText(line).width)))) + 2 * pad;
  const height = label.lines.length * Math.round(label.size * 1.3) + 2 * pad;
  const { x, y } = label.at;
  const left = label.align === "left" ? x : label.align === "right" ? x - width : x - width / 2;
  const top = label.valign === "top" ? y : label.valign === "bottom" ? y - height : y - height / 2;
  return { left: Math.round(left), top: Math.round(top), width, height, pad };
}

export function onLabel({ x, y }: Pixel, label: Label) {
  const { left, top, width, height } = boxOf(label);
  return x >= left && x <= left + width && y >= top && y <= top + height;
}

export function drawLabel(context: CanvasRenderingContext2D, label: Label) {
  const { left, top, width, height, pad } = boxOf(label);
  if (label.plate || label.background || label.border) {
    context.beginPath();
    context.roundRect(left, top, width, height, 4);
    if (label.plate || label.background) {
      context.fillStyle = label.background ?? label.color;
      context.fill();
    }
    if (label.border) {
      context.lineWidth = 1;
      context.strokeStyle = label.border;
      context.stroke();
    }
  }
  context.font = fontOf(label);
  context.textAlign = label.lineAlign ?? "left";
  const x = left + (label.lineAlign === "center" ? width / 2 : label.lineAlign === "right" ? width - pad : pad);
  context.textBaseline = "middle";
  context.fillStyle = label.plate ? textOn(label.color) : label.color;
  const line = Math.round(label.size * 1.3);
  label.lines.forEach((text, i) => context.fillText(text, x, top + pad + line * (i + 0.5)));
}

export const onPin = ({ x, y }: Pixel, at: Pixel) => Math.hypot(x - at.x, y - (at.y - HIGH / 2)) <= HIGH * 0.75;

export function drawPin(context: CanvasRenderingContext2D, { x, y }: Pixel, color: string) {
  context.beginPath();
  context.moveTo(x, y);
  context.lineTo(x - HEAD * 0.87, y - HIGH + HEAD / 2);
  context.arc(x, y - HIGH, HEAD, (5 / 6) * Math.PI, Math.PI / 6);
  context.closePath();
  context.fillStyle = color;
  context.fill();
  context.beginPath();
  context.arc(x, y - HIGH, 3, 0, 2 * Math.PI);
  context.fillStyle = textOn(color);
  context.fill();
}
