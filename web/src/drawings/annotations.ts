import type { Label, Pixel, Style } from "./model";
import { clip } from "./geometry";
import { EMPTY } from "./tools/text";

/** Anchor the label to the visible portion of the line, including rays whose origin is off screen. */
export function lineLabel(lines: [Pixel, Pixel][], style: Style, ink: string, width: number, height: number): Label | undefined {
  let segment = lines[0];
  if (lines.length === 2 && style.channelLine === "second") segment = lines[1];
  if (lines.length === 2 && style.channelLine === "middle") {
    const middle = (i: number) => ({ x: (lines[0][i].x + lines[1][i].x) / 2, y: (lines[0][i].y + lines[1][i].y) / 2 });
    segment = [middle(0), middle(1)];
  }
  const visible = segment && clip(segment, width, height, 0);
  if (!visible) return;
  const [a, b] = visible.sort((a, b) => a.x - b.x);
  const align = style.align ?? "center";
  const ratio = align === "left" ? 0 : align === "right" ? 1 : 0.5;
  const below = style.placement === "below";
  const empty = !style.text?.trim();
  return {
    at: { x: a.x + ratio * (b.x - a.x) + (0.5 - ratio) * 20, y: a.y + ratio * (b.y - a.y) + (below ? 8 : -8) },
    align, lineAlign: align, valign: below ? "top" : "bottom",
    lines: empty ? [EMPTY] : style.text!.split("\n"), size: style.size ?? 14,
    color: empty ? "#888888" : style.textColor ?? ink, bold: style.bold, italic: style.italic,
  };
}
