import { useEffect, useRef, useState } from "react";
import { HELP, inWords, parse } from "../intervals";
import { useDismiss } from "./useDismiss";

/** Opens when you start typing a number, and changes the interval on Enter. */
export function IntervalBox({ onPick }: { onPick: (tf: string) => void }) {
  const [text, setText] = useState<string>();
  const box = useRef<HTMLFormElement>(null);
  const open = text !== undefined;
  const close = () => setText(undefined);
  useDismiss(box, open, close);

  useEffect(() => {
    const start = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest("input, textarea, [contenteditable]");
      if (typing || e.ctrlKey || e.altKey || e.metaKey || !/^\d$/.test(e.key)) return;
      e.preventDefault();
      // Added to what is there, in case the next key comes before the box has the focus.
      setText((old = "") => old + e.key);
    };
    document.addEventListener("keydown", start);
    return () => document.removeEventListener("keydown", start);
  }, []);

  if (!open) return null;
  const tf = parse(text);
  return (
    <form
      ref={box}
      className="interval-box"
      onSubmit={(e) => {
        e.preventDefault();
        if (!tf) return;
        close();
        onPick(tf);
      }}
    >
      <label>
        Change interval
        <input
          autoFocus
          value={text}
          onFocus={(e) => e.target.setSelectionRange(text.length, text.length)}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <p>{tf ? inWords(tf) : HELP}</p>
    </form>
  );
}
