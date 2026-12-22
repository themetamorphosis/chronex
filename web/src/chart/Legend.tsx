import * as format from "../format";
import { label } from "../intervals";
import type { Pointed } from "./History";

export function Legend({ symbol, tf, candle, previous }: Pointed) {
  return (
    <div className="legend">
      <span className="title">
        {format.longName(symbol.symbol)} · {label(tf)}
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
