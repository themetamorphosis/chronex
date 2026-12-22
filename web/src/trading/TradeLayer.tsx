import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Account, Outcome } from "../api";
import * as format from "../format";
import type { Trading } from "../replay/useReplay";
import { keyOf, linesOf, moveTo, removal, type Line, type What } from "./lines";
import type { TradeLines } from "./TradeLines";
import { usePreview } from "./usePreview";

/** Left of the labels: beside the order window, and far from the newest candles, which they would cover. */
const ROOM = 300;
const HEIGHT = 22;

interface Drag {
  id: number;
  what: What;
  price: number;
}

interface Props {
  lines: TradeLines;
  /** The chart itself, with its axes. */
  box: RefObject<HTMLElement | null>;
  trading: Trading;
  decimals: number;
  /** Whether a click means something else right now. */
  selecting: boolean;
}

const ends = (name: string, at: Outcome | null | undefined) =>
  at ? `${name} ${format.money(at.profit, true)} · ${format.pips(at.pips)} · ${format.r(at.r)}` : name;

/** Without money while that isn't known: `waiting` for the answer about where the line is now. */
function textOf({ id, what }: Line, { orders, positions }: Account, waiting: boolean) {
  const p = positions.find((p) => p.id === id);
  const o = orders.find((o) => o.id === id);
  const it = p ?? o;
  if (what === "stop") return ends("Stop loss", waiting ? null : it?.at_stop);
  if (what === "target") return ends("Target", waiting ? null : it?.at_target);
  if (p) return `${format.sideName(p.side)} ${format.lots(p.lots)} · ${format.money(p.profit, true)} · ${format.pips(p.pips)} · ${format.r(p.r)}`;
  if (!o) return "";
  if (waiting) return `${format.sideName(o.side)} ${o.kind} ${format.lots(o.lots)}`;
  const risk = o.risk === null ? "" : ` · 1R = ${format.money(o.risk)}`;
  return `${format.sideName(o.side)} ${o.kind} ${format.lots(o.lots)}${risk} · ${format.price(o.away, 1)} pips away`;
}

/** The labels on the lines of orders and positions, and dragging those lines. */
export function TradeLayer({ lines, box, trading, decimals, selecting }: Props) {
  const [drag, setDrag] = useState<Drag>();
  const labels = useRef<HTMLDivElement>(null);
  /** How things would be with the line here, or why that isn't possible. */
  const { answer } = usePreview(trading, drag && moveTo(drag.id, drag.what, drag.price));
  const account = answer?.account ?? trading.account;
  const shown = useMemo(() => linesOf(account, drag), [account, drag]);

  useLayoutEffect(() => lines.set(shown, trading.fills), [lines, shown, trading.fills]);
  useEffect(() => {
    lines.onDraw = (places, height) => {
      const taken: { y: number; right: number }[] = [];
      for (const label of labels.current?.children ?? []) {
        const { style, dataset, offsetWidth } = label as HTMLElement;
        const y = places.get(dataset.line!);
        const visible = y !== undefined && y >= 0 && y <= height;
        style.visibility = visible ? "visible" : "hidden";
        if (!visible) continue;
        // Beside the ones that are already at this height, so each can be reached.
        const left = Math.max(ROOM, ...taken.filter((t) => Math.abs(t.y - y) < HEIGHT).map((t) => t.right + 4));
        taken.push({ y, right: left + offsetWidth });
        style.transform = `translate(${Math.round(left)}px, ${Math.round(y - HEIGHT / 2)}px)`;
      }
    };
    return () => {
      lines.onDraw = undefined;
      lines.set([], []);
    };
  }, [lines]);

  /** A drag can take several steps of the replay. What counts is what is on screen when it ends. */
  const current = useRef(trading);
  useLayoutEffect(() => void (current.current = trading));
  const begin = (id: number, what: What, press: { button: number; preventDefault: () => void; stopPropagation: () => void }) => {
    if (press.button !== 0 || selecting) return;
    press.preventDefault();
    press.stopPropagation();
    trading.pause();
    let price: number | undefined;
    const move = (e: MouseEvent) => {
      const at = lines.priceAt(e.clientY - box.current!.getBoundingClientRect().top);
      if (at === undefined || at <= 0) return;
      price = Number(at.toFixed(decimals));
      setDrag({ id, what, price });
    };
    const end = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", drop);
      document.removeEventListener("keydown", escape);
    };
    const drop = async () => {
      end();
      if (price !== undefined) await current.current.act(moveTo(id, what, price));
      setDrag(undefined);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      end();
      setDrag(undefined);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", drop);
    document.addEventListener("keydown", escape);
  };

  // On the line itself, before the chart takes the mouse for scrolling.
  const latest = useRef(begin);
  useEffect(() => void (latest.current = begin));
  useEffect(() => {
    const chart = box.current!;
    const press = (e: MouseEvent) => {
      const { top, right } = chart.getBoundingClientRect();
      const onAxis = e.clientX > right - axisWidth(chart);
      const line = onAxis ? undefined : lines.near(e.clientY - top);
      if (line) latest.current(line.id, line.what, e);
    };
    chart.addEventListener("mousedown", press, true);
    return () => chart.removeEventListener("mousedown", press, true);
  }, [lines, box]);

  return (
    <div ref={labels} className="trade-labels">
      {shown.map((line) => {
        const { id, what, color } = line;
        const it = account.positions.find((p) => p.id === id) ?? account.orders.find((o) => o.id === id);
        const [title, ask] = removal(id, what);
        const main = what === "entry" || what === "price";
        const refused = drag?.id === id && drag.what === what ? answer?.refused : undefined;
        // Of the same trade, the other lines can depend on where this one is.
        const waiting = drag?.id === id && !answer?.account;
        return (
          <div key={keyOf(line)} data-line={keyOf(line)} style={{ borderColor: color, color }}>
            <span className={what === "entry" ? "" : "grip"} onMouseDown={(e) => what !== "entry" && begin(id, what, e)}>
              {refused ?? textOf(line, account, waiting)}
            </span>
            {main && it?.stop_loss === null && (
              <button className="grip" title="Drag to set a stop loss" onMouseDown={(e) => begin(id, "stop", e)}>
                SL
              </button>
            )}
            {main && it?.target === null && (
              <button className="grip" title="Drag to set a target" onMouseDown={(e) => begin(id, "target", e)}>
                TP
              </button>
            )}
            <button title={title} onClick={() => void trading.act(ask)}>
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** The price axis is the last cell of the chart's first row. */
const axisWidth = (chart: HTMLElement) => chart.querySelector("tr")?.lastElementChild?.clientWidth ?? 0;
