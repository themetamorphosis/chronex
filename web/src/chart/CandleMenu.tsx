import { useRef } from "react";
import { useDismiss } from "../toolbar/useDismiss";

interface Props {
  x: number;
  y: number;
  /** Opens upwards, for the lower half of the chart. */
  up: boolean;
  /** Only on a candle. */
  onReplay?: () => void;
  /** While replaying: the orders that fit the price under the mouse. */
  orders: [title: string, open: () => void][];
  onClose: () => void;
}

/** What a right click on the chart offers. */
export function CandleMenu({ x, y, up, onReplay, orders, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, true, onClose);
  return (
    <div ref={box} className="menu candle-menu" role="menu" style={{ left: x, top: y, transform: up ? "translateY(-100%)" : undefined }}>
      {[...orders, ...(onReplay ? [["Replay from here", onReplay] as const] : [])].map(([title, choose]) => (
        <button
          key={title}
          role="menuitem"
          onClick={() => {
            onClose();
            choose();
          }}
        >
          {title}
        </button>
      ))}
    </div>
  );
}
