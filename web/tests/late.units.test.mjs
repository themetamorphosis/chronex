// Loading later candles of a replay when prices are missing for a while. Run with `make verify`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { source } from "./source.mjs";

const { getCandles } = await source("api.ts");
const at = (text) => Date.parse(text) / 1000;
const MINUTE = 60;

/** Answers like the server of a session: only what comes before a time, and never more than 5000. */
function serve(times) {
  const asked = [];
  globalThis.fetch = async (path) => {
    const query = new URL(path, "http://test").searchParams;
    asked.push(path);
    assert.ok(Number(query.get("limit")) <= 5000);
    const before = query.has("before") ? Number(query.get("before")) : Infinity;
    const all = times.filter((time) => time < before);
    const some = all.slice(-Number(query.get("limit")));
    const body = { candles: some.map((time) => [time, 1, 1, 1, 1, 1]), more_before: some.length < all.length, more_after: all.length < times.length, now: 5 };
    return new Response(JSON.stringify(body));
  };
  return asked;
}
const range = (from, count) => Array.from({ length: count }, (_, i) => from + i * MINUTE);
const signal = new AbortController().signal;
const next = (after, limit = 5000) => getCandles("EUR_USD", "1m", { after, limit }, signal, 1);

test("a missing week doesn't hide the candles right after it", async () => {
  const friday = at("2024-02-02T21:59Z");
  const early = range(friday - 6000 * MINUTE, 6001);
  // 7039 minutes until Friday 19:19, which is where doubling the period ends, and a day more.
  const late = range(at("2024-02-11T22:00Z"), 7039 + 1440);
  const asked = serve([...early, ...late]);
  const times = [];
  for (let after = friday, more = true; more; after = times.at(-1)) {
    const page = await next(after);
    assert.ok(page.candles.length > 0 && page.candles.length <= 5000);
    assert.equal(page.more_before, true);
    times.push(...page.candles.map(([time]) => time));
    more = page.more_after;
  }
  assert.equal(times[0], late[0]);
  assert.deepEqual(times, late);
  assert.ok(asked.length < 15, `${asked.length} calls`);
});

test("without a hole it's one call, and at the end there is nothing more", async () => {
  const all = range(at("2024-02-05T00:00Z"), 4000);
  const asked = serve(all);
  const page = await next(all[100], 1000);
  assert.deepEqual(page.candles.map(([time]) => time), all.slice(101, 101 + page.candles.length));
  assert.ok(page.candles.length >= 499 && page.more_after);
  assert.equal(asked.length, 1);
  assert.deepEqual(await next(all.at(-1)), { candles: [], more_before: true, more_after: false, now: 5 });
});
