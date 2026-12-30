import { THEMES, type Look, type ThemeName } from "../chart/look";
import { isStart, SESSIONS, type Starts } from "../sessions";
import { isCalm } from "../chart/Motion";
import { Icon } from "../Icon";
import * as icons from "../icons";
import { Uninstall } from "./Uninstall";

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
  smooth: boolean;
  onSmooth: (smooth: boolean) => void;
  keepLeft: boolean;
  onKeepLeft: (keepLeft: boolean) => void;
  starts: Starts;
  onStarts: (starts: Starts) => void;
  onTheme: (theme: ThemeName) => void;
  onChange: (part: Partial<Look>) => void;
  onReset: () => void;
  onClose: () => void;
  /** The app was uninstalled, except for these. */
  onGone: (left: string[]) => void;
}

/** Everything changes at once, so the chart shows what a color does. Each theme keeps its own changes. */
export function Settings({ theme, look, changed, smooth, onSmooth, keepLeft, onKeepLeft, starts, onStarts, onTheme, onChange, onReset, onClose, onGone }: Props) {
  return (
    <div className="settings" role="dialog" aria-label="Settings">
      <header>
        <h2>Settings</h2>
        <button className="tool" title="Close" onClick={onClose}>
          <Icon path={icons.CLOSE} />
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
      <section>
        <h3>Moving the chart</h3>
        <div className="row">
          <label title={isCalm() ? "Your computer is set to less movement" : undefined}>
            <input type="checkbox" checked={smooth && !isCalm()} disabled={isCalm()} onChange={(e) => onSmooth(e.target.checked)} />
            Smooth zoom and scroll
          </label>
        </div>
        <div className="row">
          <label title="Otherwise the zoom and the distance from the newest candle stay the same">
            <input type="checkbox" checked={keepLeft} onChange={(e) => onKeepLeft(e.target.checked)} />
            Keep the left edge when changing interval
          </label>
        </div>
      </section>
      <section>
        <h3>Session starts, on each city's clock</h3>
        {SESSIONS.map(({ id, name, city }) => (
          <div key={id} className="row">
            {name === city ? name : `${name} (${city})`}
            <input
              type="time"
              aria-label={`${name} starts`}
              value={starts[id]}
              // A half-typed time is empty, and isn't saved.
              onChange={(e) => isStart(e.target.value) && onStarts({ ...starts, [id]: e.target.value })}
            />
          </div>
        ))}
      </section>
      <Uninstall onGone={onGone} />
      <p className="credit">Charts: Lightweight Charts™, Apache License 2.0</p>
    </div>
  );
}
