import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { ClosedTrade } from "../api";
import { download } from "../chart/saveImage";
import * as format from "../format";
import { NameLogo } from "../Logo";
import { offsetName } from "../zones";
import { Bricks, Drawdown, Groups, Hours, Months } from "./charts";
import { calm, Hero } from "./Hero";
import * as model from "./model";
import type { Around, Kind, Pick, ReportData } from "./model";
import { Share } from "./Share";
import { LEFT, TradeViewer } from "./TradeViewer";
import "./report.css";

interface Props {
  data: ReportData;
  /** The candles around a trade. */
  load: (trade: ClosedTrade) => Promise<Around>;
  csv: () => Promise<{ name: string; file: Blob }>;
  /** The whole report as one file. */
  page: () => Promise<Blob>;
  /** Back to the chart. A saved report has none. */
  onClose?: () => void;
}

/** Part of the page that draws itself once, when it is first seen. */
function Panel({ size, still, pick, children, name }: { size: string; still: boolean; pick?: Pick; name?: string; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const [state, setState] = useState<"waiting" | "entering" | "">(still ? "" : "waiting");
  useEffect(() => {
    if (state !== "waiting") return;
    const eye = new IntersectionObserver(
      ([{ intersectionRatio, intersectionRect }]) => {
        // A quarter of it, or enough to fill a good part of a small screen.
        if (intersectionRatio >= 0.25 || intersectionRect.height > innerHeight * 0.4) setState("entering");
      },
      { threshold: [0.02, 0.05, 0.1, 0.15, 0.2, 0.25] },
    );
    eye.observe(box.current!);
    return () => eye.disconnect();
  }, [state]);
  // Another choice ends what is still moving.
  useEffect(() => setState((old) => (old === "entering" ? "" : old)), [pick]);
  useEffect(() => {
    if (state !== "entering") return;
    const timer = setTimeout(() => setState(""), 2300);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <section ref={box} className={`report-panel ${size} ${still ? "" : state}`} aria-label={name}>
      {children}
    </section>
  );
}

const Hint = ({ children }: { children: string }) => <span className="hint"> {children}</span>;

/** The final report of a backtest: SPEC.md 5.5. */
export function Report({ data, load, csv, page, onClose }: Props) {
  const { results, zone, theme } = data;
  const all = useMemo(() => model.placed(data), [data]);
  const [pick, setPick] = useState<Pick>();
  const trades = useMemo(() => all.filter((t) => model.fits(t, pick)), [all, pick]);
  const first = useMemo(() => all.reduce((a, t) => ((t.r ?? -Infinity) > (a.r ?? -Infinity) || (t.r === a.r && t.profit > a.profit) ? t : a)).id, [all]);
  const [shown, setShown] = useState<number>();
  const trade = all.find((t) => t.id === (shown ?? first)) ?? all[0];
  const [saving, setSaving] = useState<"menu" | "page">();
  const [sharing, setSharing] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** Another number whenever the charts have another width to fill. */
  const [round, setRound] = useState(0);
  const [printing, setPrinting] = useState(false);
  /** After printing every part is simply there. */
  const [still, setStill] = useState(calm);

  const box = useRef<HTMLDivElement>(null);
  // So that the arrows and Page Down move it right away.
  useEffect(() => box.current!.focus({ preventScroll: true }), []);
  useEffect(() => {
    let was = box.current!.clientWidth;
    const watch = new ResizeObserver(() => {
      const width = box.current?.clientWidth;
      if (!width || width === was) return;
      was = width;
      setRound((n) => n + 1);
    });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    // The paper has its own width, and all of it must be drawn before the browser takes its picture.
    const before = () => flushSync(() => (setStill(true), setPrinting(true), setRound((n) => n + 1)));
    const after = () => (setPrinting(false), setRound((n) => n + 1));
    addEventListener("beforeprint", before);
    addEventListener("afterprint", after);
    return () => {
      removeEventListener("beforeprint", before);
      removeEventListener("afterprint", after);
    };
  }, []);

  const viewer = useRef<HTMLDivElement>(null);
  const show = useCallback((id: number) => setShown(id), []);

  /* The small window at the mouse. It writes to the page itself, because drawing every chart again for each move is slow. */
  const tip = useRef<HTMLDivElement>(null);
  const tell = useCallback((e?: { clientX: number; clientY: number }, title = "", text = "") => {
    const it = tip.current!;
    it.hidden = !e;
    if (!e) return;
    it.replaceChildren(Object.assign(document.createElement("b"), { textContent: title }), text);
    const { width, height } = it.getBoundingClientRect();
    it.style.left = `${Math.max(8, Math.min(e.clientX + 14, innerWidth - width - 8))}px`;
    it.style.top = `${e.clientY + height + 24 > innerHeight ? e.clientY - height - 12 : e.clientY + 16}px`;
  }, []);
  const point = (e: React.PointerEvent) => {
    const it = (e.target as Element).closest<HTMLElement | SVGElement>("[data-tip], [data-trade]");
    if (it?.dataset.tip) return tell(e, it.dataset.tip, it.dataset.text);
    const t = it && all.find((t) => t.id === Number(it.dataset.trade));
    if (t) {
      const reached = t.r === null ? `Best ${format.money(t.best.profit, true)}, worst ${format.money(t.worst.profit, true)}` : `Best ${format.r(t.best.r)}, worst ${format.r(t.worst.r)}`;
      const about = [`Trade ${t.id}`, t.side === "buy" ? "long" : "short", ...(t.session ? [t.session] : [])].join(", ");
      return tell(e, [format.money(t.profit, true), ...(t.r === null ? [] : [format.r(t.r)])].join(", "), `${about}\n${model.fullText(t.opened, zone)}\n${reached}`);
    }
    if (!(e.target as Element).closest(".under")) tell();
  };
  const act = (target: Element) => {
    tell();
    if (!target.closest(".save")) setSaving((old) => (old === "menu" ? undefined : old));
    const it = target.closest<HTMLElement | SVGElement>("[data-kind], [data-trade]");
    if (it?.dataset.kind) {
      const next = { kind: it.dataset.kind as Kind, value: it.dataset.value! };
      setPick(pick?.kind === next.kind && pick.value === next.value ? undefined : next);
    } else if (it?.dataset.trade) {
      setShown(Number(it.dataset.trade));
      viewer.current!.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "center" });
    }
  };

  // The app under it must not hear a key: Shift with an arrow would step the replay. One pressed in here ends at `onKeyDown`,
  // the others end right away.
  const keys = useRef<(e: KeyboardEvent) => void>(undefined);
  useLayoutEffect(() => {
    keys.current = (e) => {
      if (sharing) return;
      const target = e.target as Element;
      if (e.key === "Escape") {
        if (saving === "menu") setSaving(undefined);
        else if (pick) setPick(undefined);
      } else if ((e.key === "Enter" || e.key === " ") && target.closest("[role=button]") && target.tagName !== "BUTTON") {
        e.preventDefault();
        act(target);
      }
    };
  });
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!box.current?.contains(e.target as Node)) e.stopPropagation();
      keys.current!(e);
    };
    addEventListener("keydown", press, true);
    return () => removeEventListener("keydown", press, true);
  }, []);

  const attempt = async (what: () => Promise<{ name: string; file: Blob }>) => {
    try {
      const { name, file } = await what();
      download(file, name);
      setProblem(undefined);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setSaving(undefined);
    }
  };
  const savePage = () => {
    setSaving("page");
    void attempt(async () => ({ name: `${model.fileName(data.name)}_report.html`, file: await page() }));
  };

  const s = model.count(trades);
  const far = model.extremes(trades, "weekday");
  const months = [...model.grouped(trades, "month").values()].map(model.net);
  const unknown = trades.filter((t) => t.r === null).length;
  const weekday = (value: string) => model.nameOf({ kind: "weekday", value });
  const quiet = still || printing;
  return (
    <div
      ref={box}
      className={printing ? "report on-paper" : "report"}
      role="document"
      tabIndex={-1}
      aria-label="Backtest report"
      onPointerMove={point}
      onPointerLeave={() => tell()}
      onScroll={() => tell()}
      onClick={(e) => act(e.target as Element)}
      onKeyDown={(e) => e.nativeEvent.stopImmediatePropagation()}
    >
      <header className="report-bar">
        {onClose && (
          <button title="Back to the chart" onClick={onClose}>
            <svg className="mini-icon" viewBox="0 0 20 20">
              <path d={LEFT} />
            </svg>
            <span className="word">Chart</span>
          </button>
        )}
        {pick && (
          <button className="chip" title="Show all trades again" onClick={() => setPick(undefined)}>
            {model.nameOf(pick)}
            <svg className="mini-icon cross" viewBox="0 0 12 12">
              <path d="m2 2 8 8M10 2l-8 8" />
            </svg>
          </button>
        )}
        {problem && !sharing && <span className="report-problem">{problem}</span>}
        <span className="space" />
        <div className="save">
          <button aria-haspopup="menu" aria-expanded={saving === "menu"} disabled={saving === "page"} onClick={() => setSaving(saving === "menu" ? undefined : "menu")}>
            <svg className="mini-icon" viewBox="0 0 20 20">
              <path d="M10 3v10M6 9.5l4 4 4-4M3.5 13.5v3h13v-3" />
            </svg>
            {saving === "page" ? "Saving…" : "Save"}
          </button>
          {saving === "menu" && (
            <div className="save-menu" role="menu">
              <button role="menuitem" onClick={() => (setSaving(undefined), setTimeout(() => print()))}>
                PDF<small>To print or send</small>
              </button>
              <button role="menuitem" onClick={savePage}>
                Web page<small>One file, opens in any browser, still works</small>
              </button>
              <button role="menuitem" onClick={() => void attempt(csv)}>
                Trades<small>CSV for a spreadsheet</small>
              </button>
            </div>
          )}
        </div>
        <button className="share" onClick={() => setSharing(true)}>
          Share
        </button>
      </header>
      <main>
        <Hero data={data} all={all} trades={trades} pick={pick} still={calm() || printing} />
        <div className="report-grid">
          <Panel size="w7" still={quiet} pick={pick} name="Results in R">
            <h2>{s.winR !== null && s.lossR !== null ? `${model.counted(s.wins, "winner")} averaged ${format.r(s.winR)}, ${model.counted(s.losses, "loser")} ${format.r(s.lossR)}` : "Results in R"}</h2>
            <p className="sub">
              Every brick is one trade, stacked by its result in R.
              {unknown > 0 && s.r !== null && ` ${model.counted(unknown, "trade")} without a stop loss ${unknown === 1 ? "isn't" : "aren't"} in it.`}
            </p>
            <Bricks trades={all} pick={pick} round={round} />
          </Panel>
          <Panel size="w5" still={quiet} pick={pick} name="Drawdown">
            <h2>{(results.drawdown_part ?? 0) < 0.0005 ? "Never far below its best" : `At worst ${format.percent(results.drawdown_part!)} below its best`}</h2>
            <p className="sub">How far the account was below its best, open trades included.</p>
            <Drawdown equity={results.equity} zone={zone} round={round} tell={tell} />
          </Panel>
          <Panel size="w7" still={quiet} pick={pick} name="Weekday and hour">
            <h2>
              {far ? (
                <>
                  {weekday(far[0].value)} brought <span className="whole">{model.dollars(far[0].net)}</span>, {weekday(far[1].value)}{" "}
                  <span className="whole">{model.dollars(far[1].net)}</span>
                </>
              ) : (
                "Weekday and hour"
              )}
            </h2>
            <p className="sub">
              Profit by weekday and hour of the entry, {offsetName(zone, all.at(-1)!.opened)}.<Hint>Click a day, an hour or a square.</Hint>
            </p>
            <Hours trades={all} pick={pick} round={round} />
            <div className="scale">
              <span>Lost most</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <i key={n} className={`step-${n}`} />
              ))}
              <span>Won most</span>
            </div>
          </Panel>
          <Panel size="w5" still={quiet} pick={pick} name="Months">
            <h2>{months.length > 1 ? `${months.filter((net) => model.won({ profit: net })).length} of ${model.counted(months.length, "month")} made money` : "Day by day"}</h2>
            <p className="sub">
              {model.byDay(all) ? "Profit on the day a trade closed." : "Profit of the trades that closed in each month."}
              <Hint>Click a month.</Hint>
            </p>
            <Months trades={all} pick={pick} theme={theme} />
          </Panel>
          <Panel size="w4" still={quiet} pick={pick} name="Long and short">
            <h2>Long and short</h2>
            <p className="sub">
              Which way you traded.<Hint>Click a row to see only those trades.</Hint>
            </p>
            <Groups trades={all} pick={pick} kind="side" />
          </Panel>
          <Panel size="w4" still={quiet} pick={pick} name="Session">
            <h2>Session</h2>
            <p className="sub">The one the trade was opened in.</p>
            <Groups trades={all} pick={pick} kind="session" />
          </Panel>
          <Panel size="w4" still={quiet} pick={pick} name="Tag">
            <h2>Tag</h2>
            <p className="sub">A trade with two tags counts in both.</p>
            <Groups trades={all} pick={pick} kind="tag" />
          </Panel>
          <Panel size="w12 every-trade" still={quiet} pick={pick} name="Trades">
            <div ref={viewer}>
              <TradeViewer data={data} trades={trades} trade={trade} round={round} load={load} onShow={show} />
            </div>
          </Panel>
        </div>
        <footer className="report-foot">
          <p>
            How far the account was below its best counts open trades too, at the end of every minute. Everything else counts closed trades only. Commission
            and slippage are included, swap is not counted.
          </p>
          <NameLogo className="foot-logo" />
        </footer>
      </main>
      <div ref={tip} className="report-tip" hidden />
      {sharing && <Share data={data} all={all} onSavePage={savePage} saving={saving === "page"} problem={problem} onClose={() => setSharing(false)} />}
    </div>
  );
}
