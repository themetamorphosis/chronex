import { useEffect, useRef, useState } from "react";
import { download } from "../chart/saveImage";
import { FONT } from "../chart/look";
import * as format from "../format";
import { or } from "./Hero";
import * as model from "./model";
import type { ReportData, Trade } from "./model";
import { lay, NAME, PEN, type Stroke } from "./pen";

/** What may be on the picture. */
interface Choice {
  money: boolean;
  name: boolean;
  light: boolean;
}
export const [WIDTH, HEIGHT] = [1200, 675];

/** Draws the whole backtest on one picture, twice as sharp as its size. */
export function paint(canvas: HTMLCanvasElement, data: ReportData, all: Trade[], { money, name, light }: Choice) {
  const c = canvas.getContext("2d")!;
  const s = model.count(all);
  const [paper, ink, faint, line] = light ? ["#f4f4f4", "#0f0f0f", "#636363", "#d9d9d9"] : ["#222222", "#f4f4f4", "#a6a6a6", "#3d3d3d"];
  c.setTransform(2, 0, 0, 2, 0, 0);
  c.fillStyle = paper;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  const pen = (strokes: Stroke[], x: number, y: number, scale: number) => {
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    c.strokeStyle = ink;
    c.lineWidth = PEN;
    c.lineCap = c.lineJoin = "round";
    for (const { x, path, opacity } of strokes) {
      c.save();
      c.translate(x, 0);
      c.globalAlpha = opacity;
      c.stroke(new Path2D(path));
      c.restore();
    }
    c.restore();
  };
  const write = (text: string, x: number, y: number, size: number, color: string, room = 1080) => {
    c.font = `${size}px ${FONT}`;
    c.fillStyle = color;
    let shown = text;
    while (shown.length > 1 && c.measureText(shown).width > room) shown = `${shown.slice(0, -2)}…`;
    c.fillText(shown, x, y);
  };
  write(name ? `${data.name}, ${data.symbol}` : data.symbol, 60, 78, 22, ink, 880);
  pen(NAME.map(([path, opacity]) => ({ x: 0, path, opacity })), 1008, 82, 0.77);
  const { strokes, width } = lay(money ? format.money(s.net, true) : format.percent(s.net / data.balance, true));
  pen(strokes, 64, 208, Math.min(2.7, 900 / width));

  // The account as candles: one for each trade, from the balance before it to the one after.
  const [left, right, top, bottom] = [60, 1140, 250, 520];
  const low = Math.min(data.balance, ...all.map((t) => t.low));
  const high = Math.max(data.balance, ...all.map((t) => t.high));
  const slot = (right - left) / all.length;
  const body = Math.min(15, slot * 0.62);
  const y = (value: number) => top + ((high - value) / (high - low || 1)) * (bottom - top);
  const stroke = (...lines: [number, number, number, number][]) => {
    c.beginPath();
    for (const [x1, y1, x2, y2] of lines) {
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
    }
    c.stroke();
  };
  c.lineWidth = 1;
  c.strokeStyle = line;
  stroke([left, y(data.balance), right, y(data.balance)]);
  all.forEach((t, i) => {
    const x = left + slot * (i + 0.5);
    const [a, b] = [y(Math.max(t.before, t.after)), y(Math.min(t.before, t.after))];
    const lost = model.lost(t);
    c.strokeStyle = lost ? "#e6474e" : light ? "#5f5f5f" : "#f4f4f4";
    c.fillStyle = lost ? "#e6474e" : paper;
    c.globalAlpha = 0.6;
    stroke([x, y(t.high), x, a], [x, b, x, y(t.low)]);
    c.globalAlpha = 1;
    c.fillRect(x - body / 2, a, body, Math.max(1, b - a));
    c.strokeRect(x - body / 2, a, body, Math.max(1, b - a));
  });
  const facts: [string, string][] = [
    ["Trades", s.trades.toLocaleString("en-US")],
    ["Win rate", or(s.rate, format.percent)],
    ["Profit factor", or(s.factor, (x) => format.price(x, 2))],
    ["Average R", format.r(s.r)],
    ["Max drawdown", or(data.results.drawdown_part, format.percent)],
  ];
  facts.forEach(([title, value], i) => {
    write(title, 60 + i * 220, 578, 17, faint);
    write(value, 60 + i * 220, 614, 30, ink);
  });
  write(`${model.period(all, data.zone)}. Backtest, not live trading.`, 60, 650, 14, faint);
}

interface Props {
  data: ReportData;
  all: Trade[];
  /** Nothing while it is being saved already. */
  onSavePage: () => void;
  saving: boolean;
  problem?: string;
  onClose: () => void;
}

/** A picture to send, with a look at it first. */
export function Share({ data, all, onSavePage, saving, problem, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [choice, setChoice] = useState<Choice>({ money: false, name: true, light: false });
  const [copied, setCopied] = useState<string>();
  useEffect(() => dialog.current!.showModal(), []);
  useEffect(() => paint(canvas.current!, data, all, choice), [data, all, choice]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(undefined), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  const picture = () => new Promise<Blob>((done, failed) => canvas.current!.toBlob((file) => (file ? done(file) : failed(new Error("No picture"))), "image/png"));
  const copy = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": picture() })]);
      setCopied("Copied");
    } catch {
      setCopied("Couldn't copy, use Download");
    }
  };
  const option = (name: keyof Choice, text: string) => (
    <label>
      <input type="checkbox" checked={choice[name]} onChange={(e) => setChoice({ ...choice, [name]: e.target.checked })} />
      {text}
    </label>
  );
  return (
    <dialog ref={dialog} className="share-card" aria-label="Share this backtest" onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="sheet">
        <div className="stage">
          <canvas ref={canvas} width={WIDTH * 2} height={HEIGHT * 2} />
        </div>
        <div className="share-options">
          <h2>Share this backtest</h2>
          {option("money", "Show money amounts")}
          {option("name", "Show the session name")}
          {option("light", "Light background")}
          <button className="go" onClick={() => void copy()}>
            {copied ?? "Copy picture"}
          </button>
          <button className="go second" onClick={() => void picture().then((file) => download(file, `${model.fileName(data.name)}.png`))}>
            Download picture
          </button>
          <hr />
          <p>Or send the whole report as one file. It opens in any browser, without chronex, and shows every trade with its money and notes.</p>
          <button className="go second" disabled={saving} onClick={onSavePage}>
            {saving ? "Saving…" : "Save web page"}
          </button>
          {problem && <p className="report-problem">{problem}</p>}
          <span className="space" />
          <button className="go second" onClick={() => dialog.current!.close()}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}
