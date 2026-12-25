import { STANDARD, type Drawing, type Style, type Tool } from "../model";
import { arrow } from "./arrow";
import { brush } from "./brush";
import { parallelChannel } from "./channel";
import { ellipse } from "./ellipse";
import { highlighter } from "./highlighter";
import { path } from "./path";
import { triangle } from "./triangle";
import { crossLine } from "./crossLine";
import { extendedLine } from "./extendedLine";
import { horizontalLine } from "./horizontalLine";
import { fibExtension, fibRetracement } from "./fibonacci";
import { horizontalRay } from "./horizontalRay";
import { infoLine } from "./infoLine";
import { longPosition, shortPosition } from "./position";
import { dateRange, priceRange } from "./ranges";
import { measure, zoomIn } from "./passing";
import { ray } from "./ray";
import { rectangle } from "./rectangle";
import { noteTool, textTool } from "./text";
import { trendLine } from "./trendLine";
import { verticalLine } from "./verticalLine";

/** In groups, as the left bar shows them. */
export const GROUPS: { title: string; tools: Tool[]; /** The headings in its menu, by the tool below them. */ parts: Record<string, string> }[] = [
  { title: "Trend lines", tools: [trendLine, ray, infoLine, extendedLine, arrow, horizontalLine, horizontalRay, verticalLine, crossLine, parallelChannel], parts: { [trendLine.name]: "Lines", [parallelChannel.name]: "Channels" } },
  { title: "Fibonacci", tools: [fibRetracement, fibExtension], parts: { [fibRetracement.name]: "Fibonacci" } },
  { title: "Positions", tools: [longPosition, shortPosition, priceRange, dateRange], parts: { [longPosition.name]: "Positions", [priceRange.name]: "Measuring" } },
  { title: "Brush and shapes", tools: [brush, highlighter, rectangle, ellipse, triangle, path], parts: { [brush.name]: "Brushes", [rectangle.name]: "Shapes" } },
  { title: "Text and notes", tools: [textTool, noteTool], parts: { [textTool.name]: "Text and notes" } },
];

export const TOOLS = GROUPS.flatMap((group) => group.tools);
/** Buttons of their own, in no group. */
const PASSING = [measure, zoomIn];
const byName = new Map([...TOOLS, ...PASSING].map((tool) => [tool.name, tool]));
export const toolOf = (name: string) => byName.get(name);
export const groupOf = (name: string) => GROUPS.find((group) => group.tools.some((tool) => tool.name === name));
export const standardOf = (name: string): Style => ({ ...STANDARD, ...toolOf(name)?.style });
/** Complete, whatever was saved. */
export const styleOf = ({ tool, style }: Drawing): Style => ({ ...standardOf(tool), ...style });
