import type { Tool } from "../model";
import { horizontalRay } from "./horizontalRay";
import { trendLine } from "./trendLine";

/** In groups, as the left bar shows them. */
export const GROUPS: { title: string; tools: Tool[] }[] = [{ title: "Trend lines", tools: [trendLine, horizontalRay] }];

export const TOOLS = GROUPS.flatMap((group) => group.tools);
export const toolOf = (name: string) => TOOLS.find((tool) => tool.name === name);
