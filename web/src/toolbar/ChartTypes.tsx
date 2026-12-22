import { useRef, useState } from "react";
import { TYPES, type ChartType } from "../chart/types";
import { useDismiss } from "./useDismiss";
import { Icon } from "../Icon";
import { CANDLES } from "../icons";

const ICONS: Record<ChartType, string> = {
  bars: "M9.5 5v19M6 19.5h3.5M9.5 9.5H13M19.5 4v17M16 8.5h3.5M19.5 16.5H23",
  candles: CANDLES,
  hollow: CANDLES,
  line: "M4 20.5l7-8 5 4 8.5-10",
  markers: "M4 19.5l5.2-5.5M12.2 13.6l2.6 1.8M17.8 15L24.5 7M8.5 12.5a2 2 0 1 1 4 0a2 2 0 1 1-4 0M14.5 16.5a2 2 0 1 1 4 0a2 2 0 1 1-4 0",
  step: "M4 21.5h6.5v-8h7v-7H25",
  area: "M4.5 16.5l7-7 5 4 8-8v17h-20z",
  baseline: "M4 18.5l5-9 5 9 5-9 5.5 6M3 14.5h2M8 14.5h2M13 14.5h2M18 14.5h2M23 14.5h2",
  columns: "M5.5 22.5v-9h4v9zM12.5 22.5v-16h4v16zM19.5 22.5v-12h4v12z",
  highlow: "M7.5 6.5h4v13h-4zM16.5 9.5h4v13h-4z",
  heikin: "M9.5 12v3.5M9.5 21.5V25M7.5 15.5h4v6h-4zM18.5 4v3.5M18.5 15.5V19M16.5 7.5h4v8h-4z",
};
/** The parts that are filled. */
const FILLED: Partial<Record<ChartType, string>> = { candles: "M7.5 8.5h4v11h-4z", heikin: "M7.5 15.5h4v6h-4z" };

export function ChartTypes({ current, onPick }: { current: ChartType; onPick: (type: ChartType) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));
  const title = TYPES.flat().find(([type]) => type === current)![1];

  return (
    <div ref={box} className="chart-types">
      <button className="tool" title={`Chart type: ${title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon path={ICONS[current]} solid={FILLED[current]} />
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
                  <Icon path={ICONS[type]} solid={FILLED[type]} />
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
