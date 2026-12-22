import { useRef, useState } from "react";
import type { SymbolInfo } from "../api";
import * as format from "../format";
import { useDismiss } from "./useDismiss";
import { Icon } from "../Icon";
import * as icons from "../icons";

interface Props {
  symbols: SymbolInfo[];
  current: SymbolInfo;
  /** A replay is of one symbol. */
  locked: boolean;
  onPick: (symbol: SymbolInfo) => void;
}

export function SymbolButton({ symbols, current, locked, onPick }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useDismiss(box, open, () => setOpen(false));

  return (
    <div ref={box} className="symbol">
      <button className="symbol-button" title={locked ? "Close the replay to change the symbol" : "Change symbol"} disabled={locked} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {format.ticker(current.symbol)}
        <span>
          <Icon path={icons.CANDLES} />
        </span>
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
