import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDismiss } from "../toolbar/useDismiss";
import { fromWall, shifted } from "../zones";
import type { Drawings } from "./Drawings";
import { Icon, LOCKED, TRASH, UNLOCKED } from "./Icon";
import { DASHES, inkOf, WIDTHS, type Dash, type Drawing, type Point } from "./model";
import { toolOf } from "./tools";

const COLORS = ["auto", "#000000", "#e6474e", "#f7931a", "#089981", "#2962ff", "#9c27b0", "#9c9c9c"];
const GEAR = "M9 5.5h10l5 8.5-5 8.5H9L4 14zM17.5 14a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0";
const DASH_NAMES: Record<Dash, string> = { solid: "Solid line", dashed: "Dashed line", dotted: "Dotted line" };
const DASH_LINES: Record<Dash, string | undefined> = { solid: undefined, dashed: "5 3", dotted: "1.5 2.5" };

const Line = ({ width = 1, dash = "solid" }: { width?: number; dash?: Dash }) => (
  <svg width="28" height="28" viewBox="0 0 28 28" stroke="currentColor" strokeWidth={width} strokeDasharray={DASH_LINES[dash]}>
    <path d="M4 14h20" />
  </svg>
);

/** A button that opens something below it. */
function Popup({ title, face, kind, children }: { title: string; face: ReactNode; kind: "menu" | "dialog"; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDismiss(box, open, close);
  return (
    <div ref={box} className="style-popup">
      <button className="tool" title={title} aria-haspopup={kind} aria-expanded={open} onClick={() => setOpen(!open)}>
        {face}
      </button>
      {open && children(close)}
    </div>
  );
}

/** Only once the user is done choosing, so that trying colors is one undo. React's own onChange comes with every try. */
function OwnColor({ value, onPick }: { value: string; onPick: (color: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(onPick);
  useEffect(() => void (latest.current = onPick));
  useEffect(() => {
    const it = input.current!;
    const done = () => latest.current(it.value);
    it.addEventListener("change", done);
    return () => it.removeEventListener("change", done);
  }, []);
  return <input ref={input} type="color" aria-label="Other color" title="Other color" defaultValue={value} />;
}

interface Props {
  drawings: Drawings;
  drawing: Drawing;
  background: string;
  decimals: number;
  zone: string;
}

/** Floats over the chart while a drawing is selected. */
export function StyleBar({ drawings, drawing, background, decimals, zone }: Props) {
  const { id, style, locked } = drawing;
  const change = (part: Partial<Drawing["style"]>) => drawings.change(id, { style: part });
  const ink = inkOf(style, background);
  return (
    <div className="style-bar" role="toolbar" aria-label={toolOf(drawing.tool)!.title}>
      <Popup
        title="Color"
        kind="menu"
        face={
          <svg width="28" height="28" viewBox="0 0 28 28">
            <rect x="6" y="6" width="16" height="16" rx="3" fill={ink} />
          </svg>
        }
      >
        {(close) => (
          <div className="menu swatches" role="menu" aria-label="Color">
            {COLORS.map((color) => (
              <button
                key={color}
                role="menuitemradio"
                aria-checked={style.color === color}
                title={color === "auto" ? "Standard color" : color}
                className={style.color === color ? "active" : ""}
                onClick={() => (close(), style.color !== color && change({ color }))}
              >
                <i style={{ background: inkOf({ ...style, color }, background) }} />
              </button>
            ))}
            <OwnColor value={ink} onPick={(color) => (close(), change({ color }))} />
          </div>
        )}
      </Popup>
      <Popup title="Thickness" kind="menu" face={<Line width={style.width} />}>
        {(close) => (
          <div className="menu" role="menu" aria-label="Thickness">
            {WIDTHS.map((width) => (
              <button
                key={width}
                role="menuitemradio"
                aria-checked={style.width === width}
                className={style.width === width ? "active" : ""}
                onClick={() => (close(), style.width !== width && change({ width }))}
              >
                <Line width={width} />
                {width}px
              </button>
            ))}
          </div>
        )}
      </Popup>
      <Popup title="Line style" kind="menu" face={<Line dash={style.dash} />}>
        {(close) => (
          <div className="menu" role="menu" aria-label="Line style">
            {DASHES.map((dash) => (
              <button
                key={dash}
                role="menuitemradio"
                aria-checked={style.dash === dash}
                className={style.dash === dash ? "active" : ""}
                onClick={() => (close(), style.dash !== dash && change({ dash }))}
              >
                <Line dash={dash} />
                {DASH_NAMES[dash]}
              </button>
            ))}
          </div>
        )}
      </Popup>
      <Popup title="Drawing settings" kind="dialog" face={<Icon path={GEAR} />}>
        {(close) => (
          <Settings
            points={drawing.points}
            fixed={drawings.isLocked(drawing)}
            decimals={decimals}
            zone={zone}
            onDone={(points) => {
              close();
              if (points) drawings.change(id, { points });
            }}
          />
        )}
      </Popup>
      <button className="tool" title={locked ? "Unlock" : "Lock"} aria-pressed={locked} onClick={() => drawings.change(id, { locked: !locked })}>
        <Icon path={locked ? LOCKED : UNLOCKED} />
      </button>
      <button className="tool" title="Remove (Delete)" onClick={() => drawings.remove([drawing])}>
        <Icon path={TRASH} />
      </button>
    </div>
  );
}

/** 2024-02-14T13:30, as the field wants it. */
const wall = (time: number, zone: string) => new Date(shifted(time, zone) * 1000).toISOString().slice(0, 16);

interface SettingsProps {
  points: readonly Point[];
  /** Locked: only to read. */
  fixed: boolean;
  decimals: number;
  zone: string;
  /** Without points nothing changed. */
  onDone: (points?: Point[]) => void;
}

/** The exact price and time of every point. */
function Settings({ points, fixed, decimals, zone, onDone }: SettingsProps) {
  const [rows, setRows] = useState(() => points.map(({ time, price }) => ({ price: String(price), time: wall(time, zone) })));
  const edit = (i: number, part: Partial<(typeof rows)[number]>) => setRows(rows.map((row, at) => (at === i ? { ...row, ...part } : row)));
  const submit = () => {
    const next = rows.map(({ price, time }, i) => ({
      // What wasn't touched stays exactly the same, also where the field shows less than there is.
      price: price === String(points[i].price) ? points[i].price : Number(price),
      time: time === wall(points[i].time, zone) ? points[i].time : fromWall(Date.parse(`${time}Z`) / 1000, zone),
    }));
    if (next.some(({ price, time }) => !(price > 0) || !(time > 0))) return;
    onDone(next.some(({ price, time }, i) => price !== points[i].price || time !== points[i].time) ? next : undefined);
  };
  return (
    <form
      className="menu drawing-settings"
      role="dialog"
      aria-label="Drawing settings"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {rows.map(({ price, time }, i) => (
        <fieldset key={i} disabled={fixed}>
          <legend>{rows.length > 1 ? `Point ${i + 1}` : "Point"}</legend>
          <input type="number" aria-label={`Price ${i + 1}`} required min={10 ** -decimals} step="any" value={price} onChange={(e) => edit(i, { price: e.target.value })} />
          <input type="datetime-local" aria-label={`Time ${i + 1}`} required value={time} onChange={(e) => edit(i, { time: e.target.value })} />
        </fieldset>
      ))}
      {fixed ? <p>Locked</p> : <button className="pick">Apply</button>}
    </form>
  );
}
