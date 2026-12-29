import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./browser.mjs";
import { app, JUNE, open, page, press, setInput, shows } from "./looks.mjs";
import { ask, deleteDrawings, has } from "./replay.mjs";

const saved = async () => (await ask("/api/drawings?symbol=EUR_USD")).sort((a, b) => a.order - b.order);
async function begin() {
  await fetch(`${app.url}/api/drawings`, {
    method: "DELETE", headers: { "content-type": "application/json" },
    body: JSON.stringify(deleteDrawings("EUR_USD", await saved())),
  });
  await open({ tf: "4h", place: JUNE, drawing: { magnet: false } }, "4h");
}
const check = (what, matches) => until(what, async () => {
  const all = await saved();
  return matches(all) && all;
});
const choose = async (group, name) => {
  await press(`.left [aria-label="${group}"]`);
  await press(".draw-choice button", name);
};
const option = (title, value) => page.run(`(() => {
  const item = document.querySelector('select[aria-label="${title}"]');
  item.value = "${value}";
  item.dispatchEvent(new Event("change", { bubbles: true }));
})()`);
const button = (title) => press(`.style-bar [title="${title}"]`);
const apply = () => press(".draw-details .pick");
const tab = (name) => press(".draw-details nav button", name);
const ctrl = (x,y) => page.dragTo([x,y], [x,y], { modifiers: 2, steps: 1 });
const type = async (text) => {
  await until("inline editor", () => has(".inline-label:focus"));
  await page.type(text);
  await page.key("Enter");
};
const rect = async (x, y, w = 190, h = 100) => {
  await press('.favorites-bar [title^="Rectangle"]');
  await page.dragTo([x,y], [x+w,y+h]);
};
const undo = () => page.shortcut("KeyZ", 2);

test("type on lines and rays, double-click a trend line and show statistics", async () => {
  await begin();
  for (const [index, title] of ["Trend line", "Horizontal ray", "Horizontal line", "Ray"].entries()) {
    await choose("Trend lines", title);
    const y = 360 + index * 140;
    if (title.startsWith("Horizontal")) await page.click(500,y);
    else await page.dragTo([500,y],[850,y]);
    await page.type("A");
    await type("BC");
    await check(title, (all) => all[index]?.style.text === "ABC");
  }
  await page.doubleClick(600, 360);
  await tab("Style");
  for (const title of ["Midpoint", "Angle", "Percentage", "Candle count", "Pips", "End arrow", "Price labels"])
    await press(".draw-details label", title);
  await apply();
  const [line] = await check("details", ([d]) => d.style.trend?.labels);
  assert.ok(["midpoint","angle","pips","percent","bars","endArrow"].every((name) => line.style.trend[name]));
  assert.deepEqual(page.errors, []);
});

test("channel text is anchored to the chosen edge and editable there", async () => {
  await begin();
  await choose("Trend lines", "Parallel channel");
  for (const [x,y] of [[500,550],[900,550],[500,700]]) await page.click(x,y);
  await page.doubleClick(620,590);
  await tab("Text");
  await option("Channel line","second");
  await press(".draw-details .pick");
  await page.type("B");
  await type("ase");
  await check("label on second boundary", ([d]) => d.style.text === "Base" && d.style.channelLine === "second");
  await page.click(700,682);
  await type(" line");
  await check("direct edit", ([d]) => d.style.text === "Base line");
  assert.deepEqual(page.errors, []);
});

test("selected price band, tiny rectangle prompt and standalone text wrapping", async () => {
  await begin();
  await rect(550,380,150,200);
  await page.move(800,20);
  const band = async () => (await page.pixels()).at(1812, 489);
  const selected = await band();
  await page.dragDown(625, 580, 440, async () => {
    await until("price highlight shrinks before release", async () => await band() !== selected);
  });
  await page.key("Escape");
  assert.notEqual(await band(), selected);
  await rect(850,360,36,18);
  await page.click(868,340);
  await type("Small");
  await check("tiny box", (all) => all[1]?.style.text === "Small");
  await choose("Text and notes","Text");
  await page.click(500,750);
  await type("A long label that wraps over more than one line");
  await button("Text");
  for (const name of ["Wrap text","Border","Background"]) await press(".draw-details label",name);
  await setInput("Border color","#e90277");
  await apply();
  const all = await check("formatted", (all) => all[2]?.style.textBorder === "#e90277");
  assert.equal(all[2].style.wrap,180);
  await page.key("Escape");
  const edge = (await page.pixels()).find("#e90277",{left:450,right:740,top:725,bottom:860});
  assert.ok(edge && edge.bottom - edge.top > 35);
  assert.deepEqual(page.errors, []);
});

test("Fibonacci reverse, projection, label placement and removal on the chart", async () => {
  await begin();
  await page.shortcut("KeyF", 1);
  await page.dragTo([500,700],[900,300]);
  await button("Levels");
  for (const name of ["Reverse","Extend right","Extend left"]) await press(".fib-controls label",name);
  await option("Level label position","right");
  await option("Level label height","above");
  await press(".level-settings .pick");
  const [fib] = await check("projected levels", ([d]) => d?.style.reverse);
  assert.equal(fib.style.fibAlign, "right");
  assert.equal(fib.style.fibVertical, "above");
  await page.middleClick(1200,500,2);
  const [less] = await check("remove the 50% line", ([d]) => d.style.levels.length === fib.style.levels.length - 1);
  assert.ok(!less.style.levels.some((l) => l.value === 0.5));
  await undo();
  assert.deepEqual(await check("restored", ([d]) => d.style.levels.length === fib.style.levels.length),[fib]);
  assert.deepEqual(page.errors, []);
});

