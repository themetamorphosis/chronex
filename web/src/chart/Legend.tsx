import type { Candle, SymbolInfo } from "../api";
import * as format from "../format";

interface Props {
  symbol: SymbolInfo;
  tf: string;
  candles: Candle[];
  /** The candle under the crosshair. Without one, or beside the candles, the newest is shown. */
  index?: number;
}

export function Legend({ symbol, tf, candles, index }: Props) {
  const at = index !== undefined && candles[index] ? index : candles.length - 1;
  const candle = candles[at];
  const previous = candles[at - 1];
  return (
    <div className="legend">
      <span className="title">
        {format.longName(symbol.symbol)} · {tf}
      </span>
      {candle && (
        <span className="values">
          {["O", "H", "L", "C"].map((letter, i) => (
            <span key={letter}>
              <b>{letter}</b>
              {format.price(candle[i + 1], symbol.decimals)}
            </span>
          ))}
          {previous && <span>{format.change(candle[4], previous[4], symbol.decimals)}</span>}
        </span>
      )}
    </div>
  );
}
