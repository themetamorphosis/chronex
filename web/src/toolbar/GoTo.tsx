import { useRef, useState } from "react";
import type { View } from "../chart/History";
import { isDated } from "../intervals";
import { fromWall, shifted } from "../zones";
import { useDismiss } from "./useDismiss";

interface Props {
  view: View;
  zone: string;
  onGo: (time: number) => void;
  onClose: () => void;
}

/** 2024-02-14, of a time written as if it were UTC. */
const dateOf = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);

/** Asks for a date, and for intervals shorter than a day a time in the chosen timezone. */
export function GoTo({ view, zone, onGo, onClose }: Props) {
  const { first, last } = view.symbol;
  const dated = isDated(view.tf);
  const [date, setDate] = useState(() => dateOf(shifted(last, zone)));
  const [clock, setClock] = useState("00:00");
  const box = useRef<HTMLFormElement>(null);
  useDismiss(box, true, onClose);

  return (
    <form
      ref={box}
      className="go-to"
      role="dialog"
      aria-label="Go to date"
      onSubmit={(e) => {
        e.preventDefault();
        const midnight = Date.parse(`${date}T00:00Z`) / 1000;
        if (!Number.isFinite(midnight)) return;
        const [hours, minutes] = clock.split(":").map(Number);
        // Noon of a date lies inside the daily candle named after it.
        onGo(dated ? midnight + 12 * 3600 : fromWall(midnight + (hours || 0) * 3600 + (minutes || 0) * 60, zone));
      }}
    >
      <h2>Go to date</h2>
      <p>
        <input
          type="date"
          aria-label="Date"
          required
          autoFocus
          min={dateOf(shifted(first, zone))}
          max={dateOf(shifted(last, zone))}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />{" "}
        {!dated && <input type="time" aria-label="Time" value={clock} onChange={(e) => setClock(e.target.value)} />}
      </p>
      <button className="pick">Go to</button>
    </form>
  );
}