test("object tree groups persist, move together, hide, ungroup and reorder", async () => {
  await begin();
  await rect(400,350);
  await rect(800,350);
  await ctrl(450,400);
  await press(".group-tools button","Group");
  const original = await check("grouped", (all) => all.length === 2 && all.every((d) => d.style.group));
  assert.equal(original[0].style.group.id,original[1].style.group.id);
  await page.reload();
  await shows();
  await until("group visible after reload", async () => (await page.pixels()).find("#e0e8f4", { left: 410, right: 560, top: 365, bottom: 430 }));
  await page.dragTo([450,380],[570,380]);
  await check("both moved", (all) => all.every((d,i) => d.points[0].time > original[i].points[0].time));
  await press('.left [title="Object tree"]');
  await press('.drawing-tree [title="Hide"]');
  await check("whole group hidden", (all) => all.every((d) => d.style.hidden));
  await press('.drawing-tree [title="Show"]');
  await press('.tree-actions [title="Ungroup"]');
  await check("ungrouped", (all) => all.every((d) => !d.style.group && !d.style.hidden));
  await press(".tree-name");
  await press('.tree-actions [title="Send to back"]');
  await check("to back", ([d]) => d.id === original[1].id);
  await press('.tree-actions [title="Bring forward"]');
  await check("forward", ([d]) => d.id === original[0].id);
  assert.deepEqual(page.errors, []);
});

test("apply named templates in bulk without touching text and recover filtered drawings", async () => {
  await begin();
  await rect(400,350);
  await button("Background");
  await button("#e6474e");
  await button("Drawing templates");
  await setInput("Template name","Supply");
  await press(".draw-save button","Save");
  await press('.drawing-dialog [title="Close"]');
  await rect(800,350);
  await page.type("X");
  await type("Y");
  await ctrl(450,400);
  await button("Drawing templates");
  await press(".draw-saved button","Supply");
  await check("bulk style", (all) => all.length === 2 && all.every((d) => d.style.fill.color === "#e6474e"));
  await page.rightClick(840,400);
  await press(".candle-menu button","Timeframe visibility");
  await press(".draw-presets button","only");
  const all = await check("only 4h", (all) => all.every((d) => d.style.interval?.range === "only"));
  assert.equal(all[1].style.text,"XY");
  await page.run(`[...document.querySelectorAll(".intervals button")].find((b) => b.innerText === "15m").click()`);
  await shows("15m");
  await press('.left [title="Object tree"]');
  await press('.tree-actions [title="Visibility"]');
  await press(".draw-presets button","All intervals");
  await check("visible everywhere", (all) => all.every((d) => !d.style.interval));
  assert.deepEqual(page.errors, []);
});

test("nonadjacent drawings stay together as one layer and can be reordered within their group", async () => {
  await begin();
  for (const x of [400, 700, 1000]) await rect(x,350);
  const [a,b,c] = await check("three boxes", (all) => all.length === 3);
  const order = (...items) => check("layer order", (all) => items.every((d,i) => d.id === all[i]?.id));
  await ctrl(450,400);
  await press(".group-tools button","Group");
  await order(b,a,c);
  await press('.left [title="Object tree"]');
  await press('.tree-actions [title="Send backward"]');
  await order(a,c,b);
  await press('.tree-row.child .tree-name');
  await press('.tree-actions [title="Send to back"]');
  await order(c,a,b);
  await undo();
  await order(a,c,b);
  await undo();
  await order(b,a,c);
  await undo();
  const restored = await order(a,b,c);
  assert.ok(restored.every((d) => !d.style.group));
  assert.deepEqual(page.errors, []);
});

test("two named templates survive reload and can be deleted independently", async () => {
  await begin();
  await rect(400,350);
  await button("Drawing templates");
  for (const name of ["Morning", "Evening"]) {
    await setInput("Template name", name);
    await press(".draw-save button","Save");
  }
  await press('.drawing-dialog [title="Close"]');
  await page.reload();
  await shows();
  await until("drawing loaded", async () => (await page.pixels()).find("#e0e8f4", { left: 410, right: 560, top: 365, bottom: 430 }));
  await page.click(450,380);
  await button("Drawing templates");
  await press('[title="Delete Morning"]');
  assert.equal(await has('[title="Apply Morning"]'), false);
  assert.ok(await has('[title="Apply Evening"]'));
  await press('.drawing-dialog [title="Close"]');
  assert.deepEqual(page.errors, []);
});

test("hover reveals both anchors and the first drag edits only one", async () => {
  await begin();
  for (const title of ["Trend line", "Ray", "Fib retracement"]) {
    if (title === "Fib retracement") await page.shortcut("KeyF", 1);
    else await choose("Trend lines", title);
    await page.dragTo([500,700],[900,350]);
    const [original] = await check("placed", all => all.length === 1);
    await page.click(380,510);
    await page.move(500,700);
    await until(title + " opposite handle", async () => {
      const ring = (await page.pixels()).find("#2962ff", {left:890,right:910,top:340,bottom:360});
      return ring && ring.bottom - ring.top >= 7;
    });
    assert.equal(await has(".style-bar"), false);
    await page.dragTo([500,700],[560,620]);
    const [edited] = await check("moved", ([d]) => d?.points[0].time > original.points[0].time);
    assert.deepEqual(edited.points[1], original.points[1]);
    await page.key("Delete");
    await check("deleted", all => !all.length);
  }
});
