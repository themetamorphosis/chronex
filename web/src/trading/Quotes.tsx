import type { Side } from "../api";
import * as format from "../format";
import type { Trading } from "../replay/useReplay";

interface Props {
  quotes: Trading["quotes"];
  decimals: number;
  onOrder: (side: Side) => void;
}

/** Sell, spread and Buy at the top left of the chart. Both open the order window. */
export function Quotes({ quotes, decimals, onOrder }: Props) {
  const button = (side: Side, value: number) => {
    const text = format.price(value, decimals);
    return (
      <button className={side} title={`${format.sideName(side)}…`} onClick={() => onOrder(side)}>
        <b>
          {text.slice(0, -1)}
          <sup>{text.slice(-1)}</sup>
        </b>
        {side.toUpperCase()}
      </button>
    );
  };
  return (
    <div className="quotes">
      {button("sell", quotes.bid)}
      <span title="Spread in pips">{format.price(quotes.spread, 1)}</span>
      {button("buy", quotes.ask)}
    </div>
  );
}
