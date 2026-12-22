import type { IChartApi } from "lightweight-charts";

const two = (n: number) => String(n).padStart(2, "0");

export function download(file: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** Downloads the chart as a picture, with the legend, which is text on top of the chart and not part of it. */
export function saveImage(chart: IChartApi, area: HTMLElement, name: string) {
  const picture = chart.takeScreenshot(true);
  const corner = area.getBoundingClientRect();
  const context = picture.getContext("2d")!;
  const scale = window.devicePixelRatio;
  context.scale(scale, scale);
  context.textBaseline = "middle";
  const words = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) {
    if (!words.currentNode.parentElement!.closest(".legend, .indicator-legend")) continue;
    const range = document.createRange();
    range.selectNodeContents(words.currentNode);
    const place = range.getBoundingClientRect();
    const { color, font } = getComputedStyle(words.currentNode.parentElement!);
    context.fillStyle = color;
    context.font = font;
    context.fillText(words.currentNode.textContent!, place.x - corner.x, place.y - corner.y + place.height / 2);
  }
  picture.toBlob((file) => {
    if (!file) return;
    const now = new Date();
    const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(two).join("-");
    const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join("-");
    download(file, `${name}_${date}_${time}.png`);
  });
}
