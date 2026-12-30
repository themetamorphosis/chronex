import { ColorType, CrosshairMode, LineStyle, type ChartOptions, type DeepPartial } from "lightweight-charts";

export const FONT = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';

/** Everything on the chart that Settings can change. */
export interface Look {
  background: string;
  bodyUp: string;
  bodyDown: string;
  borderUp: string;
  borderDown: string;
  wickUp: string;
  wickDown: string;
  /** Chart types that are drawn in one color. */
  line: string;
  showGrid: boolean;
  grid: string;
  showVolume: boolean;
  volumeUp: string;
  volumeDown: string;
  crosshair: string;
  showLast: boolean;
  showCountdown: boolean;
}

export type ThemeName = "setup" | "light" | "dark";

interface Theme {
  title: string;
  axisText: string;
  crosshairLabel: string;
  look: Look;
}

const LIGHT: Look = {
  background: "#ffffff",
  bodyUp: "#089981",
  bodyDown: "#f23645",
  borderUp: "#089981",
  borderDown: "#f23645",
  wickUp: "#089981",
  wickDown: "#f23645",
  line: "#2962ff",
  showGrid: true,
  grid: "#d3d3d3",
  showVolume: true,
  volumeUp: "#92d2cc",
  volumeDown: "#f7a9a7",
  crosshair: "#9c9c9c",
  showLast: true,
  showCountdown: true,
};

/** SPEC.md 1.1 and 1.2. The bars' colors are in style.css. */
export const THEMES: Record<ThemeName, Theme> = {
  setup: {
    title: "My setup",
    axisText: "#0f0f0f",
    crosshairLabel: "#000000",
    look: {
      ...LIGHT,
      background: "#f4f4f4",
      bodyUp: "#f4f4f4",
      bodyDown: "#414141",
      borderUp: "#787878",
      borderDown: "#414141",
      wickUp: "#5f5f5f",
      wickDown: "#555555",
      line: "#464646",
      showGrid: false,
      showVolume: false,
    },
  },
  light: { title: "Light", axisText: "#000000", crosshairLabel: "#000000", look: LIGHT },
  dark: {
    title: "Dark",
    axisText: "#b8b8b8",
    crosshairLabel: "#303030",
    look: { ...LIGHT, background: "#000000", grid: "#303030", volumeUp: "#13534d", volumeDown: "#782a28" },
  },
};

export const isTheme = (name: unknown): name is ThemeName => typeof name === "string" && Object.hasOwn(THEMES, name);

/** The theme with the user's own changes. */
export function lookOf(theme: ThemeName, changes: Partial<Look> = {}): Look {
  const look = { ...THEMES[theme].look, ...changes };
  // Rising candles look hollow in My setup, so they follow the background until they get a color of their own.
  if (theme === "setup" && !changes.bodyUp) look.bodyUp = look.background;
  return look;
}

/** Where the chart starts the first time: the newest candle, with room for the symbol name beside the last price. */
export const START = { time: null, offset: 20, spacing: 3.83 };

/** What never changes. The colors come from `colors`. */
export const CHART: DeepPartial<ChartOptions> = {
  autoSize: true,
  // Motion.ts does what the wheel does.
  handleScroll: { mouseWheel: false },
  handleScale: { mouseWheel: false },
  localization: { locale: "en-US", dateFormat: "dd MMM 'yy" },
  // The library's logo is off (CLAUDE.md). Its notice is in THIRD-PARTY.md and Settings names it.
  layout: { fontFamily: FONT, fontSize: 12, attributionLogo: false },
  crosshair: { mode: CrosshairMode.Normal },
  rightPriceScale: { borderVisible: false, minimumWidth: 61 },
  timeScale: {
    borderVisible: false,
    timeVisible: true,
    minimumHeight: 28,
    allowBoldLabels: false,
    barSpacing: START.spacing,
    rightOffset: START.offset,
    shiftVisibleRangeOnNewBar: false,
    rightBarStaysOnScroll: true,
  },
};

export function colors(theme: ThemeName, look: Look): DeepPartial<ChartOptions> {
  const { axisText, crosshairLabel } = THEMES[theme];
  // At 1px the library blurs its own dots into a pale solid line. Short dashes come out as dots of the right color.
  const grid = { visible: look.showGrid, color: look.grid, style: LineStyle.Dashed };
  const line = { color: look.crosshair, width: 1, style: LineStyle.LargeDashed, labelBackgroundColor: crosshairLabel } as const;
  return {
    layout: {
      background: { type: ColorType.Solid, color: look.background },
      textColor: axisText,
      // Between the panes of indicators.
      panes: { separatorColor: theme === "dark" ? "#222222" : "#ebebeb", separatorHoverColor: "#9c9c9c80" },
    },
    grid: { vertLines: grid, horzLines: grid },
    crosshair: { vertLine: line, horzLine: line },
  };
}
