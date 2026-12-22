import { useRef, useState } from "react";
import { byLength, GROUPS, HELP, isDated, label, parse } from "../intervals";
import { useDismiss } from "./useDismiss";

interface Props {
  current: string;
  favorites: string[];
  onPick: (tf: string) => void;
  onFavorites: (favorites: string[]) => void;
}

/** The favorites in the top bar, and the arrow that opens the menu with all intervals. */
export function Intervals({ current, favorites, onPick, onFavorites }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));

  // The interval in use is always visible, also when it isn't a favorite.
  const shown = favorites.includes(current) ? favorites : [...favorites, current].sort(byLength);
  return (
    <div className="intervals">
      {shown.map((tf) => (
        <button key={tf} title={label(tf)} aria-pressed={tf === current} onClick={() => onPick(tf)}>
          {tf === "D" || tf === "W" ? tf : label(tf)}
        </button>
      ))}
      <div ref={box} className="interval-more">
        <button title="All intervals" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2">
            <path d="M4 6.5l4 4 4-4" />
          </svg>
        </button>
        {open && (
          <IntervalMenu
            current={current}
            favorites={favorites}
            onFavorites={onFavorites}
            onPick={(tf) => {
              setOpen(false);
              onPick(tf);
            }}
          />
        )}
      </div>
    </div>
  );
}

function IntervalMenu({ current, favorites, onPick, onFavorites }: Props) {
  const [text, setText] = useState("");
  const typed = parse(text);
  const searching = text.trim() !== "";
  const matches = (tf: string) => tf === typed || label(tf).toLowerCase().includes(text.trim().toLowerCase());

  // Intervals outside the standard list: the one in use, the favorites and the one being typed.
  const standard = GROUPS.flatMap(([, list]) => list);
  const own = [...new Set([current, ...favorites, ...(typed ? [typed] : [])])].filter((tf) => !standard.includes(tf));
  const groups = GROUPS.map(([title, list]) => {
    const added = own.filter((tf) => title === (isDated(tf) ? "Days" : label(tf).endsWith("h") ? "Hours" : "Minutes"));
    return [title, [...list, ...added].filter((tf) => !searching || matches(tf)).sort(byLength)] as const;
  }).filter(([, list]) => list.length > 0);

  const toggle = (tf: string) =>
    onFavorites(favorites.includes(tf) ? favorites.filter((f) => f !== tf) : [...favorites, tf].sort(byLength));

  return (
    <div className="interval-menu" role="dialog" aria-label="Chart interval">
      <h2>Chart interval</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (typed) onPick(typed);
        }}
      >
        <input autoFocus value={text} placeholder="Search or add: 5m, 2h, 1D" onChange={(e) => setText(e.target.value)} />
      </form>
      {groups.map(([title, list]) => (
        <section key={title}>
          <h3>{title}</h3>
          <div className="choices">
            {list.map((tf) => (
              <div key={tf} className="choice">
                <button className={tf === current ? "pick active" : "pick"} onClick={() => onPick(tf)}>
                  {label(tf)}
                </button>
                <button
                  className="star"
                  aria-pressed={favorites.includes(tf)}
                  title={favorites.includes(tf) ? "Remove from favorites" : "Add to favorites"}
                  onClick={() => toggle(tf)}
                >
                  <svg width="10" height="10" viewBox="0 0 12 12" stroke="currentColor" strokeLinejoin="round">
                    <path d="M6 1l1.5 3.2 3.5.4-2.6 2.4.7 3.5L6 8.8l-3.1 1.7.7-3.5L1 4.6l3.5-.4z" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
        </section>
      ))}
      {groups.length === 0 && <p>{HELP}</p>}
    </div>
  );
}
