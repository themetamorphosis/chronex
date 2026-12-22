import { useCallback, useEffect, useState } from "react";
import { createSession, deleteSession, getSessions, renameSession, type Session, type SymbolInfo } from "../api";
import * as format from "../format";
import { fromWall, shifted } from "../zones";

interface Props {
  symbols: SymbolInfo[];
  current: SymbolInfo;
  /** The one that is open, and its time. */
  open?: number;
  now?: number;
  zone: string;
  /** Rejects if it can't be opened. */
  onOpen: (session: Session) => Promise<void>;
  /** Before the open one is deleted. */
  onCloseReplay: () => void;
  onClose: () => void;
}

const DAY = 86400;
const dateOf = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);

/** Every saved replay: open, rename or delete one, or start a new one with its own balance and costs. */
export function SessionList({ symbols, current, open, now, zone, onOpen, onCloseReplay, onClose }: Props) {
  const [sessions, setSessions] = useState<Session[]>();
  const [problem, setProblem] = useState<string>();
  /** The one that is being renamed, or waits for a yes before it is deleted. */
  const [busy, setBusy] = useState<{ id: number; name?: string }>();
  const [form, setForm] = useState({ name: "", symbol: current.symbol, date: now ? dateOf(shifted(now, zone)) : "", time: "00:00", balance: "10000", commission: "0", slippage: "0" });

  const attempt = useCallback(async (job: () => Promise<void>) => {
    try {
      await job();
      setProblem(undefined);
    } catch (e) {
      setProblem((e as Error).message);
    }
  }, []);
  const load = useCallback(() => attempt(async () => setSessions(await getSessions())), [attempt]);
  useEffect(() => void load(), [load]);

  const time = (time: number) => format.crosshairTime(shifted(time, zone));
  const show = (session: Session) =>
    attempt(async () => {
      if (session.id !== open) await onOpen(session);
      onClose();
    });
  const create = () =>
    attempt(async () => {
      const start = fromWall(Date.parse(`${form.date}T${form.time || "00:00"}Z`) / 1000, zone);
      const { balance, commission, slippage } = form;
      const name = form.name.trim() || `${format.ticker(form.symbol)} ${time(start)}`;
      await onOpen(await createSession(name, form.symbol, start, { balance: Number(balance), commission: Number(commission), slippage: Number(slippage) }));
      onClose();
    });
  const input = (label: string, part: keyof typeof form, more: object) => (
    <label>
      {label}
      <input aria-label={label} value={form[part]} onChange={(e) => setForm({ ...form, [part]: e.target.value })} {...more} />
    </label>
  );
  const { first, last } = symbols.find((s) => s.symbol === form.symbol) ?? current;
  const amount = { type: "number", min: 0, step: "any", required: true };

  return (
    <div className="session-list" role="dialog" aria-label="Sessions">
      <header>
        <h2>Sessions</h2>
        <button className="tool" title="Close" onClick={onClose}>
          <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2">
            <path d="M8.5 8.5l11 11M19.5 8.5l-11 11" />
          </svg>
        </button>
      </header>
      <form
        className="new"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        {input("Name", "name", { placeholder: "Symbol and start" })}
        <label>
          Symbol
          <select aria-label="Symbol" value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })}>
            {symbols.map((s) => (
              <option key={s.symbol} value={s.symbol}>
                {format.ticker(s.symbol)}
              </option>
            ))}
          </select>
        </label>
        {input("Start date", "date", { type: "date", required: true, min: dateOf(shifted(first + DAY, zone)), max: dateOf(shifted(last, zone)) })}
        {input("Start time", "time", { type: "time" })}
        {input("Balance, $", "balance", amount)}
        {input("Commission, $ per lot", "commission", amount)}
        {input("Slippage, pips", "slippage", { ...amount, step: 0.1 })}
        <button className="pick">New session</button>
      </form>
      {problem && <p className="refused">{problem}</p>}
      {sessions?.length === 0 && <p>No saved sessions yet</p>}
      {sessions && sessions.length > 0 && (
        <div className="list">
          <table>
            <thead>
              <tr>
                {["Name", "Symbol", "Started at", "Replay time", "Start balance", ""].map((name) => (
                  <th key={name}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => {
                const mine = busy?.id === s.id;
                return (
                  <tr key={s.id} data-session={s.id} className={s.id === open ? "active" : ""}>
                    <td title={s.name}>
                      {mine && busy.name !== undefined ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void attempt(async () => {
                              await renameSession(s.id, busy.name!);
                              setBusy(undefined);
                              await load();
                            });
                          }}
                        >
                          <input
                            aria-label="New name"
                            required
                            autoFocus
                            value={busy.name}
                            onChange={(e) => setBusy({ id: s.id, name: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key !== "Escape") return;
                              // Only this, not the whole window.
                              e.stopPropagation();
                              setBusy(undefined);
                            }}
                          />
                          <button className="pick">Save</button>
                        </form>
                      ) : (
                        s.name
                      )}
                    </td>
                    <td>{format.ticker(s.symbol)}</td>
                    <td>{time(s.start)}</td>
                    <td>{time(s.id === open && now !== undefined ? now : s.now)}</td>
                    <td>{format.money(s.balance)}</td>
                    <td>
                      {mine && busy.name === undefined ? (
                        <>
                          Delete it with all its trades?
                          <button
                            className="pick"
                            onClick={() =>
                              void attempt(async () => {
                                if (s.id === open) onCloseReplay();
                                await deleteSession(s.id);
                                setBusy(undefined);
                                await load();
                              })
                            }
                          >
                            Yes, delete
                          </button>
                          <button className="pick" onClick={() => setBusy(undefined)}>
                            Keep
                          </button>
                        </>
                      ) : (
                        <>
                          <button className="pick" onClick={() => void show(s)}>
                            Open
                          </button>
                          <button className="pick" onClick={() => setBusy({ id: s.id, name: s.name })}>
                            Rename
                          </button>
                          <button className="pick" onClick={() => setBusy({ id: s.id })}>
                            Delete
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
