import { useLayoutEffect, useRef } from "react";
import { fontOf } from "./labels";
import { MOST_TEXT, type Drawing } from "./model";
import type { Painter } from "./Painter";
import type { Drawings } from "./Drawings";

interface Props {
  drawing: Drawing;
  drawings: Drawings;
  painter: Painter;
  initial: string;
  close: () => void;
}

/** A single undo step, regardless of how many keystrokes went into the label. */
export function InlineLabel({ drawing, drawings, painter, initial, close }: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const text = input.current!.value;
    if (save && text !== (drawing.style.text ?? "")) drawings.change(drawing.id, { style: { text } });
    close();
  };
  useLayoutEffect(() => {
    const field = input.current!;
    painter.editor = {
      id: drawing.id,
      place(label) {
        const { at, align, valign, size, color } = label;
        const dx = align === "center" ? "-50%" : align === "right" ? "-100%" : "0";
        const dy = valign === "middle" ? "-50%" : valign === "bottom" ? "-100%" : "0";
        Object.assign(field.style, {
          left: at.x + "px", top: at.y + "px", transform: `translate(${dx}, ${dy})`,
          font: fontOf(label), lineHeight: Math.round(size * 1.3) + "px", textAlign: label.lineAlign ?? align, color,
          whiteSpace: label.wrap ? "pre-wrap" : "pre", overflowWrap: "anywhere",
          width: label.wrap ? label.wrap + "px" : "auto", boxSizing: "content-box",
          padding: label.border || label.background ? "6px" : "0",
          backgroundColor: label.background ?? "transparent", borderRadius: "4px",
          boxShadow: label.border ? "inset 0 0 0 1px " + label.border : "none",
        });
      },
    };
    painter.repaint();
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    // Save before a new mousedown selects or starts dragging a drawing.
    const outside = (e: PointerEvent) => {
      if (e.target !== field) field.blur();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      painter.editor = undefined;
      painter.repaint();
    };
  }, [painter, drawing.id]);

  return (
    <textarea
      ref={input}
      className="inline-label"
      aria-label={drawing.tool === "rectangle" ? "Rectangle text" : "Words"}
      defaultValue={initial}
      rows={1}
      wrap={drawing.style.wrap ? "soft" : "off"}
      maxLength={MOST_TEXT}
      spellCheck={false}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          finish(e.key === "Enter");
        }
      }}
    />
  );
}
