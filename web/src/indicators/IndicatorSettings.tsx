import { useEffect, useRef, useState } from "react";
import { isStart } from "../sessions";
import { CloseButton } from "./IndicatorButton";
import { DASHES, isGood, KINDS, standardOf, UNITS, type Field, type Group, type Indicator, type Settings, type Value } from "./kinds";

interface Props {
  indicator: Indicator;
  onChange: (part: Partial<Indicator>) => void;
  /** Puts everything back as it was. */
  onCancel: () => void;
  onClose: () => void;
}

const TABS = ["Inputs", "Style", "Visibility"] as const;

/** The chart shows every change at once. Cancel and Escape take them back. */
export function IndicatorSettings({ indicator, onChange, onCancel, onClose }: Props) {
  const { kind, settings, visible } = indicator;
  const { title, inputs, style, units } = KINDS[kind];
  const tabs = TABS.filter((tab) => tab !== "Inputs" || inputs.length);
  const [tab, setTab] = useState(tabs[0]);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && onClose();
    const escape = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  });

  const set = (part: Settings) => onChange({ settings: { ...settings, ...part } });
  const fields = (groups: Group[]) =>
    groups.map((group, i) => (
      <section key={i}>
        {group.title && <h3>{group.title}</h3>}
        {group.fields.map((field) => (
          <FieldRow key={field.key} group={group.title} field={field} settings={settings} onChange={set} />
        ))}
      </section>
    ));

  return (
    <div ref={box} className="indicator-settings" role="dialog" aria-label={`${title} settings`}>
      <header>
        <h2>{title}</h2>
        <CloseButton onClick={onClose} />
      </header>
      <nav role="tablist">
        {tabs.map((name) => (
          <button key={name} role="tab" aria-selected={name === tab} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </nav>
      <div className="fields">
        {tab === "Inputs" && fields(inputs)}
        {tab === "Style" && fields(style)}
        {tab === "Visibility" &&
          units.map((unit) => {
            const [name, most] = UNITS[unit];
            const range = visible[unit]!;
            const change = (part: Partial<typeof range>) => onChange({ visible: { ...visible, [unit]: { ...range, ...part } } });
            return (
              <div key={unit} className="field">
                <label>
                  <input type="checkbox" checked={range.on} onChange={(e) => change({ on: e.target.checked })} />
                  {name}
                </label>
                {most > 1 && (
                  <span>
                    <NumberInput label={`${name} from`} value={range.from} isGood={(n) => whole(n, 1, range.to)} onChange={(from) => change({ from })} />
                    —
                    <NumberInput label={`${name} to`} value={range.to} isGood={(n) => whole(n, range.from, most)} onChange={(to) => change({ to })} />
                  </span>
                )}
              </div>
            );
          })}
      </div>
      <footer>
        <button className="pick" title="Back to the standard settings" onClick={() => onChange(standardOf(kind))}>
          Defaults
        </button>
        <button className="pick" onClick={onCancel}>
          Cancel
        </button>
        <button className="pick ok" onClick={onClose}>
          Ok
        </button>
      </footer>
    </div>
  );
}

const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

interface RowProps {
  group?: string;
  field: Field;
  settings: Settings;
  onChange: (part: Settings) => void;
}

function FieldRow({ group, field, settings, onChange }: RowProps) {
  const { key, title } = field;
  const value = settings[key];
  const set = (value: Value) => onChange({ [key]: value });
  // Several groups have a field with the same title.
  const label = group ? `${group}: ${title}` : title;
  const time = (key: string, label: string) => <TimeInput label={label} value={settings[key] as string} onChange={(value) => onChange({ [key]: value })} />;
  if (field.type === "check")
    return (
      <div className="field">
        <label>
          <input type="checkbox" aria-label={label} checked={value as boolean} onChange={(e) => set(e.target.checked)} />
          {title}
        </label>
      </div>
    );
  return (
    <div className="field">
      {title}
      <span>
        {field.type === "number" && <NumberInput label={label} value={value as number} step={field.step} isGood={(n) => isGood(field, n)} onChange={set} />}
        {field.type === "color" && <ColorInput label={label} value={value as string} onChange={set} />}
        {field.type === "dash" && (
          <select aria-label={label} value={value as string} onChange={(e) => set(e.target.value)}>
            {Object.entries(DASHES).map(([dash, name]) => (
              <option key={dash} value={dash}>
                {name}
              </option>
            ))}
          </select>
        )}
        {field.type === "time" && time(key, label)}
        {field.type === "hours" && (
          <>
            {time(key, `${label} from`)}
            —
            {time(field.end, `${label} to`)}
          </>
        )}
      </span>
    </div>
  );
}

interface NumberProps {
  label: string;
  value: number;
  step?: number;
  isGood: (value: number) => boolean;
  onChange: (value: number) => void;
}

/** Only good numbers are taken. While something else is typed, the last good one counts. */
function NumberInput({ label, value, step = 1, isGood, onChange }: NumberProps) {
  const [typed, setTyped] = useState<string>();
  return (
    <input
      type="number"
      aria-label={label}
      step={step}
      value={typed ?? value}
      aria-invalid={typed !== undefined && !(typed && isGood(Number(typed)))}
      onChange={(e) => {
        const { value } = e.target;
        setTyped(value);
        if (value && isGood(Number(value))) onChange(Number(value));
      }}
      onBlur={() => setTyped(undefined)}
    />
  );
}

/** Always from 00:00 to 23:59. The browser's own time field can write AM and PM instead. */
function TimeInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [typed, setTyped] = useState<string>();
  const full = (text: string) => text.trim().padStart(5, "0");
  return (
    <input
      type="text"
      className="time"
      aria-label={label}
      maxLength={5}
      value={typed ?? value}
      aria-invalid={typed !== undefined && !isStart(full(typed))}
      onChange={(e) => {
        setTyped(e.target.value);
        if (isStart(full(e.target.value))) onChange(full(e.target.value));
      }}
      onBlur={() => setTyped(undefined)}
    />
  );
}

/** The browser's own color window has no opacity, so that is beside it. */
function ColorInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const opacity = Math.round((parseInt(value.slice(7), 16) / 255) * 100);
  const hex = (percent: number) => Math.round((percent / 100) * 255).toString(16).padStart(2, "0");
  return (
    <>
      <input type="color" aria-label={label} title={label} value={value.slice(0, 7)} onChange={(e) => onChange(e.target.value + value.slice(7))} />
      <NumberInput label={`${label} opacity`} value={opacity} isGood={(n) => whole(n, 0, 100)} onChange={(n) => onChange(value.slice(0, 7) + hex(n))} />%
    </>
  );
}
