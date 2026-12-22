import type { Results } from "../api";
import * as format from "../format";
import { Curve } from "./Curve";

const NONE = "\u2014";
/** A dash for what can't be worked out. */
const or = (value: number | null, write: (value: number) => string) => (value === null ? NONE : write(value));
const money = (value: number) => format.money(value, true);
const ratio = (value: number) => format.price(value, 2);
const color = (value: number | null) => (!value ? "" : value < 0 ? "down" : "up");

/** Statistics, the equity curve, and the same trades split in groups. */
export function Summary({ results, zone }: { results: Results; zone: string }) {
  const { statistics: s, equity, splits } = results;
  const numbers: [name: string, value: string, color?: string][] = [
    ["Net profit", money(s.net), color(s.net)],
    ["Return", format.percent(results.return, true), color(results.return)],
    ["Trades", String(s.trades)],
    ["Win rate", or(s.win_rate, format.percent)],
    ["Profit factor", or(s.profit_factor, ratio)],
    ["Average R", format.r(s.average_r)],
    ["Expectancy per trade", or(s.expectancy, money)],
    ["Average time in trade", or(s.average_time, format.duration)],
    ["Largest win", or(s.largest_win, money)],
    ["Largest loss", or(s.largest_loss, money)],
    ["Longest winning run", String(s.winning_run)],
    ["Longest losing run", String(s.losing_run)],
    ["Maximum drawdown", or(results.drawdown, format.money)],
    ["Maximum drawdown, %", or(results.drawdown_part, format.percent)],
  ];
  return (
    <div className="summary">
      <dl>
        {numbers.map(([name, value, color]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd className={color}>{value}</dd>
          </div>
        ))}
      </dl>
      <Curve points={equity} zone={zone} />
      {s.trades > 0 && (
        <div className="splits">
          {splits.map(({ name, groups }) => (
            <table key={name} aria-label={`By ${name.toLowerCase()}`}>
              <thead>
                <tr>
                  {[name, "Trades", "Net profit", "Win rate", "Factor", "Avg R"].map((title) => (
                    <th key={title}>{title}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups.map(({ name, statistics: g }) => (
                  <tr key={name}>
                    <td title={name}>{name}</td>
                    <td>{g.trades}</td>
                    <td className={color(g.net)}>{money(g.net)}</td>
                    <td>{or(g.win_rate, format.percent)}</td>
                    <td>{or(g.profit_factor, ratio)}</td>
                    <td>{format.r(g.average_r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </div>
      )}
      <p>
        The equity curve and the drawdown count open trades too, at the end of every minute. Everything else counts closed trades only. Commission and
        slippage are included, swap is not counted. Weekday, hour and session are those of the entry.
      </p>
    </div>
  );
}
