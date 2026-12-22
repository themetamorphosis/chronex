import { label } from "../intervals";
import { RANGES, type Range } from "../ranges";

/** The date ranges at the left of the bottom bar, and the button for Go to date. */
export function Ranges({ onPick, onGoTo }: { onPick: (range: Range, tf: string) => void; onGoTo: () => void }) {
  return (
    <div className="ranges">
      {RANGES.map(([range, tf, words]) => (
        <button key={range} title={`${words}, ${label(tf)} candles`} onClick={() => onPick(range, tf)}>
          {range}
        </button>
      ))}
      <button className="tool" title="Go to date (Alt+G)" onClick={onGoTo}>
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2">
          <path d="M5.5 7.5h17v15h-17zM5.5 12h17M10 5v4M18 5v4M10 17h8M15 14l3 3-3 3" />
        </svg>
      </button>
    </div>
  );
}
