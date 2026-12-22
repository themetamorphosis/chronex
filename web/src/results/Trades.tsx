import { useState } from "react";
import { saveNote, type ClosedTrade } from "../api";
import * as format from "../format";
import { shifted } from "../zones";

interface Props {
  session: number;
  /** In the order in which they ended. */
  trades: ClosedTrade[];
  decimals: number;
  zone: string;
  onShow: (trade: ClosedTrade) => void;
  onSaved: () => void;
  onProblem: (problem?: string) => void;
}

const WHY: Partial<Record<ClosedTrade["why"], string>> = { stop_loss: "Stop loss", target: "Target" };

/** Text that is saved when you leave it or press Enter. Escape puts back what it was. */
function Field({ name, saved, onSave }: { name: string; saved: string; onSave: (text: string) => void }) {
  const [text, setText] = useState(saved);
  return (
    <input
      aria-label={name}
      value={text}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== saved && onSave(text)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setText(saved);
      }}
    />
  );
}

/** Every closed trade, newest first. A click shows it on the chart. */
export function Trades({ session, trades, decimals, zone, onShow, onSaved, onProblem }: Props) {
  const [chosen, setChosen] = useState<number>();
  if (!trades.length) return <p>No closed trades yet</p>;
  const time = (time: number) => format.crosshairTime(shifted(time, zone));
  const save = (trade: ClosedTrade, note: string, tags: string[]) =>
    saveNote(session, trade.id, note, tags).then(() => (onProblem(undefined), onSaved()), (e: Error) => onProblem(e.message));
  return (
    <table className="trades">
      <thead>
        <tr>
          {["#", "Type", "Lots", "Opened", "Entry", "Closed", "Exit", "Closed by", "Profit", "Pips", "R", "Time", "Tags", "Note"].map((name) => (
            <th key={name}>{name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {trades.toReversed().map((t) => {
          const tags = t.tags.join(", ");
          const show = () => {
            setChosen(t.id);
            onShow(t);
          };
          return (
            <tr key={t.id} data-trade={t.id} className={chosen === t.id ? "active" : ""} onClick={show}>
              <td>
                {/* For the keyboard. Its click reaches the row. */}
                <button title={`Show trade ${t.id} on the chart`}>{t.id}</button>
              </td>
              <td className={t.side}>{format.sideName(t.side)}</td>
              <td title={t.open_lots ? `${format.lots(t.open_lots)} lots are still open` : undefined}>
                {format.lots(t.lots)}
                {t.open_lots > 0 && ` of ${format.lots(t.lots + t.open_lots)}`}
              </td>
              <td>{time(t.opened)}</td>
              <td>{format.price(t.entry, decimals)}</td>
              <td>{time(t.closed)}</td>
              <td>{format.price(t.exit, decimals)}</td>
              <td title={t.unclear ? "One-minute prices can't tell what came first, so the worst was assumed" : undefined}>
                {WHY[t.why] ?? "You"}
                {t.unclear && ", unclear"}
              </td>
              <td className={t.profit < 0 ? "down" : "up"}>{format.money(t.profit, true)}</td>
              <td>{format.signed(t.pips, 1)}</td>
              <td>{format.r(t.r)}</td>
              <td>{format.duration(t.closed - t.opened)}</td>
              {/* A new key when it was saved, so it shows what the server made of it. */}
              <td>
                <Field key={tags} name={`Tags of trade ${t.id}`} saved={tags} onSave={(text) => void save(t, t.note, text.split(","))} />
              </td>
              <td className="note">
                <Field key={t.note} name={`Note of trade ${t.id}`} saved={t.note} onSave={(text) => void save(t, text, t.tags)} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
