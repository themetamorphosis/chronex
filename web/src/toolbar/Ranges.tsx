import { label } from "../intervals";
import { RANGES, type Range } from "../ranges";
import { Icon } from "../Icon";
import * as icons from "../icons";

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
        <Icon path={icons.GO_TO_DATE} />
      </button>
    </div>
  );
}
