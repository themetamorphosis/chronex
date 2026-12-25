/** The strokes of the name in Logo.tsx, for a picture. */
export const NAME: [path: string, opacity: number][] = [
  ["M17.07-17.07A10 10 0 1 0 17.07-2.93M26-32V0M26-11A9 9 0 0 1 44-11V0M52-20V0M52-11A9 9 0 0 1 61-20H62M90-10A10 10 0 1 0 70-10A10 10 0 1 0 90-10", 1],
  ["M98-20V0M98-11A9 9 0 0 1 116-11V0", 0.66],
  ["M124-10H144A10 10 0 1 0 140.5-2.4", 0.4],
  ["M152-20L170 0M170-20L152 0", 0.2],
];
export const PEN = 4.2;

/** Numerals drawn with the same round pen as the name: how wide each is, and its strokes. They stand on 0 and are 32 high. */
const GLYPHS: Record<string, [width: number, path: string]> = {
  "0": [20, "M10-32A10 10 0 0 1 20-22V-10A10 10 0 0 1 0-10V-22A10 10 0 0 1 10-32"],
  "1": [9, "M0-25L8-32V0"],
  "2": [19, "M.6-23.5A9.3 9.3 0 1 1 16.5-16.5L.6 0H19"],
  "3": [19, "M1-32H17.5L9-20A10 10 0 1 1 .6-4.6"],
  "4": [20, "M14 0V-32L0-9H20"],
  "5": [19, "M17-32H4L2.3-17.3A10 10 0 1 1 .6-4.6"],
  "6": [20, "M14-32C8-26 0-19 0-10A10 10 0 1 0 20-10A10 10 0 1 0 0-10"],
  "7": [18, "M0-32H18L6.5 0"],
  "8": [18, "M9-17.5A7.25 7.25 0 1 0 9-32A7.25 7.25 0 1 0 9-17.5A8.75 8.75 0 1 0 9 0A8.75 8.75 0 1 0 9-17.5"],
  "9": [20, "M6 0C12-6 20-13 20-22A10 10 0 1 0 0-22A10 10 0 1 0 20-22"],
  "+": [17, "M0-14H17M8.5-22.5V-5.5"],
  "\u2212": [17, "M0-14H17"],
  "$": [17, "M16.5-24C15.8-27.3 12.8-29 8.7-29C4.2-29 1-26.8 1-22.9C1-14.8 17-18 17-9.4C17-5.3 13.5-3 8.8-3C4.2-3 1-4.9 .2-8.5M8.7-34V2"],
  ".": [1, "M.5-.5h.01"],
  ",": [3, "M2-1L0 5"],
  "%": [24, "M6-32A5.5 5.5 0 1 0 6-21A5.5 5.5 0 1 0 6-32M18-11A5.5 5.5 0 1 0 18 0A5.5 5.5 0 1 0 18-11M20-32L4 0"],
  "R": [18, "M0 0V-32H9A8.5 8.5 0 0 1 9-15H0M9-15L18 0"],
  "\u2014": [20, "M0-14H20"],
};
const SPACE = 9;

export interface Stroke {
  x: number;
  path: string;
  opacity: number;
}
/** Where each sign goes. What comes after the point fades, as the end of the name does, but not in a percentage. */
export function lay(text: string) {
  let x = 0;
  let faded = false;
  const strokes: Stroke[] = [];
  for (const sign of text) {
    const [width, path] = GLYPHS[sign];
    faded ||= sign === "." && !text.endsWith("%");
    strokes.push({ x, path, opacity: faded ? 0.4 : 1 });
    x += width + SPACE;
  }
  return { strokes, width: x - SPACE };
}

export function Numerals({ text }: { text: string }) {
  const { strokes, width } = lay(text);
  return (
    <svg viewBox={`-3 -37 ${width + 6} 46`} role="img" aria-label={text} fill="none" stroke="currentColor" strokeWidth={PEN} strokeLinecap="round" strokeLinejoin="round">
      {strokes.map(({ x, path, opacity }, i) => (
        <path key={i} transform={`translate(${x})`} opacity={opacity} d={path} />
      ))}
    </svg>
  );
}
