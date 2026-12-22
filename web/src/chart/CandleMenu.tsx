import { useRef } from "react";
import { useDismiss } from "../toolbar/useDismiss";

interface Props {
  x: number;
  y: number;
  onReplay: () => void;
  onClose: () => void;
}

/** What a right click on a candle offers. */
export function CandleMenu({ x, y, onReplay, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, true, onClose);
  return (
    <div ref={box} className="menu candle-menu" role="menu" style={{ left: x, top: y }}>
      <button
        role="menuitem"
        onClick={() => {
          onClose();
          onReplay();
        }}
      >
        Replay from here
      </button>
    </div>
  );
}
