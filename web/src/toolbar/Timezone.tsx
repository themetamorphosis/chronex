import { useEffect, useRef, useState } from "react";
import { clock, crosshairDate } from "../format";
import { offsetName, shifted, ZONES } from "../zones";
import { useDismiss } from "./useDismiss";

interface Props {
  zone: string;
  /** The replay time, in unix seconds. Without it the clock runs. */
  replay?: number;
  onPick: (zone: string) => void;
}

/** The clock in the bottom bar. A click opens the list of timezones. */
export function Timezone({ zone, replay, onPick }: Props) {
  const [real, setNow] = useState(Date.now);
  const now = replay === undefined ? real : replay * 1000;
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
        {replay !== undefined && `${crosshairDate(shifted(replay, zone))} `}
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
