import { useEffect, useRef, useState } from "react";
import { clock } from "../format";
import { offsetName, ZONES } from "../zones";
import { useDismiss } from "./useDismiss";

/** The clock in the bottom bar. A click opens the list of timezones. */
export function Timezone({ zone, onPick }: { zone: string; onPick: (zone: string) => void }) {
  const [now, setNow] = useState(Date.now);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  return (
    <div ref={box} className="timezone">
      <button className="clock" title="Timezone" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {clock(now, zone)}
      </button>
      {open && (
        <div className="menu" role="menu">
          {ZONES.map(([id, name]) => {
            const offset = offsetName(id, now / 1000);
            return (
              <button
                key={id}
                role="menuitemradio"
                aria-checked={id === zone}
                className={id === zone ? "active" : ""}
                onClick={() => {
                  setOpen(false);
                  onPick(id);
                }}
              >
                {name === offset ? name : `(${offset}) ${name}`}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
