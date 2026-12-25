import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ClosedTrade } from "../api";
import * as format from "../format";
import { isDated } from "../intervals";
import { useWidth } from "./charts";
import * as model from "./model";
import type { Around, ReportData, Trade } from "./model";

interface Props {
  data: ReportData;
  /** The chosen ones. */
  trades: Trade[];
  trade: Trade;
  round: number;
  load: (trade: ClosedTrade) => Promise<Around>;
  onShow: (id: number) => void;
}

const Arrow = ({ path }: { path: string }) => (
  <svg className="mini-icon" viewBox="0 0 20 20">
    <path d={path} />
  </svg>
);
export const LEFT = "M12.5 4.5 7 10l5.5 5.5";
const RIGHT = "M7.5 4.5 13 10l-5.5 5.5";

/** One trade on its candles, and the list to choose from. */
export function TradeViewer({ data, trades, trade: t, round, load, onShow }: Props) {
  const { zone } = data;
  const [around, setAround] = useState<{ id: number; got: Around }>();
  const [problem, setProblem] = useState<string>();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    let wanted = true;
    setProblem(undefined);
    load(t)
      .then((got) => wanted && setAround({ id: t.id, got }))
      .catch((e: Error) => wanted && setProblem(e.message));
    return () => void (wanted = false);
  }, [t.id, load]);
  const got = around?.id === t.id ? around.got : undefined;
  useEffect(() => {
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), 400);
    return () => clearTimeout(timer);
  }, [t.id]);

  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = list.current!;
    const row = box.querySelector<HTMLElement>("[aria-current=true]");
    if (!row) return;
    const top = row.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - row.clientHeight) box.scrollTop = top - box.clientHeight / 2;
  }, [t.id]);
  const go = (by: number) => {
    const i = trades.findIndex((other) => other.id === t.id);
    const next = trades[i < 0 ? 0 : i + by];
    if (next) onShow(next.id);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    go(e.key === "ArrowUp" ? -1 : 1);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>("[aria-current=true]")?.focus());
  };
  const long = new Date(t.closed * 1000).getUTCFullYear() !== new Date(trades[0]?.opened * 1000).getUTCFullYear() || new Set([...trades.slice(0, 1), ...trades.slice(-1)].map((x) => Math.floor(x.month / 12))).size > 1;
  const facts = [
    `${model.fullText(t.opened, zone)}, ${format.duration(t.closed - t.opened)} in the trade, ${format.lots(t.lots)} lots, closed by ${model.WHY[t.why] ?? "you"}`,
    ...(t.tags.length ? [`Tagged ${t.tags.join(", ")}`] : []),
    ...(t.open_lots > 0 ? [`${format.lots(t.open_lots)} lots are still open`] : []),
    ...(t.unclear ? ["One-minute prices can't tell what came first, so the worst was assumed"] : []),
    ...(got ? [`${got.tf} candles`] : []),
  ];
  return (
    <div className="viewer" onKeyDown={keys}>
      <div className="one-trade">
        <div className="viewer-head">
          <div>
            <h2>
              Trade {t.id}: {t.side === "buy" ? "long" : "short"}, {t.r !== null && `${format.r(t.r)}, `}
              {format.money(t.profit, true)}
            </h2>
            <p className="sub">{facts.join(". ")}.</p>
          </div>
          <button title="Previous trade" onClick={() => go(-1)}>
            <Arrow path={LEFT} />
          </button>
          <button title="Next trade" onClick={() => go(1)}>
            <Arrow path={RIGHT} />
          </button>
        </div>
        <Lens data={data} trade={t} around={got} round={round} />
        {problem && <p className="report-problem">{problem}</p>}
        {!got && !problem && slow && <p className="sub">Loading the candles…</p>}
        <p className="trade-note drawn">{t.note}</p>
      </div>
      <div ref={list} className="trade-list drawn" aria-label="Trades">
        {trades.map((x) => (
          <button key={x.id} data-row={x.id} aria-current={x.id === t.id} onClick={() => onShow(x.id)}>
            <span>{x.id}</span>
            <span>{x.side === "buy" ? "Long" : "Short"}</span>
            <span>
              {model.dayText(x.opened, zone)}
              {long && ` '${String(new Date(x.opened * 1000).getUTCFullYear()).slice(2)}`}, {model.clockText(x.opened, zone)}
            </span>
            <span>{format.r(x.r)}</span>
            <span className={model.lost(x) ? "lost-text" : ""}>{format.money(x.profit, true)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const Lens = memo(function Lens({ data: { look, decimals, zone }, trade: t, around, round }: { data: ReportData; trade: Trade; around?: Around; round: number }) {
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box, round);
  const H = W < 700 ? 300 : 440;
  const candles = around?.candles ?? [];
  if (!W || !around || !candles.length) return <div ref={box} className="lens drawn" style={{ height: H }} />;
  const [R, B] = [92, 24];
  const levels = ([["Target", t.target], ["Entry", t.entry], ["Stop loss", t.first_stop]] as [string, number | null][]).filter((l): l is [string, number] => l[1] !== null).sort((a, b) => b[1] - a[1]);
  const prices = [t.exit, ...levels.map(([, price]) => price), ...candles.flatMap(([, , high, low]) => [high, low])];
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  const slot = (W - R) / candles.length;
  const body = Math.max(1, Math.min(9, slot * 0.62));
  const x = (i: number) => slot * (i + 0.5);
  const y = (price: number) => 14 + ((high - price) / (high - low || 1)) * (H - B - 28);
  const [a, b] = [x(model.candleAt(candles, t.opened)), x(model.candleAt(candles, t.closed))];
  const area = (price: number, name: string) => (
    <rect className={name} x={a} y={Math.min(y(t.entry), y(price))} width={Math.max(b - a, 2)} height={Math.abs(y(t.entry) - y(price))} />
  );
  // The words of two levels never cover each other.
  let last = -Infinity;
  const places = levels.map(([, price]) => (last = Math.max(y(price), last + 30)));
  const over = Math.max(0, (places.at(-1) ?? 0) - (H - B - 4));
  const arrow = (X: number, price: number, up: boolean, entry: boolean) => {
    // Under a buy and over a sell. A long trade opens with a buy and closes with a sell.
    const buys = (t.side === "buy") === entry;
    return <path className={buys ? "bought" : "sold"} d={`M${X - 6} ${y(price) + (up ? 16 : -16)}h12l-6 ${up ? -10 : 10}z`} />;
  };
  const days = isDated(around.tf) || candles.at(-1)![0] - candles[0][0] > 1.6 * 86400;
  let previous = -Infinity;
  let written = "";
  const labels = candles.flatMap(([time], i) => {
    const text = isDated(around.tf) ? model.dayText(format.tradingDay(time), "Etc/UTC") : days ? model.dayText(time, zone) : model.clockText(time, zone);
    if (x(i) - previous < 110 || x(i) > W - R - 40 || text === written || (!days && i % 6)) return [];
    previous = x(i);
    written = text;
    return [{ i, text }];
  });
  return (
    <div ref={box} className="lens drawn">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Prices around trade ${t.id}`}>
        {t.target !== null && area(t.target, "gain")}
        {t.first_stop !== null && area(t.first_stop, "risk")}
        {candles.map(([time, open, high, low, close], i) => {
          const up = close >= open;
          const [top, bottom] = [y(Math.max(open, close)), y(Math.min(open, close))];
          return (
            <g key={time}>
              <path stroke={up ? look.wickUp : look.wickDown} d={`M${x(i)} ${y(high)}V${top}M${x(i)} ${bottom}V${y(low)}`} />
              <rect x={x(i) - body / 2} y={top} width={body} height={Math.max(bottom - top, 1)} fill={up ? look.bodyUp : look.bodyDown} stroke={up ? look.borderUp : look.borderDown} />
            </g>
          );
        })}
        {levels.map(([name, price], i) => (
          <g key={name}>
            <path className={`level${name === "Stop loss" ? " stop" : ""}`} strokeDasharray={name === "Entry" ? undefined : "5 4"} d={`M${a} ${y(price)}H${W - R}`} />
            <text className="ink" x={W - R + 10} y={places[i] - over - 2}>
              {format.price(price, decimals)}
            </text>
            <text x={W - R + 10} y={places[i] - over + 12}>
              {name}
            </text>
          </g>
        ))}
        {arrow(a, t.entry, t.side === "buy", true)}
        {arrow(b, t.exit, t.side !== "buy", false)}
        {labels.map(({ i, text }) => (
          <text key={i} x={x(i)} y={H - 4} textAnchor={i ? "middle" : "start"}>
            {text}
          </text>
        ))}
      </svg>
    </div>
  );
});
