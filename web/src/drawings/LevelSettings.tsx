import { useState } from "react";
import { isLevels, MOST_LEVELS, type Level, type Style } from "./model";

import { FibControls } from "./Details";

interface Props {
  style: Style;
  levels: Level[];
  standard: Level[];
  /** Locked: only to read. */
  fixed: boolean;
  /** Without anything nothing changed. */
  onDone: (patch: Partial<Style>) => void;
}

/** Which levels of a Fibonacci there are, where and in which color. */
export function LevelSettings({ style, levels, standard, fixed, onDone }: Props) {
  const written = (list: Level[]) => list.map((level) => ({ ...level, value: String(level.value) }));
  const [rows, setRows] = useState(() => written(levels));
  const [patch, setPatch] = useState<Partial<Style>>({});
  const [refused, setRefused] = useState(false);
  const edit = (i: number, part: Partial<(typeof rows)[number]>) => setRows(rows.map((row, at) => (at === i ? { ...row, ...part } : row)));
  const submit = () => {
    const next = rows.map(({ value, color, on }) => ({ value: value.trim() ? Number(value) : NaN, color, on }));
    if (!isLevels(next)) return setRefused(true);
    onDone({ ...patch, ...(JSON.stringify(next) === JSON.stringify(levels) ? {} : { levels: next }) });
  };
  return (
    <form
      className="menu drawing-settings level-settings"
      role="dialog"
      aria-label="Levels"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <fieldset disabled={fixed}>
        <FibControls style={{ ...style, ...patch }} change={(part) => setPatch({ ...patch, ...part })}/>
        <ul>
          {rows.map((row, i) => (
            <li key={i}>
              <input type="checkbox" aria-label={`Show level ${i + 1}`} checked={row.on} onChange={(e) => edit(i, { on: e.target.checked })} />
              <input type="number" aria-label={`Level ${i + 1}`} step="any" required value={row.value} onChange={(e) => edit(i, { value: e.target.value })} />
              <input type="color" aria-label={`Color of level ${i + 1}`} value={row.color} onChange={(e) => edit(i, { color: e.target.value })} />
              <button type="button" title={`Remove level ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, at) => at !== i))}>
                ×
              </button>
            </li>
          ))}
        </ul>
        <div className="level-buttons">
          <button type="button" disabled={rows.length >= MOST_LEVELS} onClick={() => setRows([...rows, { value: "", color: "#787b86", on: true }])}>
            Add level
          </button>
          <button type="button" onClick={() => setRows(written(standard))}>
            Standard levels
          </button>
        </div>
      </fieldset>
      {refused && <p className="refused">A level is a number from -100 to 100.</p>}
      {fixed ? <p>Locked</p> : <button className="pick">Apply</button>}
    </form>
  );
}
