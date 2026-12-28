import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { ALT, app, JUNE, open, page, press, setInput, SHIFT } from "./looks.mjs";
import { ask, at, has, openSession } from "./replay.mjs";

const CTRL = 2;
const saved = async () => (await ask("/api/drawings?symbol=EUR_USD")).sort((a, b) => a.order - b.order);
const waitFor = (what, check) =>
  until(what, async () => {
    const all = await saved();
    return check(all) && all;
  });
const count = (n) => waitFor(`${n} drawings`, (all) => all.length === n);
async function begin() {
  await fetch(`${app.url}/api/drawings`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ symbol: "EUR_USD", ids: (await saved()).map((d) => d.id) }),
  });
  await open({ tf: "4h", place: JUNE, drawing: { magnet: false } }, "4h");
}
const rect = async () => {
  await press('.favorites-bar [title^="Rectangle"]');
  await page.dragTo([500, 400], [700, 600]);
  return (await count(1))[0];
};
const clickWith = (p, modifiers) => page.dragTo(p, p, { modifiers, steps: 1 });
const move = (a, b, modifiers) => page.dragTo(a, b, { modifiers });
const undo = () => page.shortcut("KeyZ", CTRL);
const times = (d) => d.points.map((p) => p.time);
const prices = (d) => d.points.map((p) => p.price);
const cursor = async (name) => {
  await press('.left [title="Cursor type"]');
  await press(".cursor .menu button", name);
};

test("Shift locks body drags and arrow keys nudge by one tick or bar", async () => {
  await begin();
  const first = await rect();
  await move([550, 450], [670, 470], SHIFT);
  const [right] = await waitFor("right", ([d]) => times(d)[0] > times(first)[0]);
  assert.deepEqual(prices(first), prices(right));
  await move([670, 450], [690, 525], SHIFT);
  const [down] = await waitFor("down", ([d]) => prices(d)[0] < prices(right)[0]);
  assert.deepEqual(times(down), times(right));
  await page.arrow("ArrowUp");
  const [up] = await waitFor("tick", ([d]) => prices(d)[0] > prices(down)[0]);
  assert.deepEqual(
    prices(up),
    prices(down).map((p) => Number((p + 0.00001).toFixed(5))),
  );
  await page.arrow("ArrowRight");
  const [next] = await waitFor("one bar", ([d]) => times(d)[0] > times(up)[0]);
  assert.deepEqual(prices(next), prices(up));
  await page.arrow("ArrowLeft");
  await waitFor("back", ([d]) => times(d)[0] === times(up)[0]);
  await page.shortcut("KeyI", ALT);
  await page.arrow("ArrowUp");
  const [inverted] = await waitFor("inverted axis", ([d]) => prices(d)[0] < prices(up)[0]);
  assert.deepEqual(prices(inverted), prices(down));
  assert.deepEqual(times(inverted), times(up));
  assert.deepEqual(page.errors, []);
});

test("both position tools keep entry, target and stop on a horizontal Shift drag", async () => {
  await begin();
  for (const name of ["Long position", "Short position"]) {
    await press('.favorites-bar [title^="' + name + '"]');
    await page.click(800, 500);
    const [original] = await count(1);
    await move([870, 530], [990, 550], SHIFT);
    const [moved] = await waitFor(name, ([d]) => times(d)[0] > times(original)[0]);
    assert.deepEqual(prices(moved), prices(original));
    await page.key("Delete");
    await count(0);
  }
  assert.deepEqual(page.errors, []);
});

