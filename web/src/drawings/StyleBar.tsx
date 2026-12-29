import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDismiss } from "../toolbar/useDismiss";
import type { Drawings } from "./Drawings";
import { Icon } from "../Icon";
import { LEVELS, LOCKED, SETTINGS, TEXT, TRASH, UNLOCKED } from "../icons";
import type { Side } from "../api";
import { DASHES, inkOf, WIDTHS, type Dash, type Drawing, type Fill } from "./model";
import { standardOf, styleOf, toolOf } from "./tools";
import { LevelSettings } from "./LevelSettings";
import { ManagementButtons, type Panel } from "./DrawingManager";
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
  open: (panel: Panel) => void;
  drawings: Drawings;
  drawing: Drawing;
  background: string;
  onPosition?: (side: Side, prices: { entry: number; target: number; stop: number }) => void;
}

/** Floats over the chart while a drawing is selected. */
export function StyleBar({ open, drawings, drawing, background, onPosition }: Props) {
  const { id, locked } = drawing;
  const style = styleOf(drawing);
  const tool = toolOf(drawing.tool)!;
  const { side } = tool;
  const change = (part: Partial<Drawing["style"]>) => drawings.change(id, { style: part });
  const ink = inkOf(style, background);
  return (
    <div className="style-bar" role="toolbar" aria-label={tool.title}>
      {style.fill && <FillPopup title={side ? "Target color" : "Background"} fill={style.fill} onChange={(fill) => change({ fill })} />}
      {style.stop && <FillPopup title="Stop color" fill={style.stop} onChange={(stop) => change({ stop })} />}
      {tool.text && drawing.tool !== "note" && <button className="tool" title="Text" aria-haspopup="dialog" onClick={() => open("Text")}>
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
          <path d="M7 9V6h14v3M14 6v13m-3 0h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <rect x="5" y="22" width="18" height="3" rx="1" fill={style.textColor ?? ink} />
        </svg>
      </button>}
      {drawing.tool === "note" && (
        <Popup title="Text" kind="dialog" face={<Icon path={TEXT} />} shown={!style.text && !drawings.isLocked(drawing)}>
          {(close) => <TextSettings text={style.text ?? ""} size={style.size ?? 14} fixed={drawings.isLocked(drawing)} onDone={change} onClose={close} />}
        </Popup>
      )}
      {style.levels && (
        <Popup title="Levels" kind="dialog" face={<Icon path={LEVELS} />}>
          {(close) => (
            <LevelSettings
              style={style}
              levels={style.levels!}
              standard={standardOf(drawing.tool).levels!}
              fixed={drawings.isLocked(drawing)}
              onDone={(patch) => {
                close();
                if (Object.keys(patch).length) change(patch);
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
      <ManagementButtons open={open} />
      <button className="tool" title="Drawing settings" aria-haspopup="dialog" onClick={() => open("Settings")}><Icon path={SETTINGS} /></button>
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
