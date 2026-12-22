import { useRef, useState } from "react";
import { useDismiss } from "../toolbar/useDismiss";

const LIMITS: [days: number, name: string][] = [
  [1, "1 day"],
  [7, "1 week"],
  [30, "1 month"],
  [90, "3 months"],
  [365, "1 year"],
];

interface Props {
  decimals: number;
  onJump: (price: number, days: number) => void;
  onClose: () => void;
}

/** Asks for a price, and how far ahead to look for it. */
export function PriceJump({ decimals, onJump, onClose }: Props) {
  const [price, setPrice] = useState("");
  const [days, setDays] = useState(7);
  const box = useRef<HTMLFormElement>(null);
  useDismiss(box, true, onClose);

  return (
    <form
      ref={box}
      className="go-to"
      role="dialog"
      aria-label="Jump to a price"
      onSubmit={(e) => {
        e.preventDefault();
        onJump(Number(price), days);
      }}
    >
      <h2>Jump to a price</h2>
      <p>
        <input
          type="number"
          aria-label="Price"
          required
          autoFocus
          min="0"
          step={(10 ** -decimals).toFixed(decimals)}
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      </p>
      <label>
        Look ahead{" "}
        <select aria-label="Look ahead" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {LIMITS.map(([days, name]) => (
            <option key={days} value={days}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <p>
        <button className="pick">Jump</button>
      </p>
    </form>
  );
}
