// Step 13: the favorites bar, rectangle, positions and brush, in a real browser. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { ALT, app, JUNE, open, page, press, setInput, SHIFT, shows } from "./looks.mjs";
import { ask, deleteDrawings, at, has, memory, openSession } from "./replay.mjs";

const CTRL = 2;
const saved = async () => (await ask("/api/drawings?symbol=EUR_USD")).sort((a, b) => a.order - b.order);
const send = (method, body) =>
  fetch(`${app.url}/api/drawings`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
const clear = async () => send("DELETE", deleteDrawings("EUR_USD", await saved()));
const begin = async (more = {}, tf = "4h") => (await clear(), await open({ tf, place: JUNE, ...more }, tf));
const drawn = (count) => until(`${count} saved drawings`, async () => { const list = await saved(); return list.length === count && list; });
const changed = (what, is) => until(what, async () => { const list = await saved(); return is(list.at(-1)) && list.at(-1); });
const favorite = (title) => press(`.favorites-bar [title^="${title}"]`);
const inStyleBar = (title) => press(`.style-bar [title="${title}"]`);
const undo = () => page.shortcut("KeyZ", CTRL);
const titles = () => page.run(`[...document.querySelectorAll(".favorites-bar button")].map((b) => b.title.replace(/ \\(.*/, ""))`);
const corner = () => page.run(`(() => { const b = document.querySelector(".favorites-bar").getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; })()`);
const pickTf = async (tf) => {
  await page.run(`[...document.querySelectorAll(".intervals button")].find((b) => b.innerText === "${tf}").click()`);
  await shows(tf);
};
const AREA = { left: 58, top: 145, right: 1800, bottom: 1005 };
const find = async (color, area) => (await page.move(900, 19), (await page.pixels()).find(color, area));
const near = (a, b, far, what) => assert.ok(Math.abs(a - b) <= far, `${what}: ${a} and ${b}`);
const BOX = "#e0e8f4";
const TARGET = "#ffffff";
const STOP = "#dddddd";
/** Where the positions are. The edges of the symbol's name on the right and the shadow of the replay bar have the same grays. */
const POSITIONS = { left: 1000, top: 145, right: 1745, bottom: 950 };
/** The box of a color, once it is there. */
const box = (color) => until(color, () => find(color, color === TARGET || color === STOP ? POSITIONS : AREA));
const prices = (drawing) => drawing.points.map((p) => p.price);

test("the favorites bar: the six tools in the user's order and place, dragged, hidden and shown", async () => {
  await begin();
  assert.deepEqual(await titles(), ["Rectangle", "Long position", "Horizontal ray", "Brush", "Trend line", "Short position"]);
  assert.deepEqual(await corner(), [457, 99, 254, 38]);
  await page.dragTo([469, 118], [869, 618]);
  assert.deepEqual(await corner(), [857, 599, 254, 38]);
  await page.reload();
  await shows();
  assert.deepEqual(await corner(), [857, 599, 254, 38]);
  await page.dragTo([869, 618], [5, 5]);
  assert.deepEqual((await corner()).slice(0, 2), [56, 42], "never outside the chart");
  await press('.left [title="Favorites bar"]');
  assert.ok(!(await has(".favorites-bar")));
  await page.reload();
  await shows();
  assert.ok(!(await has(".favorites-bar")), "still hidden");
  await press('.left [title="Favorites bar"]');
  assert.ok(await has(".favorites-bar"));
  // A tool in the bar is the same one as in the left bar, and pressing it again puts it away.
  await favorite("Short position");
  assert.ok(await page.run(`document.querySelector('.left [title="Short position"]').getAttribute("aria-pressed") === "true"`));
  await favorite("Short position");
  assert.ok(await page.run(`document.querySelector('.left [title="Cursor"]').getAttribute("aria-pressed") === "true"`));
  assert.deepEqual(page.errors, []);
});

test("a star in every group takes a tool out of the bar and puts it back at the end", async () => {
  await begin();
  const star = async (group, tool) => {
    await press(`.left [aria-label="${group}"]`);
    await page.run(`[...document.querySelectorAll(".draw-choice")].find((c) => c.innerText.includes("${tool}")).querySelector(".star").click()`);
    await press(`.left [aria-label="${group}"]`);
  };
  await star("Brush and shapes", "Rectangle");
  await star("Positions", "Long position");
  await star("Trend lines", "Trend line");
  assert.deepEqual(await titles(), ["Horizontal ray", "Brush", "Short position"]);
  await star("Brush and shapes", "Rectangle");
  assert.deepEqual(await titles(), ["Horizontal ray", "Brush", "Short position", "Rectangle"]);
  assert.deepEqual((await memory()).drawing.favorites, ["horizontal-ray", "brush", "short-position", "rectangle"]);
  for (const [group, tool] of [["Trend lines", "Horizontal ray"], ["Brush and shapes", "Brush"], ["Brush and shapes", "Rectangle"], ["Positions", "Short position"]]) await star(group, tool);
  assert.ok(!(await has(".favorites-bar")), "without favorites there is no bar");
  assert.ok(await page.run(`document.querySelector('.left [title="Favorites bar"]').disabled`));
  assert.deepEqual(page.errors, []);
});

const cursorAt = async (x, y, expected) => {
  await page.move(x, y);
  const cursor = await page.run(`getComputedStyle(document.elementFromPoint(${x}, ${y})).cursor`);
  if (expected !== "none") assert.match(cursor, /^url\("data:image\/svg/);
  assert.equal(cursor.split(", ").at(-1), expected, `cursor at ${x}, ${y}`);
};

test("rectangle cursors follow the handle direction and the centered label opens for typing", async () => {
  await begin({ drawing: { magnet: false } });
  await favorite("Rectangle");
  await page.dragTo([900, 500], [600, 700]);
  await drawn(1);
  await cursorAt(600, 500, "nwse-resize");
  await cursorAt(900, 700, "nwse-resize");
  await cursorAt(600, 700, "nesw-resize");
  await cursorAt(900, 500, "nesw-resize");
  await cursorAt(750, 500, "ns-resize");
  await cursorAt(600, 600, "ew-resize");
  await cursorAt(680, 650, "pointer");
  await cursorAt(750, 600, "text");
  await page.click(750, 600);
  await until("inline editor", () => has(".inline-label:focus"));
  assert.ok(!(await has(".text-settings, dialog[open]")));
  const [x, y] = await page.run(`(() => {const b = document.activeElement.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]})()`);
  near(x, 750, 4, "centered horizontally");
  near(y, 600, 2, "centered vertically");
  await page.type("Supply");
  await page.key("Enter");
  await changed("rectangle label", (d) => d.style.text === "Supply");
  await page.key("Escape");
  await cursorAt(750, 600, "text");
  await cursorAt(450, 500, "none");
  await page.dragTo([680, 650], [720, 670], {
    during: async () => assert.match(await page.run("getComputedStyle(document.elementFromPoint(720, 670)).cursor"), /, grabbing$/),
  });
  await cursorAt(720, 670, "pointer");
  assert.deepEqual(page.errors, []);
});

test("rectangle text is editable in place and formatting is optional", async () => {
  await begin({ drawing: { magnet: false } });
  await favorite("Rectangle");
  await page.dragTo([600, 500], [900, 700]);
  await drawn(1);
  await page.type("Demand");
  await page.click(350, 400);
  await changed("saved on blur", (d) => d.style.text === "Demand");
  await page.click(750, 600);
  await until("edit in place", () => has(".inline-label:focus"));
  await page.type(" more");
  await page.key("Escape");
  assert.equal((await saved())[0].style.text, "Demand");
  await inStyleBar("Text");
  await until("text tab", () => has(".rectangle-settings[open] textarea"));
  await press('.rect-type [title="Bold"]');
  await press(".rect-panel footer button", "Cancel");
  assert.ok(!(await saved())[0].style.bold);
  await inStyleBar("Text");
  await press('.rect-type [title="Bold"]');
  await press('.rect-type [title="Italic"]');
  await page.run(`(() => {const it = document.querySelector('[aria-label="Text alignment"]'); it.value="right"; it.dispatchEvent(new Event("change", {bubbles:true}));})()`);
  await press(".rect-save");
  await changed("formatted", (d) => d.style.bold && d.style.italic && d.style.align === "right");
  await cursorAt(875, 600, "text");
  assert.deepEqual(page.errors, []);
});

test("long and short position cursors distinguish width, target, stop and moving", async () => {
  await begin({ drawing: { magnet: false } });
  for (const title of ["Long position", "Short position"]) {
    await favorite(title);
    await page.click(800, 500);
    await drawn(1);
    await cursorAt(800, 420, "nwse-resize");
    await cursorAt(940, 420, "nesw-resize");
    await cursorAt(800, 580, "nesw-resize");
    await cursorAt(940, 580, "nwse-resize");
    await cursorAt(870, 420, "ns-resize");
    await cursorAt(870, 580, "ns-resize");
    await cursorAt(940, 500, "ew-resize");
    await cursorAt(870, 530, "pointer");
    await page.key("Delete");
    await drawn(0);
    await cursorAt(870, 530, "none");
  }
  assert.deepEqual(page.errors, []);
});

test("hovering either half of a buy or sell box shows all three statistics without selecting it", async () => {
  await begin({ drawing: { magnet: false } });
  const color = "#712290";
  for (const title of ["Long position", "Short position"]) {
    await favorite(title);
    await page.click(800, 500);
    await drawn(1);
    await inStyleBar("Drawing settings");
    await positionTab("Style");
    // Thick strokes leave solid pixels of the chosen color even with font antialiasing.
    await positionSelect("Label size", "16");
    await press('.position-panel [title="Bold"]');
    await setInput("Label color", color);
    await press(".position-panel .pick");
    await changed("label color", (d) => d.style.textColor === color);
    await page.click(600, 500);
    const before = await saved();
    assert.equal((await page.pixels()).count(color), 0);
    for (const y of [450, 550]) {
      await page.move(870, y);
      const pixels = await page.pixels();
      for (const [top, bottom] of [[375, 420], [420, 580], [580, 625]]) {
        assert.ok(pixels.find(color, { left: 650, right: 1090, top, bottom }), `${title} label at ${top}`);
      }
      assert.equal(await has(".style-bar"), false);
    }
    await page.move(600, 500);
    assert.equal((await page.pixels()).count(color), 0);
    assert.deepEqual(await saved(), before);
    await page.click(870, 550);
    await page.move(600, 500);
    assert.ok((await page.pixels()).count(color) > 50, "selection keeps the statistics visible");
    await page.key("Delete");
    await drawn(0);
  }
  assert.deepEqual(page.errors, []);
});

test("unselected rectangles and both position tools resize directly along edges and corners", async () => {
  await begin({ drawing: { magnet: false } });
  for (const title of ["Rectangle", "Long position", "Short position"]) {
    await favorite(title);
    const rectangle = title === "Rectangle";
    if (rectangle) await page.dragTo([940, 580], [800, 420]);
    else await page.click(800, 500);
    const [original] = await drawn(1);
    const top = title === "Short position" ? 2 : 1;
    const deselect = async () => {
      await page.click(600, 500);
      assert.equal(await has(".style-bar"), false);
    };
    await deselect();
    await cursorAt(800, 420, "nwse-resize");
    await cursorAt(940, 420, "nesw-resize");
    await cursorAt(800, 580, "nesw-resize");
    await cursorAt(940, 580, "nwse-resize");
    await cursorAt(835, 580, "ns-resize");
    await cursorAt(940, 465, "ew-resize");
    await cursorAt(800, 500, "ew-resize");
    await cursorAt(800, 540, "ew-resize");
    await cursorAt(905, 418, "ns-resize");
    assert.equal(await has(".style-bar"), false);
    const handles = (await page.pixels()).find("#2962ff", { left: 780, top: 400, right: 960, bottom: 600 });
    assert.ok(handles && handles.right - handles.left > 135 && handles.bottom - handles.top > 155);
    await page.dragTo([905, 418], [880, 375]);
    const taller = await changed("only top resized", (d) => d.points[top].price > original.points[top].price);
    assert.deepEqual(taller.points.map((p, i) => i === top ? p.time : p), original.points.map((p, i) => i === top ? p.time : p));
    await undo();
    await changed("restored top", (d) => d.points[top].price === original.points[top].price);
    await deselect();
    const left = rectangle ? 1 : 0;
    await page.dragTo([800, 540], [750, 560]);
    const wider = await changed("start earlier", (d) => d.points[left].time < original.points[left].time);
    assert.deepEqual(prices(wider), prices(original));
    assert.deepEqual(wider.points[rectangle ? 0 : 3], original.points[rectangle ? 0 : 3]);
    await deselect();
    await page.dragTo([940, 420], [1000, 390]);
    await changed("diagonal on first drag", (d) =>
      d.points[rectangle ? 0 : 3].time > original.points[rectangle ? 0 : 3].time && d.points[top].price > original.points[top].price);
    await page.key("Delete");
    await drawn(0);
  }
  assert.deepEqual(page.errors, []);
});

test("hover respects the front drawing and locked boxes do not offer resize controls", async () => {
  await begin({ drawing: { magnet: false } });
  await favorite("Rectangle");
  await page.dragTo([800, 420], [940, 580]);
  await favorite("Rectangle");
  await page.dragTo([720, 380], [1040, 620]);
  await drawn(2);
  await page.click(600, 500);
  await cursorAt(800, 420, "pointer");
  await cursorAt(720, 420, "ew-resize");
  await page.click(750, 450);
  await inStyleBar("Lock");
  await changed("locked", (d) => d.locked);
  await page.click(600, 500);
  await cursorAt(720, 420, "none");
  await cursorAt(1040, 620, "none");
  assert.deepEqual(page.errors, []);
});

test("all four position corners resize time and price together for buys and sells", async () => {
  await begin({ drawing: { magnet: false } });
  for (const title of ["Long position", "Short position"]) {
    await favorite(title);
    await page.click(800, 500);
    const [original] = await drawn(1);
    const top = title === "Long position" ? 1 : 2;
    let before = original.points;
    for (const [from, to, level, edge] of [
      [[940, 420], [1000, 380], top, 3],
      [[800, 580], [740, 620], 3 - top, 0],
      [[740, 380], [800, 420], top, 0],
      [[1000, 620], [940, 580], 3 - top, 3],
    ]) {
      await page.dragTo(from, to);
      const { points } = await changed("both axes resized", (d) =>
        d.points[edge].time !== before[edge].time && d.points[level].price !== before[level].price);
      assert.equal(Math.sign(points[edge].time - before[edge].time), Math.sign(to[0] - from[0]));
      assert.equal(Math.sign(points[level].price - before[level].price), Math.sign(from[1] - to[1]));
      assert.equal(points[0].price, original.points[0].price);
      assert.equal(points[3].price, points[0].price);
      assert.equal(points[3 - level].price, before[3 - level].price);
      assert.equal(points[3 - edge].time, before[3 - edge].time);
      assert.equal(points[1].time, points[0].time);
      assert.equal(points[2].time, points[0].time);
      before = points;
    }
    await page.key("Delete");
    await drawn(0);
  }
  assert.deepEqual(page.errors, []);
});

test("rectangle: its color, behind the candles, all handles, Shift, and the same on 15m", async () => {
  await begin();
  await page.shortcut("KeyR", ALT + SHIFT);
  await page.dragTo([600, 700], [900, 900], { modifiers: CTRL });
  const [made] = await drawn(1);
  await page.key("Escape");
  const first = await box(BOX);
  near(first.right - first.left, 300, 6, "as wide as it was drawn");
  near(first.bottom - first.top, 200, 2, "as high");
  // Candles run through it: their dark bodies are still there.
  const { at: pixel } = await page.pixels();
  let dark = 0;
  for (let x = first.left; x < first.right; x++) for (let y = first.top; y < first.bottom; y++) dark += pixel(x, y) === "#414141";
  assert.ok(dark > 50, `${dark} dark pixels`);

  // By the inside: all of it moves. By an edge: only that edge. By a corner: that corner.
  await page.dragTo([750, 880], [750, 780]);
  const moved = await changed("moved up", (d) => d.points[0].price > made.points[0].price);
  assert.ok(moved.points[1].price > made.points[1].price);
  near((await box(BOX)).top, first.top - 100, 2, "100 higher");
  await page.dragTo([first.right, 700], [first.right + 90, 750], { modifiers: CTRL });
  const wider = await changed("wider", (d) => Math.max(...d.points.map((p) => p.time)) > Math.max(...moved.points.map((p) => p.time)));
  assert.deepEqual(prices(wider), prices(moved));
  await page.key("Escape");
  await undo();
  await undo();
  await changed("undone", (d) => JSON.stringify(d) === JSON.stringify(made));

  await pickTf("15m");
  await pickTf("4h");
  assert.deepEqual(await saved(), [made]);
  assert.deepEqual(await box(BOX), first);
  // A border, chosen in its bar.
  await page.click(750, 890);
  await inStyleBar("Border");
  await press(".style-popup .menu button", "2px");
  assert.equal((await changed("a border", (d) => d.style.width === 2)).style.color, "auto");
  await page.key("Delete");
  await drawn(0);

  await favorite("Rectangle");
  await page.dragTo([600, 700], [700, 850], { modifiers: SHIFT + CTRL });
  await drawn(1);
  await page.key("Escape");
  const square = await box(BOX);
  near(square.right - square.left, square.bottom - square.top, 3, "a square");
  assert.deepEqual(page.errors, []);
});

test("long position: one click, the user's colors, every handle, and the distances stay when it moves", async () => {
  await begin();
  await favorite("Long position");
  await page.click(1100, 300);
  const [made] = await drawn(1);
  const [entry, target, stop] = prices(made);
  assert.ok(target > entry && stop < entry);
  near(target - entry, entry - stop, 0.00003, "1 to 1 to begin with");
  await page.key("Escape");
  const [up, down] = [await box(TARGET), await box(STOP)];
  near(up.bottom, down.top, 1, "they meet at the entry");
  near(down.top, 300, 1, "where it was clicked");
  assert.deepEqual([up.left, up.right], [down.left, down.right]);

  await page.click((up.left + up.right) / 2, 340);
  await until("its bar", () => has('.style-bar[aria-label="Long position"]'));
  assert.ok(!(await has(".place-order")), "without a replay there is nothing to place");
  const middle = (up.left + up.right) / 2;
  await page.dragTo([middle, up.top], [middle + 30, up.top - 60], { modifiers: CTRL });
  const higher = await changed("a higher target", (d) => prices(d)[1] > target);
  assert.deepEqual([higher.points[0], higher.points[2], higher.points[3]], [made.points[0], made.points[2], made.points[3]]);
  await page.dragTo([middle, down.bottom + 1], [middle, down.bottom + 30], { modifiers: CTRL });
  const lower = await changed("a lower stop loss", (d) => prices(d)[2] < stop);
  await page.dragTo([up.right, 300], [up.right + 60, 350], { modifiers: CTRL });
  const wider = await changed("wider", (d) => d.points[3].time > made.points[3].time);
  assert.deepEqual(prices(wider), prices(lower));
  const apart = (d) => [1, 2].map((i) => Math.round((prices(d)[i] - prices(d)[0]) * 1e5));
  await page.dragTo([1160, 340], [1290, 467]);
  const moved = await changed("moved", (d) => prices(d)[0] < entry);
  assert.deepEqual(apart(moved), apart(lower), "the same distances");
  assert.equal(new Set(moved.points.slice(0, 3).map((p) => p.time)).size, 1);
  await undo();
  await changed("moved back", (d) => JSON.stringify(d) === JSON.stringify(wider));
  assert.deepEqual(page.errors, []);
});

test("position settings: colors, opacity, account, risk and exact prices, and saved as default", async () => {
  await begin();
  await favorite("Short position");
  await page.click(1100, 300);
  const [made] = await drawn(1);
  assert.ok(prices(made)[1] < prices(made)[0] && prices(made)[2] > prices(made)[0]);
  assert.deepEqual([made.style.account, made.style.risk], [10000, 1]);
  await inStyleBar("Stop color");
  await inStyleBar("#e6474e");
  await changed("a red stop", (d) => d.style.stop.color === "#e6474e" && d.style.stop.opacity === 20);
  await inStyleBar("Target color");
  await page.run(`(() => {
    const it = document.querySelector('[aria-label="Opacity"]');
    it.value = "40";
    it.dispatchEvent(new Event("input", { bubbles: true }));
    it.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await changed("40%", (d) => d.style.fill.opacity === 40);
  await inStyleBar("Target color");
  // #e6474e at 20% on #f4f4f4.
  await box("#f1d1d3");
  await inStyleBar("Drawing settings");
  await setInput("Account size", "1000");
  await setInput("Risk %", "25");
  await setInput("Price 1", "1.09");
  await setInput("Price 2", "1.1");
  await setInput("Price 3", "1.095");
  await press(".drawing-settings .pick");
  assert.equal(await page.text(".drawing-settings .refused"), "The target must be below the entry and the stop loss above it.");
  await setInput("Price 2", "1.08");
  await press(".drawing-settings .pick");
  const exact = await changed("exact prices", (d) => d.style.account === 1000);
  assert.deepEqual([prices(exact), exact.style.risk], [[1.09, 1.08, 1.095, 1.09], 25]);
  await undo();
  const before = await changed("one undo for all of it", (d) => d.style.account === 10000);
  assert.deepEqual(prices(before), prices(made));

  await page.rightClick(1150, 340);
  await press(".candle-menu button", "Save as default");
  await page.reload();
  await shows();
  await favorite("Short position");
  await page.click(500, 850);
  const next = (await drawn(2)).at(-1);
  assert.deepEqual(next.style, before.style);
  await favorite("Long position");
  await page.click(300, 850);
  assert.equal((await drawn(3)).at(-1).style.stop.color, "#808080", "a long keeps its own");
  assert.deepEqual(page.errors, []);
});

test("brush: follows the hand, is one undo, never moves the chart, and keeps its form on other timeframes", async () => {
  await begin();
  await page.move(900, 19);
  const empty = await page.chart();
  await favorite("Brush");
  await page.click(500, 900);
  assert.equal((await saved()).length, 0, "a click is no line");
  // Down and to the right, and then up, with one hand movement.
  await page.dragTo([300, 850], [420, 940], { steps: 40, during: async () => {
    await page.move(480, 870);
    await page.move(500, 860);
    await page.move(420, 940);
  } });
  const [made] = await drawn(1);
  assert.ok(made.points.length >= 4 && made.points.length < 12, `${made.points.length} points`);
  // In June the 4h candles start at 21:00, 01:00 and so on in UTC.
  assert.ok(made.points.some((p) => p.time % 14400 !== 3600), "also between the candles");
  await page.key("Escape");
  const ink = async () => {
    await page.move(900, 19);
    const { at: pixel } = await page.pixels();
    const seen = [];
    for (let x = 290; x < 520; x++) for (let y = 845; y < 950; y++) if (pixel(x, y) !== "#f4f4f4") seen.push([x, y]);
    return seen;
  };
  const seen = await until("the line", async () => { const all = await ink(); return all.length > 100 && all; });
  near(Math.min(...seen.map(([x]) => x)), 300, 2, "starts where the hand did");
  near(Math.max(...seen.map(([, y]) => y)), 940, 2, "as low as the hand went");
  // It can be moved by its line.
  await page.dragTo([360, 895], [390, 855]);
  await changed("moved", (d) => d.points[0].price > made.points[0].price && d.points[0].time > made.points[0].time);
  await undo();
  await changed("moved back", (d) => JSON.stringify(d) === JSON.stringify(made));
  await page.key("Escape");
  await pickTf("1h");
  await pickTf("4h");
  assert.equal(JSON.stringify(await saved()), JSON.stringify([made]));
  await until("the same line", async () => (await ink()).join() === seen.join());
  await undo();
  await drawn(0);
  await page.move(900, 19);
  await until("the same chart", async () => (await page.chart()) === empty);
  assert.deepEqual(page.errors, []);
});

test("in a replay, Place order fills in the three prices, for a limit and for a stop", async () => {
  await clear();
  await openSession("EUR_USD", at("2024-06-12T13:47Z"), { tf: "15m", place: { time: null, offset: 60, spacing: 8 } }, open);
  const { quotes } = await ask(`/api/sessions/${(await memory()).replay}/account`);
  const point = (time, price) => ({ time, price: Number(price.toFixed(5)) });
  const put = async (tool, entry, target, stop) => {
    await clear();
    const time = at("2024-06-12T13:30Z");
    const points = [point(time, entry), point(time, target), point(time, stop), point(time + 6 * 3600, entry)];
    await send("PUT", { symbol: "EUR_USD", base: { p: null }, drawings: [{ id: "p", tool, points, locked: false, order: 1, style: { color: "auto", width: 1, dash: "solid" } }] });
    await page.reload();
    await until("the replay", () => has(".quotes"));
    const inside = await box(STOP);
    await page.click(inside.right - 20, Math.round((inside.top + inside.bottom) / 2));
    await until("Place order", () => has(".place-order"));
    await press(".place-order");
    const value = (name) => page.run(`document.querySelector('[aria-label="${name}"]').value`);
    const unit = [await value("Stop loss in"), await value("Target in")];
    const kind = await page.text('.order-window .kinds [aria-pressed="true"]');
    const side = await page.run(`document.querySelector('.sides [aria-pressed="true"]').className`);
    assert.deepEqual([await value("Order price"), await value("Target"), await value("Stop loss")], points.slice(0, 3).map((p) => p.price.toFixed(5)));
    assert.deepEqual(unit, ["price", "price"]);
    await until("what it would become", async () => (await page.text(".place"))?.includes("lots"));
    return [side, kind, points];
  };
  const { ask: high, bid } = quotes;
  assert.deepEqual((await put("long-position", high - 0.002, high + 0.003, high - 0.004)).slice(0, 2), ["buy", "Limit"]);
  assert.deepEqual((await put("long-position", high + 0.001, high + 0.004, high - 0.001)).slice(0, 2), ["buy", "Stop"]);
  const [side, kind, points] = await put("short-position", bid + 0.002, bid - 0.002, bid + 0.003);
  assert.deepEqual([side, kind], ["sell", "Limit"]);
  await press(".place");
  const order = await until("the order", async () => (await ask(`/api/sessions/${(await memory()).replay}/account`)).account.orders[0]);
  assert.deepEqual([order.side, order.kind, order.price, order.target, order.stop_loss], ["sell", "limit", ...points.slice(0, 3).map((p) => p.price)]);
  assert.deepEqual(page.errors, []);
});

const positionTab = (name) => press(".position-panel nav button", name);
const positionValue = (name) => page.run(`document.querySelector('.position-panel [aria-label="${name}"]').value`);
const positionSelect = (name, value) => page.run(`(() => {
  const item = document.querySelector('.position-panel select[aria-label="${name}"]');
  item.value = "${value}";
  item.dispatchEvent(new Event("change", { bubbles: true }));
})()`);

test("position prices and ticks stay linked for both directions, including edits to entry and one-step undo", async () => {
  for (const [title, sign] of [["Long position", 1], ["Short position", -1]]) {
    await begin({ drawing: { magnet: false } });
    await favorite(title);
    await page.click(700, 490);
    const [first] = await drawn(1);
    await inStyleBar("Drawing settings");
    await setInput("Price 1", "1.1");
    await setInput("Target ticks", "250");
    await setInput("Stop loss ticks", "0");
    await press(".position-panel .pick");
    assert.match(await page.text(".position-panel .refused"), /ticks above zero/);
    assert.deepEqual(await saved(), [first]);
    await setInput("Stop loss ticks", "100");
    await setInput("Price 1", "1.11");
    const target = Number((1.11 + sign * 0.0025).toFixed(5));
    const stop = Number((1.11 - sign * 0.0015).toFixed(5));
    assert.equal(Number(await positionValue("Price 2")), target);
    assert.equal(Number(await positionValue("Price 3")), Number((1.11 - sign * 0.001).toFixed(5)));
    await setInput("Price 3", String(stop));
    assert.equal(await positionValue("Stop loss ticks"), "150");
    await setInput("Lot size", "100000");
    await setInput("Leverage", "2");
    await positionSelect("Quantity precision", "2");
    assert.match(await page.text(".pos-summary"), /Lots 0.18.*Risk \$27.00/);
    await press(".position-panel .pick");
    const exact = await changed("new size", (d) => d.style.position?.precision === 2);
    assert.deepEqual(prices(exact), [1.11, target, stop, 1.11]);
    assert.equal(exact.style.position.lotSize, 100000);
    assert.equal(exact.style.position.leverage, 2);
    await undo();
    assert.deepEqual(await changed("old size", (d) => !d.style.position), first);
    assert.deepEqual(page.errors, []);
  }
});

test("position settings preview, cancel, then persist compact labels and independent strokes after deselection", async () => {
  await begin({ drawing: { magnet: false } });
  await favorite("Long position");
  await page.click(700, 490);
  const [original] = await drawn(1);
  await inStyleBar("Drawing settings");
  await positionTab("Style");
  await setInput("Entry line color", "#012345");
  await page.key("Escape");
  await until("settings closed", async () => !(await has("dialog[open]")));
  assert.deepEqual(await saved(), [original]);
  await inStyleBar("Drawing settings");
  await positionTab("Style");
  await setInput("Entry line color", "#012345");
  await positionSelect("Entry line width", "3");
  await positionSelect("Target line style", "dashed");
  await positionSelect("Stop line width", "2");
  await setInput("Label color", "#712290");
  await positionSelect("Label size", "16");
  await press('.position-panel [title="Bold"]');
  await press(".position-panel label", "Price labels");
  await positionTab("Statistics");
  for (const name of ["Compact", "Always", "Percentage", "Ticks"]) await press(".position-panel label", name);
  await press(".position-panel .pick");
  const { style } = await changed("saved appearance", (d) => d.style.position?.always);
  assert.equal(style.position.compact, true);
  assert.equal(style.position.priceLabels, false);
  assert.deepEqual(style.position.hidden, ["percent"]);
  assert.deepEqual([style.size, style.bold, style.textColor], [16, true, "#712290"]);
  assert.equal(style.position.target.dash, "dashed");
  assert.equal(style.position.stop.width, 2);
  await page.reload();
  await shows();
  await page.move(500, 30);
  await until("statistics without selection", async () => (await page.pixels()).count("#712290") > 50);
  const line = (await page.pixels()).find("#012345", { left: 650, right: 900, top: 475, bottom: 505 });
  assert.ok(line && line.right - line.left > 130);
  assert.ok(!(await has(".style-bar")));
  assert.deepEqual(page.errors, []);
});
