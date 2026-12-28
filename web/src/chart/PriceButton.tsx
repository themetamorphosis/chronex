import { useEffect, useRef, type RefObject } from "react";
import type { Painter } from "../drawings/Painter";
import type { Pixel } from "../drawings/model";

interface Props {
  box: RefObject<HTMLElement | null>;
  painter: RefObject<Painter | null>;
  onPrice: (at: Pixel, price: number) => void;
}

/** Follow the crosshair without re-rendering the chart on every mouse move. */
export function PriceButton({ box, painter, onPrice }: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const point = useRef<Pixel>(null);
  useEffect(() => {
    const chart = box.current!;
    const plus = button.current!;
    const move = (event: MouseEvent) => {
      if (event.target === plus) {
        // The chart hides its crosshair when the pointer enters the button.
        const price = point.current && painter.current?.priceAt(point.current.y);
        plus.dataset.price = price ? price.toFixed(painter.current?.shown()?.decimals) : "";
        return;
      }
      const { top, left } = chart.getBoundingClientRect();
      const { width, height } = painter.current!.area();
      const y = event.clientY - top;
      plus.hidden = !!event.buttons || !(event.target instanceof Node && chart.contains(event.target)) ||
        y < 0 || y >= height || event.clientX - left >= width;
      if (plus.hidden) return;
      point.current = { x: width - 14, y };
      plus.style.left = width - 14 + "px";
      plus.style.top = Math.max(11, Math.min(height - 11, y)) + "px";
    };
    const hide = () => { plus.hidden = true; };
    window.addEventListener("mousemove", move);
    document.documentElement.addEventListener("mouseleave", hide);
    return () => {
      window.removeEventListener("mousemove", move);
      document.documentElement.removeEventListener("mouseleave", hide);
    };
  }, [box, painter]);
  return (
    <button ref={button} hidden className="price-plus" aria-label="Price actions" aria-haspopup="menu"
      onClick={() => {
        const at = point.current;
        const price = at && painter.current?.priceAt(at.y);
        if (at && price) onPrice(at, price);
      }}>
      <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M3 8h10M8 3v10" />
      </svg>
    </button>
  );
}
