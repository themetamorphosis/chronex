import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDismiss } from "../toolbar/useDismiss";
import { fromWall, shifted } from "../zones";
import type { Drawings } from "./Drawings";
import { Icon } from "../Icon";
import { LEVELS, LOCKED, SETTINGS, TEXT, TRASH, UNLOCKED } from "../icons";
import type { Side } from "../api";
import { DASHES, inkOf, isAccount, isRisk, WIDTHS, type Dash, type Drawing, type Fill, type Point, type Style, type Tool } from "./model";
import { standardOf, styleOf, toolOf } from "./tools";
import { LevelSettings } from "./LevelSettings";
import { RectangleSettings } from "./RectangleSettings";
import type { Painter } from "./Painter";
import { TextSettings } from "./TextSettings";

const COLORS = ["auto", "#000000", "#e6474e", "#f7931a", "#089981", "#2962ff", "#9c27b0", "#9c9c9c"];
/** The first two are those of a new position, the third is that of a new rectangle. */
const FILLS = ["#ffffff", "#808080", "#90b8f4", "#000000", "#e6474e", "#f7931a", "#089981", "#2962ff", "#9c27b0"];
const DASH_NAMES: Record<Dash, string> = { solid: "Solid line", dashed: "Dashed line", dotted: "Dotted line" };
const DASH_LINES: Record<Dash, string | undefined> = { solid: undefined, dashed: "5 3", dotted: "1.5 2.5" };

const Line = ({ width = 1, dash = "solid" }: { width?: number; dash?: Dash }) => (
  <svg width="28" height="28" viewBox="0 0 28 28" stroke="currentColor" strokeWidth={Math.min(width, 14)} strokeDasharray={DASH_LINES[dash]}>
    {/* A line of an odd width is sharp on half a pixel. */}
    <path d={`M4 ${width % 2 ? 14.5 : 14}h20`} />
  </svg>
);

