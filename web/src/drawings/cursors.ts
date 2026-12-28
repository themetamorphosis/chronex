/** Solid silhouettes with a light keyline keep the same contrast over candles and fills. */
function cursor(path: string, fallback: string, x = 12, y = 12, angle = 0) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <g transform="rotate(${angle} 12 12)" fill="#101114" stroke-linejoin="round">
      <path d="${path}" stroke="white" stroke-width="2"/><path d="${path}"/>
    </g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${x} ${y}, ${fallback}`;
}

const arrows = "M2 12 9 7v10z M22 12 15 7v10z";
const cursors: Record<string, string> = {
  dot: cursor("M8.5 12a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0", "crosshair"),
  eraser: cursor("M2 15 14 3q1-1 2 0l6 6q1 1 0 2L12 21H7l-5-5z M4 15.5l4 4h3.5l3-3L9 11z", "pointer", 3, 16),
  "ew-resize": cursor(arrows, "ew-resize"),
  "ns-resize": cursor(arrows, "ns-resize", 12, 12, 90),
  "nwse-resize": cursor(arrows, "nwse-resize", 12, 12, 45),
  "nesw-resize": cursor(arrows, "nesw-resize", 12, 12, -45),
  pointer: cursor("M9 21c-1-2-2-3-3-4.5L2.8 12q-1-2 1-2 1-.3 2.5 1.2L8 13V3a1.5 1.5 0 0 1 3 0v7h.7V7a1.45 1.45 0 0 1 2.9 0v3h.7V8a1.4 1.4 0 0 1 2.8 0v3h.7v-1a1.35 1.35 0 0 1 2.7 0v4c0 3-1 4.5-2 7z", "pointer", 9, 2),
  grabbing: cursor("M8 20c-1-2-5-5-5-8a2 2 0 0 1 3-2l1 1V7a1.6 1.6 0 0 1 3.2 0v2h.6V6a1.6 1.6 0 0 1 3.2 0v3h.6V7a1.5 1.5 0 0 1 3 0v3h.6V9a1.5 1.5 0 0 1 3 0v4q0 3-3 7z", "grabbing"),
  text: cursor("M8 2h2q1 0 2 1 1-1 2-1h2v1.5h-2q-1.25 0-1.25 1.25v14.5q0 1.25 1.25 1.25h2V22h-2q-1 0-2-1-1 1-2 1H8v-1.5h2q1.25 0 1.25-1.25V4.75Q11.25 3.5 10 3.5H8z", "text"),
};

export const plotCursor = (name: string) => cursors[name] ?? name;
