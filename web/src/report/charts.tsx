import { memo, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { ThemeName } from "../chart/look";
import * as format from "../format";
import * as model from "./model";
import type { Kind, Pick, Trade } from "./model";
import { or } from "./Hero";

/** `round` is another number whenever the page got another width. */
export function useWidth(box: RefObject<HTMLElement | null>, round: number) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => setWidth(Math.max(box.current!.clientWidth, 260)), [round]);
  return width;
}
export const mark = (kind: Kind, value: string | number, name?: string) => ({ "data-kind": kind, "data-value": String(value), tabIndex: 0, role: "button", ...(name && { "aria-label": name }) });
/** What the small window says about something, first in large letters. */
const tip = (title: string, text: string) => ({ "data-tip": title, "data-text": text });
/** When it starts, in the order of drawing. */
const turn = (i: number) => ({ "--i": i.toFixed(1) }) as CSSProperties;
const two = (n: number) => String(n).padStart(2, "0");

interface Chart {
  trades: Trade[];
  pick?: Pick;
  round: number;
}

/** One brick for each trade, stacked by its result in R. */
export const Bricks = memo(function Bricks({ trades, pick, round }: Chart) {
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box, round);
  const H = 300;
  const columns = model.columns(trades);
  const slot = W / Math.max(columns.length, 1);
  const most = Math.max(1, ...columns.map((c) => c.trades.length));
  const { size, gap, beside } = model.brickSize(most, slot, H - 48);
  const each = size + gap;
  return (
    <div ref={box} className="bricks drawn">
      {!columns.length && <p>No trade had a stop loss, so there is no R.</p>}
      {W > 0 && columns.length > 0 && (
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Trades by result in R">
          {columns.map(({ half, name, trades }, c) => {
            const left = slot * c + (slot - beside * each + gap) / 2;
            const sorted = trades.toSorted((a, b) => Number(model.fits(b, pick)) - Number(model.fits(a, pick)));
            const chosen = trades.filter((t) => model.fits(t, pick)).length;
            return (
              <g key={half}>
                {sorted.map((t, i) => (
                  <rect
                    key={t.id}
                    data-trade={t.id}
                    className={`mark ${model.won(t) ? "won" : model.lost(t) ? "lost" : "even"}${model.fits(t, pick) ? "" : " faded"}`}
                    style={turn((i / most) * 70)}
                    x={left + (i % beside) * each}
                    y={H - 28 - size - Math.floor(i / beside) * each}
                    width={size}
                    height={size}
                    rx={size > 6 ? 2 : 0}
                    strokeWidth={size > 6 ? 1 : 0}
                  />
                ))}
                {chosen > 0 && (
                  <text className="ink" x={left} y={H - 33 - Math.ceil(trades.length / beside) * each}>
                    {chosen}
                  </text>
                )}
                {(slot >= 46 || half % 2 === 0) && (
                  <text x={left} y={H - 6}>
                    {name}
                  </text>
                )}
              </g>
            );
          })}
          <path className="rule" d={`M0 ${H - 24}H${W}`} />
        </svg>
      )}
    </div>
  );
});

