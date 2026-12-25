import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import * as format from "../format";
import { count, story, type Pick, type ReportData, type Trade } from "./model";
import { Numerals } from "./pen";

const NONE = "\u2014";
export const or = (value: number | null, write: (value: number) => string) => (value === null ? NONE : write(value));
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

type Values = Record<string, number | null>;
/** Runs every number from what it was to what it is, the first time from 0, so you see which way it went. */
function useGlide<T extends Values>(to: T, still: boolean): T {
  const [shown, setShown] = useState<T>(() => (still ? to : (Object.fromEntries(Object.keys(to).map((name) => [name, to[name] === null ? null : 0])) as T)));
  const latest = useRef({ shown, begun: false });
  const wanted = JSON.stringify(to);
  useLayoutEffect(() => void (latest.current.shown = shown));
  useEffect(() => {
    const { shown: from, begun } = latest.current;
    latest.current.begun = true;
    if (still || document.hidden) return setShown(to);
    const [began, takes] = [performance.now(), begun ? 550 : 1300];
    let frame = 0;
    const step = (now: number) => {
      const part = Math.min(1, Math.max(0, (now - began) / takes));
      const eased = 1 - (1 - part) ** 4;
      const between = (name: string) => (to[name] === null ? null : (from[name] ?? 0) + (to[name] - (from[name] ?? 0)) * eased);
      setShown(part < 1 ? (Object.fromEntries(Object.keys(to).map((name) => [name, between(name)])) as T) : to);
      if (part < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [wanted, still]);
  return still ? to : shown;
}

/** Two parts of one whole beside each other. */
function Shares({ good, bad, filled }: { good: number; bad: number; filled: boolean }) {
  const all = good + bad;
  const width = (part: number) => ({ width: filled && all > 0 ? `calc(${(part / all) * 100}% - 1.5px)` : 0 });
  return (
    <div className="meter">
      {(good > 0 || !filled) && <i style={width(good)} />}
      {(bad > 0 || !filled) && <i className="lost" style={width(bad)} />}
    </div>
  );
}

const Fact = ({ name, value, meter, left, right }: { name: string; value: string; meter: ReactNode; left?: string; right?: string }) => (
  <div className="fact">
    <dt>{name}</dt>
    <dd className="big">{value}</dd>
    <dd>
      {meter}
      <small>
        <span>{left}</span>
        <span>{right}</span>
      </small>
    </dd>
  </div>
);

/** More bricks than this don't fit beside each other. */
const RUN = 24;

/** The top: what came out of it, and six facts about how. */
export function Hero({ data, all, trades, pick, still }: { data: ReportData; all: Trade[]; trades: Trade[]; pick?: Pick; still: boolean }) {
  const s = count(trades);
  const { drawdown_part } = data.results;
  const v = useGlide(
    { net: s.net, part: s.net / data.balance, rate: s.rate, factor: s.factor, drawdown: pick ? null : drawdown_part, r: s.r, best: s.best, worst: s.worst, gained: s.gained, given: s.given },
    still,
  );
  // The bars start empty and grow.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setReady(true)));
    return () => cancelAnimationFrame(frame);
  }, []);
  const filled = ready || still;
  const whole = (value: number) => `$${format.price(value, 0)}`;
  const runs = s.winningRun + s.losingRun;
  return (
    <section className="hero" aria-label="Result">
      <div>
        <h1>
          {data.name}, {data.symbol}
        </h1>
        <div className="net">
          <Numerals text={format.money(v.net, true)} />
        </div>
        <p className="return">{format.percent(v.part, true)}</p>
        <p className="story">{story(data, all, s, pick)}</p>
      </div>
      <dl className="facts">
        <Fact name="Win rate" value={or(v.rate, format.percent)} meter={<Shares good={s.wins} bad={s.losses} filled={filled} />} left={`${s.wins} won`} right={`${s.losses} lost`} />
        <Fact
          name="Profit factor"
          value={or(v.factor, (x) => format.price(x, 2))}
          meter={<Shares good={s.gained} bad={s.given} filled={filled} />}
          left={`${whole(v.gained)} won`}
          right={`${whole(v.given)} lost`}
        />
        <Fact
          name="Max drawdown"
          value={or(v.drawdown, format.percent)}
          meter={
            <div className="meter rest">
              {!pick && <i className="lost" style={{ width: filled ? `${Math.min(1, drawdown_part ?? 0) * 100}%` : 0 }} />}
            </div>
          }
          left={pick ? "Needs all trades" : "of the best balance"}
        />
        <Fact
          name="Average trade"
          value={format.r(v.r)}
          meter={<Shares good={Math.max(0, s.winR ?? 0)} bad={Math.max(0, -(s.lossR ?? 0))} filled={filled} />}
          left={s.r === null ? "No stop loss" : or(s.winR, (x) => `${format.r(x)} won`)}
          right={s.r === null ? "" : or(s.lossR, (x) => `${format.r(x)} lost`)}
        />
        <Fact
          name="Best trade"
          value={or(v.best, (x) => format.money(x, true))}
          meter={<Shares good={s.best ?? 0} bad={-(s.worst ?? 0)} filled={filled} />}
          left={s.best === null ? "" : "best"}
          right={or(v.worst, (x) => `${format.money(x, true)} worst`)}
        />
        <Fact
          name="Longest runs"
          value={`${s.winningRun} won, ${s.losingRun} lost`}
          meter={
            <div className="meter run">
              {runs <= RUN ? (
                Array.from({ length: runs }, (_, i) => (
                  <i key={i} className={i < s.winningRun ? "" : "lost"} style={{ "--i": i, marginLeft: i === s.winningRun && i ? 14 : undefined } as React.CSSProperties} />
                ))
              ) : (
                <Shares good={s.winningRun} bad={s.losingRun} filled={filled} />
              )}
            </div>
          }
          left="in a row"
        />
      </dl>
    </section>
  );
}
