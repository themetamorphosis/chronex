import { useEffect, useState } from "react";
import { fromWall, shifted } from "../zones";
import type { Drawings } from "./Drawings";
import { DrawingDialog } from "./DrawingManager";
import { DASHES, MOST_TEXT, TREND_DETAILS, WIDTHS, inkOf, type Dash, type Drawing, type Style, type TrendDetail } from "./model";
import type { Painter } from "./Painter";
import { styleOf, toolOf } from "./tools";
import { SIZES } from "./tools/text";

type Change = (part: Partial<Style>) => void;

export function FibControls({ style, change }: { style: Partial<Style>; change: Change }) {
  return <div className="fib-controls">
    <div className="draw-units">
      <label><input type="checkbox" checked={!!style.reverse} onChange={(e) => change({ reverse: e.target.checked })}/>Reverse</label>
      <label><input type="checkbox" checked={!!style.fibLog} onChange={(e) => change({ fibLog: e.target.checked })}/>Log levels</label>
      <label><input type="checkbox" checked={!!style.extendLeft} onChange={(e) => change({ extendLeft: e.target.checked })}/>Extend left</label>
      <label><input type="checkbox" checked={!!style.extendRight} onChange={(e) => change({ extendRight: e.target.checked })}/>Extend right</label>
    </div>
    <div className="rect-row">Labels
      <select aria-label="Level label position" value={style.fibAlign ?? ""} onChange={(e) => change({ fibAlign: (e.target.value || undefined) as Style["fibAlign"] })}>
        <option value="">Auto</option><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
      </select>
      <select aria-label="Level label height" value={style.fibVertical ?? "middle"} onChange={(e) => change({ fibVertical: e.target.value as Style["fibVertical"] })}>
        <option value="above">Above</option><option value="middle">Middle</option><option value="below">Below</option>
      </select>
    </div>
  </div>;
}

interface Props {
  drawing: Drawing;
  drawings: Drawings;
  painter: Painter;
  zone: string;
  decimals: number;
  openText: boolean;
  close: () => void;
}

