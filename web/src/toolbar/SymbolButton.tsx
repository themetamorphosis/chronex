import { useEffect, useRef, useState } from "react";
import type { SymbolInfo } from "../api";
import * as format from "../format";

interface Props {
  symbols: SymbolInfo[];
  current: SymbolInfo;
  onPick: (symbol: SymbolInfo) => void;
}

export function SymbolButton({ symbols, current, onPick }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={box} className="symbol">
      <button className="symbol-button" title="Change symbol" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {format.ticker(current.symbol)}
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor">
          <path d="M9.5 6v3M9.5 17v4M7.5 9.5h4v7h-4zM18.5 7v3M18.5 16v4M16.5 10.5h4v5h-4z" />
        </svg>
      </button>
      {open && (
        <div className="menu" role="menu">
          {symbols.map((s) => (
            <button
              key={s.symbol}
              role="menuitem"
              className={s.symbol === current.symbol ? "active" : ""}
              onClick={() => {
                setOpen(false);
                onPick(s);
              }}
            >
              <b>{format.ticker(s.symbol)}</b>
              {format.longName(s.symbol)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
