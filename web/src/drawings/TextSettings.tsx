import { useEffect, useRef, useState } from "react";
import { MOST_TEXT } from "./model";
import { SIZES } from "./tools/text";

interface Props {
  text: string;
  size: number;
  /** Locked: only to read. */
  fixed: boolean;
  onDone: (style: { text?: string; size?: number }) => void;
  onClose: () => void;
}

/** What a text or note says. However it is closed, what was typed stays. */
export function TextSettings({ text, size, fixed, onDone, onClose }: Props) {
  const [typed, setTyped] = useState(text);
  const [chosen, setChosen] = useState(size);
  const keep = useRef(() => {});
  useEffect(() => {
    keep.current = () => {
      if (!fixed && (typed !== text || chosen !== size)) onDone({ text: typed, size: chosen });
    };
  });
  useEffect(() => () => keep.current(), []);
  return (
    <form
      className="menu drawing-settings text-settings"
      role="dialog"
      aria-label="Text"
      onSubmit={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <textarea
        aria-label="Words"
        autoFocus
        readOnly={fixed}
        rows={4}
        maxLength={MOST_TEXT}
        placeholder="Type here"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        // Ctrl+Enter is done. Enter alone begins a new line.
        onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && (e.preventDefault(), onClose())}
      />
      <select aria-label="Text size" disabled={fixed} value={chosen} onChange={(e) => setChosen(Number(e.target.value))}>
        {SIZES.map((it) => (
          <option key={it} value={it}>
            {it}
          </option>
        ))}
      </select>
      {fixed ? <p>Locked</p> : <button className="pick">OK</button>}
    </form>
  );
}