/** How far the account was below its best. */
export const Drawdown = memo(function Drawdown({ equity, zone, round, tell }: { equity: [number, number][]; zone: string; round: number; tell: (e?: React.PointerEvent, title?: string, text?: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box, round);
  const [H, R, B] = [300, 48, 24];
  const [at, setAt] = useState<number>();
  const points = model.dips(equity);
  const [from, until] = [points[0][0], points.at(-1)![0]];
  const low = Math.min(-0.01, ...points.map(([, part]) => part));
  const x = (time: number) => ((time - from) / (until - from || 1)) * (W - R);
  const y = (part: number) => 12 + (part / low) * (H - B - 24);
  const line = points.map(([time, part]) => `${x(time).toFixed(1)} ${y(part).toFixed(1)}`).join("L");
  const point = at === undefined ? undefined : points[at];
  const move = (e: React.PointerEvent) => {
    const b = box.current!.getBoundingClientRect();
    const px = ((e.clientX - b.left) / b.width) * W;
    let nearest = 0;
    points.forEach(([time], i) => {
      if (Math.abs(x(time) - px) < Math.abs(x(points[nearest][0]) - px)) nearest = i;
    });
    setAt(nearest);
    const [time, part] = points[nearest];
    tell(e, part < -0.0005 ? `${format.percent(-part)} below the best` : "At its best", model.fullText(time, zone));
  };
  const steps = model.ticks(0, -low * 100, 4);
  const decimals = steps.some((v) => Math.abs(v * 10 - Math.round(v * 10)) > 1e-6) ? 2 : steps.some((v) => v % 1) ? 1 : 0;
  return (
    <div ref={box} className="under drawn" onPointerMove={move} onPointerLeave={() => (setAt(undefined), tell())}>
      {W > 0 && (
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="How far the account was below its best">
          {steps.map((v) => (
            <g key={v}>
              <path className="rule" d={`M0 ${y(-v / 100)}H${W - R}`} opacity={v ? 0.6 : 1} />
              <text x={W - R + 10} y={y(-v / 100) + 4}>
                {v ? "\u2212" : ""}
                {format.price(v, v ? decimals : 0)}%
              </text>
            </g>
          ))}
          <path className="sea" d={`M${line}L${x(until)} ${y(0)}L0 ${y(0)}Z`} />
          <path className="shore" d={`M${line}`} />
          {model
            .dates(from, until, zone, Math.max(2, Math.floor((W - R) / 64)))
            .filter(({ time }) => x(time) >= 0 && x(time) < W - R - 24)
            .map(({ time, text }) => (
              <text key={time} x={x(time)} y={H - 4}>
                {text}
              </text>
            ))}
          {point && (
            <>
              <path className="pointer" d={`M${x(point[0])} 0V${H - B}`} />
              <circle className="lost ring" cx={x(point[0])} cy={y(point[1])} r="5" />
            </>
          )}
          <rect width={W} height={H} fill="transparent" />
        </svg>
      )}
    </div>
  );
});

/** Stronger for more money, in the color of winning or losing. */
const shade = (value: number, most: number) => `color-mix(in srgb, var(${value < 0 ? "--lose" : "--heat"}) ${Math.round(14 + 86 * Math.min(1, Math.abs(value) / most))}%, var(--panel))`;
/** From where on white is easier to read on it than the usual ink. */
const inkOn = (value: number, most: number, theme: ThemeName) => (Math.abs(value) / most > { setup: value > 0 ? 0.38 : 0.8, light: 0.8, dark: 0.3 }[theme] ? "#ffffff" : "var(--ink)");

/** Profit by weekday and hour of the entry. */
export const Hours = memo(function Hours({ trades: all, pick, round }: Chart) {
  const box = useRef<HTMLDivElement>(null);
  const W = useWidth(box, round);
  const L = 46;
  const T = 24;
  const days = [1, 2, 3, 4, 5, ...[6, 0].filter((d) => all.some((t) => t.weekday === d))];
  const hours = model.hoursOf(all);
  const n = hours.length;
  const w = (W - L) / n;
  const h = W < 700 ? 40 : 56;
  const cells = model.grouped(model.across(all, pick, "weekday", "hour", "cell"), "cell");
  const most = model.biggest([...model.grouped(all, "cell").values()].map(model.net));
  const H = T + h * days.length;
  return (
    <div ref={box} className="hours drawn">
      {W > 0 && (
        <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Profit by weekday and hour">
          {hours.map(
            (hour, i) =>
              (w > 26 || i % 3 === 0) && (
                <g key={hour} className="mark" {...mark("hour", hour, `${two(hour)}:00`)}>
                  <rect x={L + w * i} width={w} height={T} fill="transparent" />
                  <text x={L + w * (i + 0.5)} y="13" textAnchor="middle">
                    {two(hour)}
                  </text>
                </g>
              ),
          )}
          {days.map((day, j) => (
            <g key={day}>
              <g className="mark" {...mark("weekday", day, model.DAYS[day])}>
                <rect y={T + h * j} width={L} height={h} fill="transparent" />
                <text y={T + h * (j + 0.5) + 4}>{model.DAYS[day].slice(0, 3)}</text>
              </g>
              {hours.map((hour, i) => {
                const [X, Y] = [L + w * i + 1.5, T + h * j + 1.5];
                const list = cells.get(`${day}-${hour}`);
                if (!list) return <circle key={hour} className="dot" cx={X + w / 2 - 1.5} cy={Y + h / 2 - 1.5} r="1.5" />;
                const net = model.net(list);
                const name = `${model.DAYS[day]} ${two(hour)}:00`;
                return (
                  <rect
                    key={hour}
                    className={`mark cell${list.some((t) => model.fits(t, pick)) ? "" : " faded"}`}
                    style={turn(((j * n + i) / (n * days.length)) * 80)}
                    x={X}
                    y={Y}
                    width={Math.max(w - 3, 1)}
                    height={h - 3}
                    rx="3"
                    fill={shade(net, most)}
                    {...mark("cell", `${day}-${hour}`, `${name}, ${format.money(net, true)}`)}
                    {...tip(format.money(net, true), `${name}\n${model.counted(list.length, "trade")}, ${list.filter(model.won).length} won`)}
                  />
                );
              })}
            </g>
          ))}
        </svg>
      )}
    </div>
  );
});

const DAY_MS = 86400_000;

/** Profit on the days on which trades closed, or by whole months when there are many. */
export const Months = memo(function Months({ trades: all, pick, theme }: { trades: Trade[]; pick?: Pick; theme: ThemeName }) {
  const trades = model.across(all, pick, "month");
  const months = all.map((t) => t.month);
  const [first, last] = [Math.min(...months), Math.max(...months)];
  const by = model.grouped(trades, "month");
  const faded = (month: number) => (pick?.kind === "month" && pick.value !== String(month) ? " faded" : "");
  if (!model.byDay(all)) {
    const most = model.biggest([...model.grouped(all, "month").values()].map(model.net));
    const years = Array.from({ length: Math.floor(last / 12) - Math.floor(first / 12) + 1 }, (_, i) => Math.floor(first / 12) + i);
    return (
      <div className="years drawn">
        <span />
        {model.MONTHS.map((name) => (
          <span key={name}>{name[0]}</span>
        ))}
        {years.flatMap((year, j) => [
          <b key={year}>{year}</b>,
          ...model.MONTHS.map((name, k) => {
            const month = year * 12 + k;
            const list = by.get(String(month));
            if (!list) return <span key={month} className="none" />;
            const net = model.net(list);
            return (
              <button
                key={month}
                className={`mark cell${faded(month)}`}
                style={{ background: shade(net, most), ...turn(((j * 12 + k) / (years.length * 12)) * 80) }}
                {...mark("month", month, `${name} ${year}, ${format.money(net, true)}`)}
                {...tip(format.money(net, true), `${name} ${year}\n${model.counted(list.length, "trade")} closed`)}
              />
            );
          }),
        ])}
      </div>
    );
  }
  const days = model.grouped(trades, "day");
  const most = model.biggest([...model.grouped(all, "day").values()].map(model.net));
  // Weekends only when something closed in one: on some clocks Friday's last hours are already Saturday.
  const weekday = (day: number) => new Date(day * DAY_MS).getUTCDay();
  const columns = [1, 2, 3, 4, 5, ...[6, 0].filter((d) => all.some((t) => weekday(t.day) === d))];
  const total = last - first + 1;
  return (
    <div className="months drawn">
      {Array.from({ length: total }, (_, i) => first + i).map((month) => {
        const [year, k] = [Math.floor(month / 12), month % 12];
        const [begin, end] = [Date.UTC(year, k, 1) / DAY_MS, Date.UTC(year, k + 1, 1) / DAY_MS];
        const list = by.get(String(month));
        const net = list && model.net(list);
        const shown = Array.from({ length: end - begin }, (_, i) => begin + i).filter((day) => columns.includes(weekday(day)));
        return (
          <div key={month} className={`month${faded(month)}`}>
            <button {...mark("month", month)}>
              <b>{model.MONTHS[k]}</b>
              <span className={net !== undefined && net < 0 ? "lost-text" : ""}>{net === undefined ? "\u2014" : model.dollars(net)}</span>
            </button>
            <div className="days" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
              {shown.map((day, i) => {
                const place = i === 0 ? { gridColumnStart: columns.indexOf(weekday(day)) + 1 } : {};
                const closed = days.get(String(day));
                const date = day - begin + 1;
                if (!closed) return <span key={day} style={place}>{date}</span>;
                const net = model.net(closed);
                return (
                  <span
                    key={day}
                    className="mark cell"
                    style={{ ...place, background: shade(net, most), color: inkOn(net, most, theme), ...turn((((month - first) * 31 + date) / (total * 31)) * 80) }}
                    {...tip(format.money(net, true), `${model.DAYS[weekday(day)].slice(0, 3)} ${date} ${model.MONTHS[k].slice(0, 3)}\n${model.counted(closed.length, "trade")} closed`)}
                  >
                    {date}
                  </span>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
});

/** A row for each group, with a bar to the left or right of nothing. */
export const Groups = memo(function Groups({ trades: all, pick, kind }: { trades: Trade[]; pick?: Pick; kind: "side" | "session" | "tag" }) {
  const whole = model.grouped(all, kind);
  const now = model.grouped(model.across(all, pick, kind), kind);
  const known = { side: ["buy", "sell"], session: ["Asia", "London", "New York"], tag: [...whole].sort(([, a], [, b]) => model.net(b) - model.net(a)).map(([tag]) => tag) }[kind];
  const rows = known.map((value) => ({ value, s: model.count(now.get(value) ?? []) }));
  const nets = [0, ...rows.map(({ s }) => s.net), ...[...whole.values()].map(model.net)];
  const [low, high] = [Math.min(...nets), Math.max(...nets)];
  const part = (value: number) => (value / (high - low || 1)) * 100;
  const zero = part(-low);
  return (
    <table className="groups drawn">
      <thead>
        <tr>
          <th />
          <th className="diverging" />
          <th>Net profit</th>
          <th>Trades</th>
          <th className="extra">Won</th>
          <th className="extra">Avg R</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ value, s }) => (
          <tr key={value} {...mark(kind, value)} className={pick?.kind === kind && pick.value !== value ? "faded" : ""}>
            <td title={model.nameOf({ kind, value })}>{model.nameOf({ kind, value })}</td>
            <td className="diverging">
              <div>
                {s.net !== 0 && <i className={s.net < 0 ? "lost" : ""} style={{ left: `${zero + Math.min(0, part(s.net))}%`, width: `${Math.abs(part(s.net))}%` }} />}
                <u style={{ left: `${zero}%` }} />
              </div>
            </td>
            <td className={s.net < 0 ? "lost-text" : ""}>{model.dollars(s.net)}</td>
            <td>{s.trades}</td>
            <td className="extra">{or(s.rate, (rate) => `${format.price(rate * 100, 0)}%`)}</td>
            <td className="extra">{format.r(s.r)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
});