export function Details({ drawing, drawings, painter, zone, decimals, openText, close }: Props) {
  const { id, points } = drawing;
  const tool = toolOf(drawing.tool)!;
  const fixed = drawings.isLocked(drawing);
  const [style, setStyle] = useState(() => styleOf(drawing));
  const change: Change = (patch) => setStyle((s) => ({ ...s, ...patch }));
  const wall = (time: number) => new Date(shifted(time, zone) * 1000).toISOString().slice(0, 16);
  const [rows, setRows] = useState(() => tool.rows?.length === 0 ? [] : points.map(({ time, price }) => ({ price: String(price), time: wall(time) })));
  const fields = tool.rows ?? rows.map((_, i) => ({ name: points.length > 1 ? "Point " + (i + 1) : "Point", price: true, time: true }));
  const tabs = ["Style", ...(tool.text ? ["Text"] : []), ...(fields.length ? ["Coordinates"] : [])];
  const [tab, setTab] = useState(openText && tool.text ? "Text" : fields.length && !style.levels ? "Coordinates" : "Style");
  const [error, setError] = useState<string>();
  const edit = (index: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, i) => i === index ? { ...r, ...patch } : r));
  const standalone = tool.name === "text" || tool.name === "note";
  const ink = inkOf(style, painter.shown()?.background ?? "#ffffff");

  useEffect(() => {
    painter.previewStyle(id, style);
    return () => painter.previewStyle(id);
  }, [id, painter, style]);

  const submit = () => {
    if (fixed) return;
    const next = rows.map(({ price, time }, i) => ({
      price: Number(price), time: time === wall(points[i].time) ? points[i].time : time && fromWall(Date.parse(time + "Z") / 1000, zone) || 0,
    }));
    const why = next.some(({ price, time }) => !Number.isFinite(price) || price <= 0 || !(time > 0)) ? "Enter a valid price and time." : tool.refuse?.(next);
    if (why) { setTab("Coordinates"); setError(why); return; }
    const moved = next.some(({ price, time }, i) => price !== points[i].price || time !== points[i].time);
    if (moved || JSON.stringify(styleOf(drawing)) !== JSON.stringify(style))
      drawings.change(id, { style, ...(moved && { points: next }) });
    close();
  };
  const color = (key: "textBackground" | "textBorder", title: string, fallback: string) =>
    <div className="rect-row">
      <label><input type="checkbox" checked={!!style[key]} onChange={(e) => change({ [key]: e.target.checked ? fallback : undefined })}/>{title}</label>
      <input type="color" aria-label={title + " color"} value={style[key] ?? fallback} onChange={(e) => change({ [key]: e.target.value })}/>
    </div>;

  return <DrawingDialog title={tool.title} close={close}>
    <form className={"drawing-settings draw-details" + (standalone ? " text-settings" : "")} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <nav>{tabs.map((name) => <button type="button" key={name} aria-pressed={name === tab} onClick={() => setTab(name)}>{name}</button>)}</nav>
      <fieldset disabled={fixed}>
        {tab === "Style" && <>
          <div className="rect-row">{standalone ? "Color" : "Line"}
            {!style.levels && <input type="color" aria-label="Line color" value={ink} onChange={(e) => change({ color: e.target.value })}/>}
            {!standalone && <>
              <select aria-label="Line width" value={style.width} onChange={(e) => change({ width: Number(e.target.value) })}>
                {style.fill && <option value="0">None</option>}
                {(tool.widths ?? WIDTHS).map((n) => <option key={n} value={n}>{n}px</option>)}
              </select>
              <select aria-label="Line style" value={style.dash} onChange={(e) => change({ dash: e.target.value as Dash })}>
                {DASHES.map((d) => <option key={d} value={d}>{d[0].toUpperCase() + d.slice(1)}</option>)}
              </select>
            </>}
          </div>
          {style.fill && <div className="rect-row">Background
            <input type="color" aria-label="Fill color" value={style.fill.color} onChange={(e) => change({ fill: { ...style.fill!, color: e.target.value } })}/>
            <input type="range" aria-label="Fill opacity" min="0" max="100" value={style.fill.opacity} onChange={(e) => change({ fill: { ...style.fill!, opacity: Number(e.target.value) } })}/>
            {style.fill.opacity}%
          </div>}
          {style.levels && <FibControls style={style} change={change}/>}
          {tool.name === "trend-line" && <div className="draw-units">
            {(Object.keys(TREND_DETAILS) as TrendDetail[]).map((key) => <label key={key}>
              <input type="checkbox" checked={!!style.trend?.[key]} onChange={(e) => change({ trend: { ...style.trend, [key]: e.target.checked } })}/>{TREND_DETAILS[key]}
            </label>)}
          </div>}
        </>}
        {tab === "Text" && <>
          <div className="rect-type">
            <input type="color" aria-label="Text color" value={style.textColor ?? ink} onChange={(e) => change(standalone ? { color: e.target.value } : { textColor: e.target.value })}/>
            <select aria-label="Text size" value={style.size ?? 14} onChange={(e) => change({ size: Number(e.target.value) })}>
              {SIZES.map((n) => <option key={n} value={n}>{n}px</option>)}
            </select>
            <button type="button" aria-pressed={!!style.bold} title="Bold" onClick={() => change({ bold: !style.bold })}><b>B</b></button>
            <button type="button" aria-pressed={!!style.italic} title="Italic" onClick={() => change({ italic: !style.italic })}><i>I</i></button>
          </div>
          <textarea aria-label="Words" value={style.text ?? ""} placeholder="Add text" maxLength={MOST_TEXT} onChange={(e) => change({ text: e.target.value })}/>
          <div className="rect-row">Alignment
            <select aria-label="Text alignment" value={style.align ?? (standalone ? "left" : "center")} onChange={(e) => change({ align: e.target.value as Style["align"] })}>
              <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
            </select>
            {!standalone && <select aria-label="Text placement" value={style.placement ?? "above"} onChange={(e) => change({ placement: e.target.value as Style["placement"] })}>
              <option value="above">Above</option><option value="below">Below</option>
            </select>}
          </div>
          {tool.name === "parallel-channel" && <label className="rect-row">Channel line
            <select aria-label="Channel line" value={style.channelLine ?? "first"} onChange={(e) => change({ channelLine: e.target.value as Style["channelLine"] })}>
              <option value="first">First</option><option value="middle">Middle</option><option value="second">Second</option>
            </select></label>}
          {tool.name === "text" && <>
            <div className="rect-row">
              <label><input type="checkbox" checked={!!style.wrap} onChange={(e) => change({ wrap: e.target.checked ? 180 : undefined })}/>Wrap text</label>
              {style.wrap && <><input type="range" min="40" max="600" step="5" aria-label="Wrap width" value={style.wrap} onChange={(e) => change({ wrap: Number(e.target.value) })}/>{style.wrap}px</>}
            </div>
            {color("textBackground", "Background", "#f1f3f8")}
            {color("textBorder", "Border", "#787b86")}
          </>}
        </>}
        {tab === "Coordinates" && fields.map((field, i) => <div key={i} className="draw-point">
          <span>{field.name}</span>
          <div>
            {field.price && <input type="number" aria-label={`Price ${i + 1}`} required min={10 ** -decimals} step="any" value={rows[i].price} onChange={(e) => edit(i, { price: e.target.value })} />}
            {field.time && <input type="datetime-local" aria-label={`Time ${i + 1}`} required value={rows[i].time} onChange={(e) => edit(i, { time: e.target.value })} />}
          </div>
        </div>)}
      </fieldset>
      {error && <p className="refused">{error}</p>}
      <footer><span>{fixed && "Locked"}</span><button type="button" onClick={close}>{fixed ? "Close" : "Cancel"}</button>
        {!fixed && <button className="pick rect-save" type="submit">Apply</button>}
      </footer>
    </form>
  </DrawingDialog>;
}
