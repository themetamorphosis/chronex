// The page of a saved report. The build makes one script of it, which save.ts puts into the file.
import { createRoot } from "react-dom/client";
import { Report } from "./Report";
import { PLACE, type Saved } from "./save";

/** Before anything is drawn, so the copy can be saved again. */
const page = `<!doctype html>\n${document.documentElement.outerHTML}\n`;
const { data, around, csv } = JSON.parse(document.getElementById(PLACE)!.textContent!) as Saved;

const text = (content: string, type: string) => new Blob([content], { type });
const load = async (trade: { id: number }) => around[trade.id];
const saveCsv = async () => ({ name: csv.name, file: text(csv.text, "text/csv") });
const savePage = async () => text(page, "text/html");

createRoot(document.getElementById("root")!).render(<Report data={data} load={load} csv={saveCsv} page={savePage} />);
