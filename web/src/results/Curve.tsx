import { useLayoutEffect, useRef, useState } from "react";
import * as format from "../format";
import { shifted } from "../zones";

const HEIGHT = 170;
const [TOP, BOTTOM, RIGHT] = [10, 22, 84];

/** What the account was worth after every fill, at the turns of each day and now, evenly spaced, because trades are often days apart. */
export function Curve({ points, zone }: { points: [time: number, equity: number][]; zone: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number>();
  useLayoutEffect(() => {
    const watcher = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    watcher.observe(box.current!);
    return () => watcher.disconnect();
  }, []);

  const values = points.map(([, value]) => value);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const right = Math.max(width - RIGHT, 1);
  const x = (i: number) => (i / Math.max(points.length - 1, 1)) * right;
  const y = (value: number) => (high === low ? (TOP + HEIGHT - BOTTOM) / 2 : TOP + ((high - value) / (high - low)) * (HEIGHT - TOP - BOTTOM));
  const date = (i: number) => format.crosshairDate(shifted(points[i][0], zone));
  // Undoing trades can take away the one under the mouse.
  const pointed = at !== undefined && at < points.length ? at : undefined;
  const start = values[0];
  /** The start is left out where it would cover another number. */
  const marks = [...new Set([high, low])];
  if (marks.every((mark) => Math.abs(y(mark) - y(start)) > 14)) marks.push(start);

  return (
    <div ref={box} className="curve">
      <h3>Equity curve, with open trades</h3>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`Equity from ${format.money(start)} to ${format.money(values.at(-1)!)}`}
        onMouseMove={(e) => {
          const along = (e.clientX - e.currentTarget.getBoundingClientRect().left) / right;
          setAt(Math.min(Math.max(Math.round(along * (points.length - 1)), 0), points.length - 1));
        }}
        onMouseLeave={() => setAt(undefined)}
      >
        <line className="start" x1={0} x2={right} y1={y(start)} y2={y(start)} />
        <polyline points={points.map(([, value], i) => `${x(i)},${y(value)}`).join(" ")} />
        {marks.map((mark) => (
          <text key={mark} x={right + 8} y={y(mark) + 4}>
            {format.money(mark)}
          </text>
        ))}
        <text x={0} y={HEIGHT - 4}>
          {date(0)}
        </text>
        <text x={right} y={HEIGHT - 4} textAnchor="end">
          {date(points.length - 1)}
        </text>
        {pointed !== undefined && (
          <>
            <line className="pointed" x1={x(pointed)} x2={x(pointed)} y1={0} y2={HEIGHT - BOTTOM} />
            <circle cx={x(pointed)} cy={y(values[pointed])} r={4} />
          </>
        )}
      </svg>
      {pointed !== undefined && (
        <div className="tip" style={x(pointed) > right / 2 ? { right: width - x(pointed) + 8 } : { left: x(pointed) + 8 }}>
          <b>{format.money(values[pointed])}</b>
          <span>{format.crosshairTime(shifted(points[pointed][0], zone))}</span>
        </div>
      )}
    </div>
  );
}
