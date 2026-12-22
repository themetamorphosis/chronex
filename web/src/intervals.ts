/** Intervals are named as the server names them: 7m, 4h, D, W, 1M. */
export const FAVORITES = ["1m", "3m", "5m", "15m", "1h", "4h", "D", "W"];

export const GROUPS: [title: string, intervals: string[]][] = [
  ["Minutes", ["1m", "2m", "3m", "5m", "10m", "15m", "30m", "45m"]],
  ["Hours", ["1h", "2h", "3h", "4h"]],
  ["Days", ["D", "W", "1M", "3M", "6M", "12M"]],
];

export const HELP = "Use 1 to 1440 minutes, 1h to 24h, 1D, 1W, 1M, 3M, 6M or 12M";

/** Reads what was typed: `7`, `2h`, `1D`. Small m is minutes, capital M is months. */
export function parse(text: string): string | undefined {
  const [, digits, unit] = text.trim().match(/^(\d{0,5})([a-zA-Z]?)$/) ?? [];
  if (!digits && !unit) return undefined;
  const count = digits ? Number(digits) : 1;
  switch (unit) {
    case "":
    case "m":
      return minutes(count);
    case "h":
    case "H":
      return minutes(count * 60);
    case "d":
    case "D":
      return count === 1 ? "D" : undefined;
    case "w":
    case "W":
      return count === 1 ? "W" : undefined;
    case "M":
      return [1, 3, 6, 12].includes(count) ? `${count}M` : undefined;
  }
}

/** One name for each length, so 60 and 1h are the same interval. The server knows hours only up to 4. */
function minutes(count: number) {
  if (count < 1 || count > 1440) return undefined;
  if (count === 1440) return "D";
  return count % 60 === 0 && count <= 240 ? `${count / 60}h` : `${count}m`;
}

const UNIT_MINUTES: Record<string, number> = { m: 1, h: 60, D: 1440, W: 10080, M: 43200 };
/** In minutes. */
export const length = (tf: string) => (parseInt(tf) || 1) * UNIT_MINUTES[tf.at(-1)!];
export const byLength = (a: string, b: string) => length(a) - length(b);

/** Daily and longer candles are named after a date and have no time of day. */
export const isDated = (tf: string) => length(tf) >= 1440;

/** 7m, 5h, 1D */
export function label(tf: string) {
  if (tf === "D" || tf === "W") return `1${tf}`;
  return tf.endsWith("m") && length(tf) % 60 === 0 ? `${length(tf) / 60}h` : tf;
}

/** 7 minutes, 1 day */
export function inWords(tf: string) {
  const short = label(tf);
  const count = parseInt(short);
  const unit = { m: "minute", h: "hour", D: "day", W: "week", M: "month" }[short.at(-1)!];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}
