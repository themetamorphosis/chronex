import { useEffect, useRef, useState } from "react";
import { fromWall, shifted } from "../zones";
import type { Drawings } from "./Drawings";
import type { Painter } from "./Painter";
import { DASHES, STATISTICS, WIDTHS, isAccount, isRisk, type Dash, type Drawing, type PositionLine, type PositionOptions, type Statistic, type Style } from "./model";
import { styleOf, toolOf } from "./tools";
import { figures, hiddenStats, quantityText } from "./tools/position";
import "./position.css";

const tabs = ["Inputs", "Style", "Statistics", "Time"] as const;
type Tab = typeof tabs[number];
type Level = { unit: "price" | "ticks"; value: string };
interface Props {
  drawing: Drawing;
  drawings: Drawings;
  painter: Painter;
  decimals: number;
  zone: string;
  close: () => void;
}

export function PositionSettings({ drawing, drawings, painter, decimals, zone, close }: Props) {
  const { points, id } = drawing;
  const tool = toolOf(drawing.tool)!;
  const locked = drawings.isLocked(drawing);
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<Tab>("Inputs");
  const [style, setStyle] = useState(() => styleOf(drawing));
  const options = style.position ?? {};
  const change = (patch: Partial<Style>) => setStyle({ ...style, ...patch });
  const configure = (patch: Partial<PositionOptions>) => change({ position: { ...options, ...patch } });
  const [account, setAccount] = useState(String(style.account));
  const [risk, setRisk] = useState(String(style.risk));
  const [lots, setLots] = useState(String(options.lotSize ?? 1));
  const [leverage, setLeverage] = useState(String(options.leverage ?? ""));
  const [entry, setEntry] = useState(String(points[0].price));
  const [levels, setLevels] = useState<Level[]>(() => points.slice(1, 3).map((p) => ({ unit: "price", value: String(p.price) })));
  const wall = (time: number) => new Date(shifted(time, zone) * 1000).toISOString().slice(0, 16);
  const [start, setStart] = useState(wall(points[0].time));
  const [end, setEnd] = useState(wall(points[3].time));
  const timeAt = (value: string, original: number) =>
    value === wall(original) ? original : value ? fromWall(Date.parse(value + "Z") / 1000, zone) : NaN;

  // Keep the last field edited on each side fixed when entry moves.
  const scale = 10 ** decimals;
  const distance = (i: number) => (tool.side === "buy") === (i === 0) ? 1 : -1;
  const updated = levels.map(({ unit, value }, i) => {
    if (!entry || !value) return { price: unit === "price" ? value : "", ticks: unit === "ticks" ? value : "" };
    if (unit === "ticks") {
      const exact = Number(entry) + distance(i) * Number(value) / scale;
      return { price: exact.toFixed(decimals), ticks: value };
    }
    return { price: value, ticks: String(Math.round((Number(value) - Number(entry)) * distance(i) * scale)) };
  });
  const left = timeAt(start, points[0].time);
  const right = timeAt(end, points[3].time);
  const next = [
    { time: left, price: Number(entry) },
    ...updated.map(({ price }) => ({ time: left, price: Number(price) })),
    { time: right, price: Number(entry) },
  ];
  const sized: Style = { ...style, account: Number(account), risk: Number(risk) };
  if (style.position || Number(lots) !== 1 || leverage) {
    sized.position = { ...options, lotSize: Number(lots), leverage: leverage ? Number(leverage) : undefined };
  }
  const error =
    !isAccount(sized.account) || !isRisk(sized.risk) ? "Enter a positive account size and risk above 0% up to 100%." :
    !isAccount(Number(lots)) || (leverage && !isAccount(Number(leverage))) ? "Lot size and leverage must be positive." :
    levels.some(({ unit, value }) => unit === "ticks" && !(Number.isSafeInteger(Number(value)) && Number(value) > 0)) ? "Enter a whole number of ticks above zero." :
    next.some(({ price }, i) => !Number.isFinite(price) || price <= 0 || (price !== points[i].price && Number(price.toFixed(decimals)) !== price))
      ? `Enter positive prices with up to ${decimals} decimal places.` :
    !(left > 0 && right > 0) ? "Enter valid start and end times." : tool.refuse?.(next);
  const estimate = !error ? figures({ points: next, style: sized }) : undefined;
  const hint = estimate?.quantity === 0 ? "Below precision" : estimate?.capped ? "Limited by leverage" : "Drawing only";

  useEffect(() => {
    const panel = dialog.current!;
    const anchor = painter.pixelOf(points[0]);
    if (anchor) panel.dataset.side = anchor.x > painter.area().width / 2 ? "left" : "right";
    panel.showModal();
    panel.focus();
    return () => { panel.close(); painter.previewStyle(id); };
  }, [id, painter, points]);
  useEffect(() => {
    painter.previewStyle(id, error ? style : sized, error ? points : next);
  });

  const apply = () => {
    if (locked || error) return;
    const moved = next.some(({ price, time }, i) => price !== points[i].price || time !== points[i].time);
    if (moved || JSON.stringify(sized) !== JSON.stringify(styleOf(drawing))) {
      drawings.change(id, { style: sized, ...(moved && { points: next }) });
    }
    close();
  };
  const hidden = hiddenStats(style);
  const edit = (index: number, unit: Level["unit"], value: string) =>
    setLevels(levels.map((level, i) => i === index ? { unit, value } : level));

  return (
    <dialog ref={dialog} className="rectangle-settings position-dialog" aria-label={tool.title + " settings"} onCancel={close}
      onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { if (e.target === dialog.current) close(); }}>
      <form className="rect-panel drawing-settings position-panel" noValidate onSubmit={(e) => { e.preventDefault(); apply(); }}>
        <header>{tool.title}
          <button type="button" title="Close" onClick={close}>
            <svg width="22" height="22" viewBox="0 0 22 22" stroke="currentColor" strokeWidth="1.4"><path d="M4 4l14 14M18 4 4 18"/></svg>
          </button>
        </header>
        <nav aria-label="Position options">
          {tabs.map((name) => <button type="button" key={name} aria-pressed={name === tab} onClick={() => setTab(name)}>{name}</button>)}
        </nav>
        <fieldset disabled={locked}>
          {tab === "Inputs" && <>
            <div className="pos-grid">
              <label>Account size ($)<input type="number" aria-label="Account size" min="0" step="any" value={account} onChange={(e) => setAccount(e.target.value)} /></label>
              <label>Risk (%)<input type="number" aria-label="Risk %" min="0" max="100" step="any" value={risk} onChange={(e) => setRisk(e.target.value)} /></label>
              <label>Lot size<input type="number" aria-label="Lot size" title="Number of units per lot" min="0" step="any" value={lots} onChange={(e) => setLots(e.target.value)} /></label>
              <label>Leverage (×)<input type="number" aria-label="Leverage" title="Enter 30 for 30:1" min="0" step="any" placeholder="No cap" value={leverage} onChange={(e) => setLeverage(e.target.value)} /></label>
            </div>
            <label className="pos-precision">Quantity precision
              <select aria-label="Quantity precision" value={options.precision ?? ""} onChange={(e) => configure({ precision: e.target.value === "" ? undefined : Number(e.target.value) })}>
                <option value="">Auto</option>
                {Array.from({ length: 9 }, (_, n) => <option key={n} value={n}>{n} decimals</option>)}
              </select>
            </label>
            <div className="pos-levels">
              <span/><small>Price</small><small>Ticks</small>
              <span>Entry</span>
              <input type="number" aria-label="Price 1" min={1 / scale} step={1 / scale} value={entry} onChange={(e) => setEntry(e.target.value)} />
              <small>1 tick = {(1 / scale).toFixed(decimals)}</small>
              {updated.map(({ price, ticks }, i) => {
                const title = i === 0 ? "Target" : "Stop loss";
                return <div key={title} className="pos-level">
                  <span>{title}</span>
                  <input type="number" aria-label={`Price ${i + 2}`} min={1 / scale} step={1 / scale} value={price} onChange={(e) => edit(i, "price", e.target.value)} />
                  <input type="number" aria-label={title + " ticks"} min="1" step="1" value={ticks} onChange={(e) => edit(i, "ticks", e.target.value)} />
                </div>;
              })}
            </div>
          </>}
          {tab === "Style" && <>
            {(["entry", "target", "stop"] as const).map((key) => {
              const name = { entry: "Entry", target: "Target", stop: "Stop" }[key];
              const line: PositionLine = options[key] ?? { color: { entry: "#787b86", target: "#089981", stop: "#e6474e" }[key], width: 0, dash: "solid" };
              const set = (patch: Partial<PositionLine>) => configure({ [key]: { ...line, ...patch } });
              return <div className="pos-stroke" key={key}>
                <span>{name} line</span>
                <input type="color" aria-label={name + " line color"} value={line.color} onChange={(e) => set({ color: e.target.value, width: line.width || 1 })} />
                <select aria-label={name + " line width"} value={line.width} onChange={(e) => set({ width: Number(e.target.value) })}>
                  <option value={0}>None</option>{WIDTHS.map((w) => <option key={w} value={w}>{w}px</option>)}
                </select>
                <select aria-label={name + " line style"} value={line.dash} onChange={(e) => set({ dash: e.target.value as Dash, width: line.width || 1 })}>
                  {DASHES.map((dash) => <option value={dash} key={dash}>{dash[0].toUpperCase() + dash.slice(1)}</option>)}
                </select>
              </div>;
            })}
            <div className="rect-type pos-font">
              <span>Label text</span>
              <input type="color" aria-label="Label color" value={style.textColor ?? "#000000"} onChange={(e) => change({ textColor: e.target.value })} />
              <select aria-label="Label size" value={style.size ?? 12} onChange={(e) => change({ size: Number(e.target.value) })}>
                {[9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32].map((n) => <option value={n} key={n}>{n}px</option>)}
              </select>
              <button type="button" title="Bold" aria-pressed={!!style.bold} onClick={() => change({ bold: !style.bold })}><b>B</b></button>
              <button type="button" title="Italic" aria-pressed={!!style.italic} onClick={() => change({ italic: !style.italic })}><i>I</i></button>
            </div>
            <label><input type="checkbox" checked={!style.textColor} onChange={(e) => change({ textColor: e.target.checked ? undefined : "#000000" })} />Automatic text contrast</label>
            <label><input type="checkbox" checked={options.priceLabels !== false} onChange={(e) => configure({ priceLabels: e.target.checked })} />Price labels on scale</label>
          </>}
          {tab === "Statistics" && <>
            <label><input type="checkbox" checked={!!options.compact} onChange={(e) => configure({ compact: e.target.checked })} />Compact statistics</label>
            <label><input type="checkbox" checked={!!options.always} onChange={(e) => configure({ always: e.target.checked })} />Always show statistics</label>
            <div className="pos-grid pos-stats">
              {(Object.keys(STATISTICS) as Statistic[]).map((key) => (
                <label key={key}><input type="checkbox" checked={!hidden.includes(key)}
                  onChange={(e) => configure({ hidden: e.target.checked ? hidden.filter((v) => v !== key) : [...hidden, key] })} />{STATISTICS[key]}</label>
              ))}
            </div>
          </>}
          {tab === "Time" && <>
            <label className="pos-time">Start<input type="datetime-local" aria-label="Time 1" value={start} onChange={(e) => setStart(e.target.value)} /></label>
            <label className="pos-time">End<input type="datetime-local" aria-label="Time 4" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
          </>}
        </fieldset>
        {estimate ? <output className="pos-summary">
          <span>{Number(lots) !== 1 ? "Lots" : "Qty"} <b>{quantityText(estimate.quantity, sized)}</b></span>
          <span>Risk <b>${(estimate.units * estimate.loss).toFixed(2)}</b></span>
          <span>R/R <b>{estimate.ratio.toFixed(2)}</b></span>
        </output> : <p className="refused" role="alert">{error}</p>}
        <footer>
          <span>{locked ? "Locked" : hint}</span>
          <button type="button" onClick={close}>{locked ? "Close" : "Cancel"}</button>
          {!locked && <button className="rect-save pick" type="submit">Apply</button>}
        </footer>
      </form>
    </dialog>
  );
}
