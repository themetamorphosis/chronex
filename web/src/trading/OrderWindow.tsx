import { useEffect, useState } from "react";
import type { Account, Kind, OrderAsk, Outcome, Side } from "../api";
import * as format from "../format";
import { recall, remember, SIZE_UNITS, type SizeUnit } from "../memory";
import type { Trading } from "../replay/useReplay";
import { usePreview } from "./usePreview";
import { Icon } from "../Icon";
import * as icons from "../icons";

/** What the window starts with. */
export interface Draft {
  side: Side;
  kind: Kind;
  price?: number;
  stop?: number;
  target?: number;
}

interface Props extends Draft {
  trading: Trading;
  decimals: number;
  onPlaced: () => void;
  onClose: () => void;
}

const KINDS: Kind[] = ["market", "limit", "stop"];
const UNIT_NAMES: Record<SizeUnit, string> = { lots: "Lots", units: "Units", risk_percent: "Risk %", risk: "Risk $" };
const LEVELS = { pips: "Pips", price: "Price", r: "R" };
type LevelUnit = keyof typeof LEVELS;

/** Market, limit or stop, with a stop loss and target. The server works out what it would become while you type. */
export function OrderWindow({ trading, decimals, onPlaced, onClose, ...start }: Props) {
  const [side, setSide] = useState(start.side);
  const [kind, setKind] = useState(start.kind);
  const [price, setPrice] = useState(start.price?.toFixed(decimals) ?? "");
  const [size, setSize] = useState(() => recall().size ?? { value: "0.1", unit: "lots" as SizeUnit });
  const levelOf = (price?: number) => ({ value: price?.toFixed(decimals) ?? "", unit: (price === undefined ? "pips" : "price") as LevelUnit });
  const [stop, setStop] = useState(() => levelOf(start.stop));
  const [target, setTarget] = useState(() => levelOf(start.target));
  /** Why placing it failed, for as long as nothing changes. */
  const [failure, setFailure] = useState<{ text: string; asked: string; account: Account }>();
  const [busy, setBusy] = useState(false);

  const complete = size.value !== "" && (kind === "market" || price !== "");
  const ask: OrderAsk = {
    place: kind,
    side,
    [size.unit]: Number(size.value),
    ...(kind !== "market" && { price: Number(price) }),
    ...(stop.value !== "" && { stop_loss: { [stop.unit]: Number(stop.value) } }),
    ...(target.value !== "" && { target: { [target.unit]: Number(target.value) } }),
  };
  // Again after every step of the replay, because a market order follows the price.
  const { answer, last } = usePreview(trading, complete ? ask : undefined);
  const { account } = trading;
  const asked = JSON.stringify(ask);
  const failed = failure?.asked === asked && failure.account === account ? failure.text : undefined;

  useEffect(() => {
    const escape = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  });

  const place = async () => {
    setBusy(true);
    const refused = await trading.order(ask);
    setBusy(false);
    if (refused) return setFailure({ ...refused, asked });
    remember({ size });
    onPlaced();
  };

  const level = (name: string, value: typeof stop, change: (value: typeof stop) => void, units: LevelUnit[]) => (
    <label>
      {name}
      <input type="number" aria-label={name} min="0" step="any" placeholder="None" value={value.value} onChange={(e) => change({ ...value, value: e.target.value })} />
      <select aria-label={`${name} in`} value={value.unit} onChange={(e) => change({ value: "", unit: e.target.value as LevelUnit })}>
        {units.map((unit) => (
          <option key={unit} value={unit}>
            {LEVELS[unit]}
          </option>
        ))}
      </select>
    </label>
  );
  // The new one is always the last.
  const position = kind === "market" ? last?.account?.positions.at(-1) : undefined;
  const order = kind === "market" ? undefined : last?.account?.orders.at(-1);
  const made = position ?? order;
  const result = (name: string, at: number | null, outcome: Outcome | null) =>
    at !== null &&
    outcome && (
      <p>
        <span>{name}</span>
        {format.price(at, decimals)} · {format.money(outcome.profit, true)} · {format.r(outcome.r)}
      </p>
    );

  return (
    <form
      className="order-window"
      role="dialog"
      aria-label="Order"
      onSubmit={(e) => {
        e.preventDefault();
        if (complete && !busy) void place();
      }}
    >
      <header>
        <h2>Order</h2>
        <button type="button" className="tool" title="Close order window" onClick={onClose}>
          <Icon path={icons.CLOSE} />
        </button>
      </header>
      <div className="sides">
        {(["sell", "buy"] as const).map((s) => (
          <button key={s} type="button" className={s} aria-pressed={s === side} onClick={() => setSide(s)}>
            {format.sideName(s)} {format.price(s === "sell" ? trading.quotes.bid : trading.quotes.ask, decimals)}
          </button>
        ))}
      </div>
      <div className="kinds">
        {KINDS.map((k) => (
          <button key={k} type="button" className={k === kind ? "pick active" : "pick"} aria-pressed={k === kind} onClick={() => setKind(k)}>
            {k[0].toUpperCase() + k.slice(1)}
          </button>
        ))}
      </div>
      {kind !== "market" && (
        <label>
          Price
          <input type="number" aria-label="Order price" required min="0" step="any" value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
      )}
      <label>
        Size
        <input type="number" aria-label="Size" required min="0" step="any" value={size.value} onChange={(e) => setSize({ ...size, value: e.target.value })} />
        <select aria-label="Size in" value={size.unit} onChange={(e) => setSize({ value: "", unit: e.target.value as SizeUnit })}>
          {SIZE_UNITS.map((unit) => (
            <option key={unit} value={unit}>
              {UNIT_NAMES[unit]}
            </option>
          ))}
        </select>
      </label>
      {level("Stop loss", stop, setStop, ["pips", "price"])}
      {level("Target", target, setTarget, ["pips", "price", "r"])}
      <div className="outcome">
        {(failed ?? last?.refused) && <p className="refused">{failed ?? last?.refused}</p>}
        {made && (
          // After a step of the replay these are old. The new ones come at once, or these go away.
          <div className={answer ? undefined : "old"}>
            <p>
              <span>Size</span>
              {format.lots(made.lots)} lots · {format.price(made.units, 0)} units
            </p>
            <p>
              <span>Real risk</span>
              {made.risk === null ? "No stop loss" : format.money(made.risk)}
            </p>
            {result("Stop loss", made.stop_loss, made.at_stop)}
            {result("Target", made.target, made.at_target)}
          </div>
        )}
      </div>
      <button className={`place ${side}`} disabled={!answer?.account || busy}>
        {format.sideName(side)}
        {kind !== "market" && ` ${kind}`}
        {made && <span className={answer ? undefined : "old"}> {format.lots(made.lots)} lots</span>}
      </button>
    </form>
  );
}