/** A button that opens something below it. */
function Popup({ title, face, kind, shown = false, children }: { title: string; face: ReactNode; kind: "menu" | "dialog"; shown?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(shown);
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
function useDone(onPick: (value: string) => void) {
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(onPick);
  useEffect(() => void (latest.current = onPick));
  useEffect(() => {
    const it = input.current!;
    const done = () => latest.current(it.value);
    it.addEventListener("change", done);
    return () => it.removeEventListener("change", done);
  }, []);
  return input;
}

function OwnColor({ value, onPick }: { value: string; onPick: (color: string) => void }) {
  return <input ref={useDone(onPick)} type="color" aria-label="Other color" title="Other color" defaultValue={value} />;
}

function Opacity({ value, onPick }: { value: number; onPick: (opacity: number) => void }) {
  const [shown, setShown] = useState(value);
  return (
    <label className="opacity">
      <input ref={useDone((text) => onPick(Number(text)))} type="range" min="0" max="100" aria-label="Opacity" title="Opacity" defaultValue={value} onInput={(e) => setShown(Number(e.currentTarget.value))} />
      {shown}%
    </label>
  );
}

/** The color and opacity of the inside of something. */
function FillPopup({ title, fill, onChange }: { title: string; fill: Fill; onChange: (fill: Fill) => void }) {
  return (
    <Popup
      title={title}
      kind="menu"
      face={
        <svg width="28" height="28" viewBox="0 0 28 28">
          <rect x="6.5" y="6.5" width="15" height="15" rx="3" fill={fill.color} fillOpacity={fill.opacity / 100} stroke="currentColor" />
        </svg>
      }
    >
      {(close) => (
        <div className="menu swatches" role="menu" aria-label={title}>
          {FILLS.map((color) => (
            <button
              key={color}
              role="menuitemradio"
              aria-checked={fill.color === color}
              title={color}
              className={fill.color === color ? "active" : ""}
              onClick={() => (close(), fill.color !== color && onChange({ ...fill, color }))}
            >
              <i style={{ background: color }} />
            </button>
          ))}
          <OwnColor value={fill.color} onPick={(color) => (close(), onChange({ ...fill, color }))} />
          <Opacity value={fill.opacity} onPick={(opacity) => onChange({ ...fill, opacity })} />
        </div>
      )}
    </Popup>
  );
}

interface Props {
  painter: Painter;
  onInline: () => void;
  drawings: Drawings;
  drawing: Drawing;
  background: string;
  decimals: number;
  zone: string;
  onPosition?: (side: Side, prices: { entry: number; target: number; stop: number }) => void;
}

/** Floats over the chart while a drawing is selected. */
export function StyleBar({ painter, onInline, drawings, drawing, background, decimals, zone, onPosition }: Props) {
  const { id, locked } = drawing;
  const rectangle = drawing.tool === "rectangle";
  const [panel, setPanel] = useState<"Text" | "Style">();
  const [edit, setEdit] = useState(0);
  useEffect(() => {
    drawings.onEditText = rectangle ? onInline : () => setEdit((n) => n + 1);
    return () => { drawings.onEditText = undefined; };
  }, [drawings, rectangle, onInline]);
  const style = styleOf(drawing);
  const tool = toolOf(drawing.tool)!;
  const { side } = tool;
  const change = (part: Partial<Drawing["style"]>) => drawings.change(id, { style: part });
  const ink = inkOf(style, background);
  return (
    <div className="style-bar" role="toolbar" aria-label={tool.title}>
      {style.fill && <FillPopup title={side ? "Target color" : "Background"} fill={style.fill} onChange={(fill) => change({ fill })} />}
      {style.stop && <FillPopup title="Stop color" fill={style.stop} onChange={(stop) => change({ stop })} />}
      {rectangle && <button className="tool" title="Text" aria-haspopup="dialog" onClick={() => setPanel("Text")}>
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
          <path d="M7 9V6h14v3M14 6v13m-3 0h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <rect x="5" y="22" width="18" height="3" rx="1" fill={style.textColor ?? ink} />
        </svg>
      </button>}
      {panel && <RectangleSettings {...{ drawing, drawings, painter, background, zone, decimals }} initial={panel} close={() => setPanel(undefined)} />}
      {tool.text === true && (
        // A new one is there to be typed in.
        <Popup key={edit} title="Text" kind="dialog" face={<Icon path={TEXT} />} shown={(edit > 0 || !style.text) && !drawings.isLocked(drawing)}>
          {(close) => <TextSettings text={style.text ?? ""} size={style.size ?? 14} fixed={drawings.isLocked(drawing)} onDone={change} onClose={close} />}
        </Popup>
      )}
      {style.levels && (
        <Popup title="Levels" kind="dialog" face={<Icon path={LEVELS} />}>
          {(close) => (
            <LevelSettings
              levels={style.levels!}
              standard={standardOf(drawing.tool).levels!}
              fixed={drawings.isLocked(drawing)}
              onDone={(levels) => {
                close();
                if (levels) change({ levels });
              }}
            />
          )}
        </Popup>
      )}
      {(tool.text === true || (tool.lines && style.width > 0 && !style.levels)) && (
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
      )}
      {tool.lines && (
        <Popup title={style.fill ? "Border" : "Thickness"} kind="menu" face={<Line width={style.width || 1} dash={style.width ? "solid" : "dotted"} />}>
          {(close) => (
            <div className="menu" role="menu" aria-label="Thickness">
              {(style.fill ? [0, ...WIDTHS] : (tool.widths ?? WIDTHS)).map((width) => (
                <button
                  key={width}
                  role="menuitemradio"
                  aria-checked={style.width === width}
                  className={style.width === width ? "active" : ""}
                  onClick={() => (close(), style.width !== width && change({ width }))}
                >
                  {width > 0 && <Line width={width} />}
                  {width > 0 ? `${width}px` : "No border"}
                </button>
              ))}
            </div>
          )}
        </Popup>
      )}
      {tool.lines && style.width > 0 && !tool.widths && (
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
      )}
      {rectangle ? (
        <button className="tool" title="Drawing settings" aria-haspopup="dialog" onClick={() => setPanel("Style")}><Icon path={SETTINGS} /></button>
      ) : tool.rows?.length !== 0 && (
        <Popup title="Drawing settings" kind="dialog" face={<Icon path={SETTINGS} />}>
          {(close) => (
            <Settings
              tool={tool}
              points={drawing.points}
              style={style}
              fixed={drawings.isLocked(drawing)}
              decimals={decimals}
              zone={zone}
              onDone={(change) => {
                close();
                if (change) drawings.change(id, change);
              }}
            />
          )}
        </Popup>
      )}
      <button className="tool" title={locked ? "Unlock" : "Lock"} aria-pressed={locked} onClick={() => drawings.change(id, { locked: !locked })}>
        <Icon path={locked ? LOCKED : UNLOCKED} />
      </button>
      <button className="tool" title="Remove (Delete)" onClick={() => drawings.remove([drawing])}>
        <Icon path={TRASH} />
      </button>
      {side && onPosition && (
        <button
          className="place-order"
          onClick={() => {
            const [entry, target, stop] = drawing.points.map((p) => p.price);
            onPosition(side, { entry, target, stop });
          }}
        >
          Place order
        </button>
      )}
    </div>
  );
}

/** 2024-02-14T13:30, as the field wants it. */
const wall = (time: number, zone: string) => new Date(shifted(time, zone) * 1000).toISOString().slice(0, 16);

interface SettingsProps {
  tool: Tool;
  style: Style;
  points: readonly Point[];
  /** Locked: only to read. */
  fixed: boolean;
  decimals: number;
  zone: string;
  /** Without anything nothing changed. */
  onDone: (change?: { points?: Point[]; style?: Partial<Style> }) => void;
}

/** The exact price and time of every point, and the money of a position. */
function Settings({ tool, style, points, fixed, decimals, zone, onDone }: SettingsProps) {
  const [rows, setRows] = useState(() => points.map(({ time, price }) => ({ price: String(price), time: wall(time, zone) })));
  const [account, setAccount] = useState(String(style.account));
  const [risk, setRisk] = useState(String(style.risk));
  const [refused, setRefused] = useState<string>();
  const money = style.account !== undefined;
  const fields = tool.rows ?? points.map((_, i) => ({ name: points.length > 1 ? `Point ${i + 1}` : "Point", price: true, time: true }));
  const edit = (i: number, part: Partial<(typeof rows)[number]>) => setRows(rows.map((row, at) => (at === i ? { ...row, ...part } : row)));
  const submit = () => {
    const next = rows.map(({ price, time }, i) => ({
      // What wasn't touched stays exactly the same, also where the field shows less than there is.
      price: price === String(points[i].price) ? points[i].price : Number(price),
      time: time === wall(points[i].time, zone) ? points[i].time : fromWall(Date.parse(`${time}Z`) / 1000, zone),
    }));
    if (next.some(({ price, time }) => !(price > 0) || !(time > 0))) return;
    const moved = next.some(({ price, time }, i) => price !== points[i].price || time !== points[i].time);
    // What belongs together moves together: the levels of a position start where it does.
    if (moved && tool.side) [next[1].time, next[2].time, next[3].price] = [next[0].time, next[0].time, next[0].price];
    const why = tool.refuse?.(next) ?? (money && !(isAccount(Number(account)) && isRisk(Number(risk))) ? "The account must be above 0, and the risk from 0 to 100%." : undefined);
    if (why) return setRefused(why);
    const other = money && (Number(account) !== style.account || Number(risk) !== style.risk);
    onDone(moved || other ? { ...(moved && { points: next }), ...(other && { style: { account: Number(account), risk: Number(risk) } }) } : undefined);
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
      {money && (
        <fieldset disabled={fixed}>
          <legend>Account size in $ and risk in %</legend>
          <input type="number" aria-label="Account size" required min="0" step="any" value={account} onChange={(e) => setAccount(e.target.value)} />
          <input type="number" aria-label="Risk %" required min="0" max="100" step="any" value={risk} onChange={(e) => setRisk(e.target.value)} />
        </fieldset>
      )}
      {fields.map((field, i) => (
        <fieldset key={i} disabled={fixed}>
          <legend>{field.name}</legend>
          {field.price && <input type="number" aria-label={`Price ${i + 1}`} required min={10 ** -decimals} step="any" value={rows[i].price} onChange={(e) => edit(i, { price: e.target.value })} />}
          {field.time && <input type="datetime-local" aria-label={`Time ${i + 1}`} required value={rows[i].time} onChange={(e) => edit(i, { time: e.target.value })} />}
        </fieldset>
      ))}
      {refused && <p className="refused">{refused}</p>}
      {fixed ? <p>Locked</p> : <button className="pick">Apply</button>}
    </form>
  );
}
