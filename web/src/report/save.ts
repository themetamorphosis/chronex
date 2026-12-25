import type { ClosedTrade } from "../api";
import type { Around, ReportData } from "./model";

/** What a saved report has inside it, so that it needs nothing else. */
export interface Saved {
  data: ReportData;
  /** By the number of the trade. */
  around: Record<number, Around>;
  csv: { name: string; text: string };
}
export const PLACE = "report-data";

/** The candles of every trade, a few at a time. */
export async function everyCandle(trades: ClosedTrade[], load: (trade: ClosedTrade) => Promise<Around>) {
  const around: Record<number, Around> = {};
  const waiting = [...trades];
  const work = async () => {
    for (let t = waiting.shift(); t; t = waiting.shift()) around[t.id] = await load(t);
  };
  await Promise.all(Array.from({ length: 6 }, work));
  return around;
}

const part = async (name: string) => {
  const reply = await fetch(name).catch(() => undefined);
  if (!reply?.ok) throw new Error("The web page couldn't be saved: chronex doesn't answer. Is it running?");
  return reply.text();
};
/** Text that is safe inside a script element: nothing in it can end the element. */
const inScript = (text: string) => text.replace(/<(?=\/script|script|!--)/gi, "\\x3c");

/** The report as one file: what `npm run build` makes of saved.tsx, with its style and its numbers. */
export async function pageOf(saved: Saved) {
  const [code, style, icon] = await Promise.all(["/report/page.js", "/report/page.css", "/icon.svg"].map(part));
  const title = `${saved.data.name}, ${saved.data.symbol}`.replace(/[&<>]/g, (sign) => `&#${sign.charCodeAt(0)};`);
  return `<!doctype html>
<html lang="en" data-theme="${saved.data.theme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icon)}">
<title>${title}</title>
<style>${style.replace(/<(?=\/style)/gi, "\\3c ")}</style>
</head>
<body>
<div id="root"></div>
<script id="${PLACE}" type="application/json">${JSON.stringify(saved).replaceAll("<", "\\u003c")}</script>
<script type="module">${inScript(code)}</script>
</body>
</html>
`;
}
