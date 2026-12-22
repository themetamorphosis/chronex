import { useRef, useState } from "react";
import { useDismiss } from "../toolbar/useDismiss";
import type { Indicators } from "./Indicators";
import { KINDS } from "./kinds";

/** In the top bar: a window with every indicator there is. A click puts one on the chart. */
export function IndicatorButton({ indicators }: { indicators: Indicators }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    setText("");
  };
  useDismiss(box, open, close);
  const words = text.toLowerCase().split(/\s+/);
  const found = Object.entries(KINDS)
    .map(([kind, { title, name }]) => ({ kind, title, words: `${title} ${kind} ${name({})}`.toLowerCase() }))
    .filter((it) => words.every((word) => it.words.includes(word)));

  return (
    <div ref={box} className="indicator-button">
      <button title="Indicators" aria-haspopup="dialog" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round">
          <path d="M4.5 13l5-5 4 3.5 6-6M6 23v-5h4v5M12 23v-7h4v7M18 23V12h4v11M4 23h20" />
        </svg>
        Indicators
      </button>
      {open && (
        <div className="indicator-window" role="dialog" aria-label="Indicators">
          <header>
            <h2>Indicators</h2>
            <CloseButton onClick={close} />
          </header>
          <input autoFocus type="text" placeholder="Search" aria-label="Search indicators" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="list">
            {found.map(({ kind, title }) => (
              <button key={kind} onClick={() => indicators.add(kind)}>
                {title}
              </button>
            ))}
            {!found.length && <p>No indicator has that name.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="tool" title="Close" onClick={onClick}>
      <svg width="18" height="18" viewBox="0 0 18 18" stroke="currentColor" strokeWidth="1.2">
        <path d="M3 3l12 12M15 3L3 15" />
      </svg>
    </button>
  );
}
