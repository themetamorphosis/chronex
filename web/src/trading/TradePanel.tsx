import { useState } from "react";
import type { Order, Position } from "../api";
import * as format from "../format";
import type { Trading } from "../replay/useReplay";

interface Props {
  trading: Trading;
  decimals: number;
}

/** Open positions and waiting orders, under the chart. */
export function TradePanel({ trading, decimals }: Props) {
  const { positions, orders } = trading.account;
  /** The position of which a part is being closed, and how many lots. */
  const [part, setPart] = useState<{ id: number; lots: string }>();
  const price = (value: number | null) => (value === null ? "—" : format.price(value, decimals));
  const row = (it: Position | Order, name: string, at: number) => (
    <>
      <td>{it.id}</td>
      <td className={it.side}>{name}</td>
      <td>{format.lots(it.lots)}</td>
      <td>{price(at)}</td>
      <td>{price(it.stop_loss)}</td>
      <td>{price(it.target)}</td>
      <td>{it.risk === null ? "—" : format.money(it.risk)}</td>
    </>
  );
  const act = (name: string, ask: Parameters<Trading["act"]>[0]) => (
    <button className="pick" onClick={() => void trading.act(ask)}>
      {name}
    </button>
  );

  return (
    <section className="trade-panel" aria-label="Positions and orders">
      <table>
        <thead>
          <tr>
            {["#", "Type", "Lots", "Price", "Stop loss", "Target", "Risk (1R)", "Profit", "Pips", "R"].map((name) => (
              <th key={name}>{name}</th>
            ))}
            <th>{positions.length > 0 && act("Close all", { close: "all" })}</th>
          </tr>
        </thead>
        <tbody>
          {positions.map((p) => (
            <tr key={p.id}>
              {row(p, format.sideName(p.side), p.entry)}
              <td className={p.profit < 0 ? "down" : "up"}>{format.money(p.profit, true)}</td>
              <td>{format.signed(p.pips, 1)}</td>
              <td>{format.r(p.r)}</td>
              <td>
                {part?.id === p.id ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!(await trading.act({ close: p.id, lots: Number(part.lots) }))) setPart(undefined);
                    }}
                  >
                    <input
                      type="number"
                      aria-label="Lots to close"
                      required
                      autoFocus
                      min="0"
                      step="any"
                      placeholder="Lots"
                      value={part.lots}
                      onChange={(e) => setPart({ id: p.id, lots: e.target.value })}
                      onKeyDown={(e) => e.key === "Escape" && setPart(undefined)}
                    />
                    <button className="pick">Close these lots</button>
                    <button type="button" className="pick" onClick={() => setPart(undefined)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    {act("Break-even", { break_even: p.id })}
                    <button className="pick" onClick={() => setPart({ id: p.id, lots: "" })}>
                      Close part
                    </button>
                    {act("Reverse", { reverse: p.id })}
                    {act("Close", { close: p.id })}
                  </>
                )}
              </td>
            </tr>
          ))}
          {orders.map((o) => (
            <tr key={o.id}>
              {row(o, `${format.sideName(o.side)} ${o.kind}`, o.price)}
              <td>—</td>
              <td>{format.price(o.away, 1)} away</td>
              <td>—</td>
              <td>{act("Cancel order", { cancel: o.id })}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {positions.length + orders.length === 0 && <p>No open positions or orders</p>}
    </section>
  );
}
