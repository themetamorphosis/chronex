import { useEffect, useRef, useState, type ReactNode } from "react";
import { byLength, GROUPS, HELP, label, length, parse } from "../intervals";
import { SESSIONS } from "../sessions";
import { useDismiss } from "../toolbar/useDismiss";
import { SPEEDS } from "./Clock";
import type { Replay } from "./useReplay";

const Icon = ({ path, filled }: { path: string; filled?: boolean }) => (
  <svg width="28" height="28" viewBox="0 0 28 28" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round">
    <path d={path} />
  </svg>
);
const SELECT = "M14 4v20M18 9h5v10h-5M10 9H5v10h5";

type Item = [title: string, choose: () => void, checked?: boolean];

interface MenuProps {
  title: string;
  pressed?: boolean;
  shown: ReactNode;
  items: Item[];
  /** Something to type above the items. */
  typed?: (close: () => void) => ReactNode;
}

function Menu({ title, pressed, shown, items, typed }: MenuProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));
  return (
    <div ref={box} className="replay-menu">
      <button title={title} aria-haspopup="menu" aria-pressed={pressed} aria-expanded={open} onClick={() => setOpen(!open)}>
        {shown}
      </button>
      {open && (
        <div className="menu" role="menu">
          {typed?.(() => setOpen(false))}
          {items.map(([name, choose, checked]) => (
            <button
              key={name}
              role={checked === undefined ? "menuitem" : "menuitemradio"}
              aria-checked={checked}
              className={checked ? "active" : ""}
              onClick={() => {
                setOpen(false);
                choose();
              }}
            >
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Any step size shorter than the chart's candles, typed like an interval. */
function OwnStep({ tf, onPick }: { tf: string; onPick: (step: string) => void }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const step = parse(text);
        if (!step) setProblem(HELP);
        else if (length(step) >= length(tf)) setProblem(`The step must be smaller than ${label(tf)}`);
        else onPick(step);
      }}
    >
      <input
        aria-label="Own step size"
        autoFocus
        value={text}
        placeholder="7m, 2h"
        onChange={(e) => {
          setText(e.target.value);
          setProblem(undefined);
        }}
      />
      {problem && <p>{problem}</p>}
    </form>
  );
}

/** Floats at the bottom of the chart. Until a start is chosen there is only the start menu. */
export function ReplayBar({ replay, tf }: { replay: Replay; tf: string }) {
  const { playing, speed, step, selecting, stopSelecting } = replay;
  useEffect(() => {
    if (!selecting) return;
    const escape = (e: KeyboardEvent) => e.key === "Escape" && stopSelecting();
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  });
  const sizes = GROUPS.flatMap(([, list]) => list).filter((size) => length(size) < length(tf));
  if (step && !sizes.includes(step)) sizes.push(step);

  return (
    <div className="replay-bar" role="toolbar" aria-label="Replay">
      <Menu
        title="Where to start"
        pressed={selecting}
        shown={
          <>
            <Icon path={SELECT} />
            Select bar
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2">
              <path d="M4 6.5l4 4 4-4" />
            </svg>
          </>
        }
        items={[
          ["Select bar", replay.select],
          ["Select date", replay.ask],
          ["First available day", replay.first],
          ["Random bar", replay.random],
        ]}
      />
      {replay.now !== undefined && (
        <>
          <i />
          <button className="tool" title={`${playing ? "Pause" : "Play"} (Shift+Down)`} onClick={replay.togglePlay}>
            <Icon filled={!playing} path={playing ? "M10.5 7v14M17.5 7v14" : "M9.5 7v14l11-7z"} />
          </button>
          <button className="tool" title="Step back (Shift+Left)" onClick={replay.back}>
            <Icon path="M19 7v14L9.5 14zM7.5 7v14" />
          </button>
          <button className="tool" title="Step forward (Shift+Right)" onClick={replay.forward}>
            <Icon path="M9 7v14l9.5-7zM20.5 7v14" />
          </button>
          <Menu title="Updates per second" shown={`${speed}x`} items={SPEEDS.map((s) => [`${s}x`, () => replay.pickSpeed(s), s === speed])} />
          <Menu
            title="Step size"
            shown={step ? label(step) : "Auto"}
            typed={(close) => (
              <OwnStep
                tf={tf}
                onPick={(size) => {
                  close();
                  replay.pickStep(size);
                }}
              />
            )}
            items={[
              ["Auto", () => replay.pickStep(undefined), !step],
              ...sizes.sort(byLength).map((size): Item => [label(size), () => replay.pickStep(size), size === step]),
            ]}
          />
          <i />
          <Menu
            title="Jump ahead"
            shown={<Icon path="M5 20c1-8 11-13 17-6M22 7v7h-7" />}
            items={[
              ...SESSIONS.map((s): Item => [`Next ${s.name} session`, () => replay.nextSession(s.id)]),
              ["Next day", () => replay.next("D")],
              ["Next week", () => replay.next("W")],
              ["To a date…", replay.askDate],
              ["To a price…", replay.askPrice],
            ]}
          />
          <button className="tool" title="To the end of the data" onClick={replay.toEnd}>
            <Icon path="M6 7v14l7-7zM13 7v14l7-7zM22 7v14" />
          </button>
        </>
      )}
      <button className="tool" title="Close replay" onClick={replay.close}>
        <Icon path="M8.5 8.5l11 11M19.5 8.5l-11 11" />
      </button>
    </div>
  );
}
