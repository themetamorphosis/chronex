import { useRef, useState } from "react";
import { TYPES, type ChartType } from "../chart/types";
import { useDismiss } from "./useDismiss";

const CANDLE = "M9.5 5v4M9.5 18v5M7 9h5v9H7zM18.5 6v5M18.5 17v4M16 11h5v6h-5z";
const ICONS: Record<ChartType, string> = {
  bars: "M9.5 5v18M6 19h3.5M9.5 9H13M19.5 5v16M16 9h3.5M19.5 17H23",
  candles: CANDLE,
  hollow: CANDLE,
  line: "M4 20l7-8 5 4 8-9",
  markers: "M4 20l5.6-6.4M12.6 13.2l2 1.6M17.6 14.2L24 7M13 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0M18 16a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  step: "M4 21h6V13h7V6h7",
  area: "M4 16l7-7 5 4 8-8v17H4z",
  baseline: "M4 18l5-9 5 9 5-9 5 5M3 14h2M8 14h2M13 14h2M18 14h2M23 14h2",
  columns: "M5 22V13h4v9zM12 22V6h4v16zM19 22V10h4v12z",
  highlow: "M7 7h5v13H7zM16 10h5v12h-5z",
  heikin: "M9.5 12v3M9.5 21v3M7 15h5v6H7zM18.5 4v3M18.5 15v4M16 7h5v8h-5z",
};
/** The parts that are filled. */
const FILLED: Partial<Record<ChartType, string>> = { candles: "M7 9h5v9H7z", heikin: "M7 15h5v6H7z" };

function Icon({ type }: { type: ChartType }) {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2">
      <path d={ICONS[type]} />
      {FILLED[type] && <path d={FILLED[type]} fill="currentColor" />}
    </svg>
  );
}

export function ChartTypes({ current, onPick }: { current: ChartType; onPick: (type: ChartType) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));
  const title = TYPES.flat().find(([type]) => type === current)![1];

  return (
    <div ref={box} className="chart-types">
      <button className="tool" title={`Chart type: ${title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon type={current} />
      </button>
      {open && (
        <div className="menu" role="menu">
          {TYPES.map((group, i) => (
            <div key={group[0][0]} role="group">
              {i > 0 && <hr />}
              {group.map(([type, name]) => (
                <button
                  key={type}
                  role="menuitemradio"
                  aria-checked={type === current}
                  className={type === current ? "active" : ""}
                  onClick={() => {
                    setOpen(false);
                    onPick(type);
                  }}
                >
                  <Icon type={type} />
                  {name}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
