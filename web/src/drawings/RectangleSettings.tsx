import { label as intervalLabel } from "../intervals";
import { useEffect, useRef, useState } from "react";
import { fromWall, shifted } from "../zones";
import { Chevron } from "../Icon";
import type { Drawings } from "./Drawings";
import type { Painter } from "./Painter";
import { DASHES, MOST_TEXT, WIDTHS, inkOf, type Drawing, type Style } from "./model";
import { standardOf, styleOf } from "./tools";
import { SIZES } from "./tools/text";

const tabs = ["Style", "Text", "Coordinates", "Visibility"] as const;
const units = { m: "Minutes", h: "Hours", D: "Days", W: "Weeks", M: "Months" };
const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1);

interface Props {
  drawing: Drawing;
  drawings: Drawings;
  painter: Painter;
  initial: "Text" | "Style";
  background: string;
  zone: string;
  decimals: number;
  close: () => void;
}

function Choice<T extends string>({ name, value, choices, change }: {
  name: string; value: T; choices: readonly T[]; change: (value: T) => void;
}) {
  return (
    <span className="rect-choice">
      <select aria-label={name} value={value} onChange={(e) => change(e.target.value as T)}>
        {choices.map((v) => <option key={v} value={v}>{capitalize(v)}</option>)}
      </select>
      <Chevron />
    </span>
  );
}

