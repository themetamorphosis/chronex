import { STANDARD, type Drawing, type Style, type Tool } from "../model";
import { arrow } from "./arrow";
import { brush } from "./brush";
import { crossLine } from "./crossLine";
import { extendedLine } from "./extendedLine";
import { horizontalLine } from "./horizontalLine";
import { horizontalRay } from "./horizontalRay";
import { infoLine } from "./infoLine";
import { longPosition, shortPosition } from "./position";
import { ray } from "./ray";
import { rectangle } from "./rectangle";
import { trendLine } from "./trendLine";
import { verticalLine } from "./verticalLine";

/** In groups, as the left bar shows them. */
export const GROUPS: { title: string; tools: Tool[] }[] = [
  { title: "Trend lines", tools: [trendLine, ray, infoLine, extendedLine, arrow, horizontalLine, horizontalRay, verticalLine, crossLine] },
  { title: "Positions", tools: [longPosition, shortPosition] },
  { title: "Brush and shapes", tools: [brush, rectangle] },
];

export const TOOLS = GROUPS.flatMap((group) => group.tools);
export const toolOf = (name: string) => TOOLS.find((tool) => tool.name === name);
export const groupOf = (name: string) => GROUPS.find((group) => group.tools.some((tool) => tool.name === name))!;
export const standardOf = (name: string): Style => ({ ...STANDARD, ...toolOf(name)?.style });
/** Complete, whatever was saved. */
export const styleOf = ({ tool, style }: Drawing): Style => ({ ...standardOf(tool), ...style });