test("Ctrl drag clones, Ctrl click toggles selection, area selection and group edits undo together", async () => {
  await begin();
  const first = await rect();
  await move([550, 450], [950, 450], CTRL);
  const [original, copy] = await count(2);
  assert.deepEqual(first, original);
  assert.notEqual(copy.id, first.id);
  await clickWith([550, 450], CTRL);
  await until("group", () => has(".group-tools"));
  await clickWith([550, 450], CTRL);
  assert.ok(!(await has(".group-tools")));
  await move([400, 300], [1200, 700], CTRL);
  assert.ok(await has(".group-tools"));
  await move([950, 450], [950, 550], 0);
  await waitFor("both moved", (all) => all.every((d) => prices(d)[0] < prices(first)[0]));
  await undo();
  await waitFor("both restored", (all) => all.every((d) => prices(d)[0] === prices(first)[0]));
  await press(".group-tools button", "Copy");
  await count(4);
  await undo();
  assert.deepEqual(await count(2), [original, copy]);
  await move([400, 300], [1200, 700], CTRL);
  await move([550, 450], [550, 750], CTRL);
  await count(4);
  await page.key("Delete");
  assert.deepEqual(await count(2), [original, copy]);
  await undo();
  await count(4);
  assert.deepEqual(page.errors, []);
});

test("Shift measures from empty space without constraining the slope or saving", async () => {
  await begin();
  await clickWith([550, 600], SHIFT);
  await clickWith([900, 480], SHIFT);
  await page.move(900, 19);
  assert.ok((await page.pixels()).count("#2962ff") > 200);
  await page.key("Escape");
  assert.deepEqual(await saved(), []);
  assert.deepEqual(page.errors, []);
});

test("cross, dot, arrow and eraser switch modes and erasing is undoable", async () => {
  await begin();
  const first = await rect();
  const read = async (name) => {
    await cursor(name);
    await page.move(1200, 450);
    return page.run("getComputedStyle(document.elementFromPoint(1200,450)).cursor");
  };
  assert.match(await read("Dot"), /, crosshair$/);
  assert.equal(await read("Arrow"), "default");
  assert.match(await read("Eraser"), /, pointer$/);
  await page.click(550, 450);
  await count(0);
  await undo();
  assert.deepEqual(await count(1), [first]);
  assert.equal(await read("Cross"), "none");
  assert.deepEqual(page.errors, []);
});

test("projected rectangle edges and independent midpoint persist without moving anchors", async () => {
  await begin();
  const first = await rect();
  await press('.style-bar [title="Drawing settings"]');
  for (const text of ["Extend left", "Extend right", "Middle line"]) await press(".rect-panel label", text);
  await setInput("Middle line color", "#ea1288");
  await press(".rect-save");
  const [box] = await waitFor("extensions", ([d]) => d.style.extendRight && d.style.extendLeft && d.style.middle);
  assert.deepEqual(box.points, first.points);
  assert.equal(box.style.width, 0);
  assert.equal(box.style.middle.color, "#ea1288");
  await page.reload();
  await page.move(900, 19);
  const mid = await until("midpoint across the plot", async () => (await page.pixels()).find("#ea1288", { left: 60, right: 1800, top: 495, bottom: 505 }));
  assert.ok(mid.left < 85 && mid.right > 1775);
  await page.click(1200, 550);
  await until("select via extension", () => has('.style-bar[aria-label="Rectangle"]'));
  assert.deepEqual(page.errors, []);
});

async function plus() {
  await page.move(950, 466);
  const [x, y] = await page.run(`(()=>{const b=document.querySelector(".price-plus").getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`);
  assert.equal(y, 466);
  await page.click(x, y);
  await until("price actions", () => has(".candle-menu"));
}

test("price plus makes an exact horizontal line and opens replay order tickets", async () => {
  await begin();
  await plus();
  const price = Number((await page.text(".candle-menu button")).split(" ").at(-1));
  await press(".candle-menu button", "Horizontal line");
  const [line] = await count(1);
  assert.equal(line.tool, "horizontal-line");
  assert.equal(line.points[0].price, price);
  await openSession("EUR_USD", at("2024-06-12T13:47Z"), { tf: "15m" }, open);
  await plus();
  await press(".candle-menu button", "Buy");
  await until("ticket", () => has(".order-window"));
  assert.deepEqual(page.errors, []);
});