export function RectangleSettings({ drawing, drawings, painter, initial, background, zone, decimals, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<typeof tabs[number]>(initial);
  const [style, setStyle] = useState(() => styleOf(drawing));
  const change = (patch: Partial<Style>) => setStyle((s) => ({ ...s, ...patch }));
  const [template, setTemplate] = useState(false);
  const wall = (time: number) => new Date(shifted(time, zone) * 1000).toISOString().slice(0, 16);
  const [rows, setRows] = useState(() => drawing.points.map((p) => ({ price: String(p.price), time: wall(p.time) })));
  const [error, setError] = useState("");
  const locked = drawings.isLocked(drawing);
  const fill = style.fill!;
  const hidden = style.hiddenUnits ?? [];
  const middle = style.middle ?? { color: "#787b86", width: 1, dash: "dashed" };
  useEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    panel.focus();
    return () => panel.close();
  }, []);
  useEffect(() => {
    painter.previewStyle(drawing.id, style);
    return () => painter.previewStyle(drawing.id);
  }, [painter, drawing.id, style]);
  const save = () => {
    const points = rows.map(({ time, price }, i) => ({
      time: time === wall(drawing.points[i].time) ? drawing.points[i].time : fromWall(Date.parse(time + "Z") / 1000, zone),
      price: Number(price),
    }));
    if (points.some((p) => !(p.price >= 10 ** -decimals && p.time > 0))) {
      setTab("Coordinates");
      return setError("Enter a valid price and date for each corner.");
    }
    if (hidden.length === Object.keys(units).length) {
      setTab("Visibility");
      return setError("Choose at least one interval.");
    }
    const moved = points.some((p, i) => p.time !== drawing.points[i].time || p.price !== drawing.points[i].price);
    if (moved || JSON.stringify(style) !== JSON.stringify(styleOf(drawing))) {
      drawings.change(drawing.id, { style, ...(moved && { points }) });
    }
    close();
  };
  return (
    <dialog ref={dialog} className="rectangle-settings" aria-label="Rectangle settings" onCancel={close}
      onKeyDown={(e) => e.stopPropagation()} onClick={(e) => {
        if (e.target === dialog.current) close();
        setTemplate(false);
      }}>
      <div className="rect-panel">
        <header>Rectangle
          <button title="Close" onClick={close}>
            <svg width="22" height="22" viewBox="0 0 22 22" stroke="currentColor" strokeWidth="1.4"><path d="M4 4l14 14M18 4 4 18"/></svg>
          </button>
        </header>
        <nav aria-label="Rectangle options">
          {tabs.map((name) => <button key={name} aria-pressed={tab === name} onClick={() => { setTab(name); setError(""); }}>{name}</button>)}
        </nav>
        <fieldset disabled={locked}>
          {tab === "Text" && <>
            <div className="rect-type">
              <input type="color" title="Text color" aria-label="Text color" value={style.textColor ?? inkOf(style, background)} onChange={(e) => change({ textColor: e.target.value })} />
              <Choice name="Text size" value={String(style.size ?? 14)} choices={SIZES.map(String)} change={(n) => change({ size: Number(n) })} />
              <button title="Bold" aria-pressed={!!style.bold} onClick={() => change({ bold: !style.bold })}>
                <svg viewBox="0 0 20 20"><path d="M5 3h5.5a3.5 3.5 0 0 1 0 7H5zm0 7h6a3.5 3.5 0 0 1 0 7H5z" strokeWidth="2.1"/></svg>
              </button>
              <button title="Italic" aria-pressed={!!style.italic} onClick={() => change({ italic: !style.italic })}>
                <svg viewBox="0 0 20 20"><path d="M9 3h7m-4 0L8 17m-4 0h7" strokeWidth="1.5"/></svg>
              </button>
            </div>
            <textarea aria-label="Words" placeholder="Add text" maxLength={MOST_TEXT} value={style.text ?? ""} onChange={(e) => change({ text: e.target.value })} />
            <div className="rect-row">Text alignment
              <Choice name="Text placement" choices={["inside", "above", "below"] as const} value={style.placement ?? "inside"} change={(placement) => change({ placement })} />
              <Choice name="Text alignment" choices={["left", "center", "right"] as const} value={style.align ?? "center"} change={(align) => change({ align })} />
            </div>
          </>}
          {tab === "Style" && <>
            <div className="rect-row">Border
              <input type="color" aria-label="Border color" value={inkOf(style, background)} onChange={(e) => change({ color: e.target.value })} />
              <Choice name="Border width" choices={["None", ...WIDTHS.map((n) => n + "px")]} value={style.width ? style.width + "px" : "None"} change={(value) => change({ width: parseInt(value) || 0 })} />
              <Choice name="Border style" choices={DASHES} value={style.dash} change={(dash) => change({ dash })} />
            </div>
            <div className="rect-row rect-middle">
              <label><input type="checkbox" checked={!!style.middle} onChange={(e) => change({ middle: e.target.checked ? middle : undefined })} />Middle line</label>
              {style.middle && <>
                <input type="color" aria-label="Middle line color" value={middle.color} onChange={(e) => change({ middle: { ...middle, color: e.target.value } })} />
                <Choice name="Middle line width" choices={WIDTHS.map((v) => v + "px")} value={middle.width + "px"} change={(v) => change({ middle: { ...middle, width: parseInt(v) } })} />
                <Choice name="Middle line style" choices={DASHES} value={middle.dash} change={(dash) => change({ middle: { ...middle, dash } })} />
              </>}
            </div>
            <div className="rect-row">Background
              <input type="color" aria-label="Background color" value={fill.color} onChange={(e) => change({ fill: { ...fill, color: e.target.value } })} />
              <input type="range" aria-label="Background opacity" value={fill.opacity} onChange={(e) => change({ fill: { ...fill, opacity: Number(e.target.value) } })} />
              <output>{fill.opacity}%</output>
            </div>
            <div className="rect-extend">
              <label><input type="checkbox" checked={!!style.extendLeft} onChange={(e) => change({ extendLeft: e.target.checked })} />Extend left</label>
              <label><input type="checkbox" checked={!!style.extendRight} onChange={(e) => change({ extendRight: e.target.checked })} />Extend right</label>
            </div>
          </>}
          {tab === "Coordinates" && rows.map((row, i) => (
            <div key={i}>
              <div>Point {i + 1}</div>
              <div className="rect-row">
                <input type="number" aria-label={`Price ${i+1}`} step={10 ** -decimals} value={row.price} onChange={(e) => setRows(rows.map((r, j) => j === i ? { ...r, price: e.target.value } : r))} />
                <input type="datetime-local" aria-label={`Time ${i+1}`} value={row.time} onChange={(e) => setRows(rows.map((r, j) => j === i ? { ...r, time: e.target.value } : r))} />
              </div>
            </div>
          ))}
          {error && <span role="alert">{error}</span>}
          {tab === "Visibility" && style.interval && <div className="rect-row">
            {intervalLabel(style.interval.tf)} {style.interval.range === "only" ? "only" : "and " + style.interval.range}
            <button onClick={() => change({ interval: undefined, hiddenUnits: [] })}>All intervals</button>
          </div>}
          {tab === "Visibility" && Object.entries(units).map(([key, title]) => (
            <label key={key}><input type="checkbox" checked={!hidden.includes(key)} onChange={(e) => change({ interval: undefined, hiddenUnits: e.target.checked ? hidden.filter((u) => u !== key) : [...hidden, key] })} />{title}</label>
          ))}
        </fieldset>
        <footer>
          {!locked && <button aria-expanded={template} onClick={(e) => { e.stopPropagation(); setTemplate(!template); }}>Template <Chevron /></button>}
          {template && <div className="rect-templates">
            <button onClick={() => drawings.saveAsDefault({ ...drawing, style })}>Save as default</button>
            <button onClick={() => setStyle({ ...standardOf("rectangle"), ...drawings.options.styles.rectangle, text: style.text })}>Apply default</button>
            <button onClick={() => setStyle({ ...standardOf("rectangle"), text: style.text })}>Reset style</button>
          </div>}
          <span />
          <button onClick={close}>{locked ? "Close" : "Cancel"}</button>
          {!locked && <button className="rect-save" onClick={save}>Ok</button>}
        </footer>
      </div>
    </dialog>
  );
}
