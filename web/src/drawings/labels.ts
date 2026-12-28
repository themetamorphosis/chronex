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

/** The rectangle a text takes. */
export function boxOf(label: Label) {
  ruler ??= document.createElement("canvas").getContext("2d")!;
  ruler.font = fontOf(label);
  const pad = label.plate ? PAD : 0;
  const width = Math.ceil(Math.max(...label.lines.map((line) => ruler!.measureText(line).width))) + 2 * pad;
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
  if (label.plate) {
    context.beginPath();
    context.roundRect(left, top, width, height, 4);
    context.fillStyle = label.color;
    context.fill();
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
