import { THEMES, type Look, type ThemeName } from "../chart/look";

type Part<T> = { [K in keyof Look]: Look[K] extends T ? K : never }[keyof Look];

interface Row {
  title: string;
  /** Switches the row on and off. */
  show?: Part<boolean>;
  colors?: [part: Part<string>, title: string][];
}

const ROWS: [title: string, rows: Row[]][] = [
  [
    "Candles",
    [
      { title: "Body", colors: [["bodyUp", "Rising body"], ["bodyDown", "Falling body"]] },
      { title: "Borders", colors: [["borderUp", "Rising border"], ["borderDown", "Falling border"]] },
      { title: "Wick", colors: [["wickUp", "Rising wick"], ["wickDown", "Falling wick"]] },
      { title: "Line, area and high-low", colors: [["line", "Line"]] },
    ],
  ],
  [
    "Chart",
    [
      { title: "Background", colors: [["background", "Background"]] },
      { title: "Crosshair", colors: [["crosshair", "Crosshair"]] },
      { title: "Grid", show: "showGrid", colors: [["grid", "Grid"]] },
      { title: "Volume", show: "showVolume", colors: [["volumeUp", "Rising volume"], ["volumeDown", "Falling volume"]] },
      { title: "Last price label", show: "showLast" },
      { title: "Countdown to the end of the candle", show: "showCountdown" },
    ],
  ],
];

interface Props {
  theme: ThemeName;
  look: Look;
  changed: boolean;
  onTheme: (theme: ThemeName) => void;
  onChange: (part: Partial<Look>) => void;
  onReset: () => void;
  onClose: () => void;
}

/** Everything changes at once, so the chart shows what a color does. Each theme keeps its own changes. */
export function Settings({ theme, look, changed, onTheme, onChange, onReset, onClose }: Props) {
  return (
    <div className="settings" role="dialog" aria-label="Settings">
      <header>
        <h2>Settings</h2>
        <button className="tool" title="Close" onClick={onClose}>
          <svg width="18" height="18" viewBox="0 0 18 18" stroke="currentColor" strokeWidth="1.2">
            <path d="M3 3l12 12M15 3L3 15" />
          </svg>
        </button>
      </header>
      <h3>Theme</h3>
      <div className="themes">
        {(Object.keys(THEMES) as ThemeName[]).map((name) => (
          <button key={name} aria-pressed={name === theme} className={name === theme ? "pick active" : "pick"} onClick={() => onTheme(name)}>
            {THEMES[name].title}
          </button>
        ))}
      </div>
      {ROWS.map(([title, rows]) => (
        <section key={title}>
          <h3>{title}</h3>
          {rows.map(({ title, show, colors }) => (
            <div key={title} className="row">
              {show ? (
                <label>
                  <input type="checkbox" checked={look[show]} onChange={(e) => onChange({ [show]: e.target.checked })} />
                  {title}
                </label>
              ) : (
                title
              )}
              <span>
                {colors?.map(([part, name]) => (
                  <input
                    key={part}
                    type="color"
                    title={name}
                    aria-label={name}
                    value={look[part]}
                    onChange={(e) => onChange({ [part]: e.target.value })}
                  />
                ))}
              </span>
            </div>
          ))}
        </section>
      ))}
      {changed && (
        <button className="pick reset" onClick={onReset}>
          Back to the colors of {THEMES[theme].title}
        </button>
      )}
    </div>
  );
}
