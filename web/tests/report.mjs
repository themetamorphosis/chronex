// Sessions with trades for the tests of Step 19, made on the real server with real prices.
import assert from "node:assert/strict";
import { app } from "./looks.mjs";

export async function post(path, body) {
  const reply = await fetch(`${app.url}/api/sessions${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const answer = await reply.json();
  assert.ok(reply.ok, `${path} ${JSON.stringify(body)}: ${JSON.stringify(answer)}`);
  return answer;
}

/** The same every time, but without a pattern. */
function dice(seed) {
  let state = seed;
  return (n) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * n);
  };
}

/** `count` trades with a stop loss, a target, tags and notes, some closed by hand. `apart` is about how many hours lie between them. */
export async function manyTrades({ name = "Many trades", symbol = "EUR_USD", start, count, apart = 20, seed = 7, balance = 10000 }) {
  const { id } = await post("", { name, symbol, start, balance, commission: 5 });
  const roll = dice(seed);
  const pips = symbol === "XAU_USD" ? 500 : 10;
  for (let i = 1; i <= count; i++) {
    let { now } = await post(`/${id}/move`, { step: `${1 + roll(3)}h` });
    now += Math.round(roll(apart * 60)) * 60;
    await post(`/${id}/move`, { to: now });
    const stop = pips * (1 + roll(3) / 2);
    const { filled } = await post(`/${id}/orders`, {
      place: "market",
      side: roll(2) ? "buy" : "sell",
      risk_percent: 1,
      stop_loss: { pips: stop },
      target: { r: 1.5 + roll(4) / 2 },
    });
    assert.equal(filled.length, 1);
    if (roll(5) === 0) {
      await post(`/${id}/move`, { step: "4h", jump: true });
      const { account } = await (await fetch(`${app.url}/api/sessions/${id}/account`)).json();
      if (account.positions.length) await post(`/${id}/orders`, { close: "all" });
    } else {
      for (let open = 1; open; ) open = (await post(`/${id}/move`, { step: "W", jump: true })).account.positions.length;
    }
  }
  const { trades } = await (await fetch(`${app.url}/api/sessions/${id}/results`)).json();
  const tags = [["breakout"], ["pullback"], ["news", "early entry"], [], ["range"]];
  for (const t of trades) {
    const reply = await fetch(`${app.url}/api/sessions/${id}/notes/${t.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ note: t.id % 4 ? "" : `Note of trade ${t.id}: waited for the <close>`, tags: tags[roll(5)] }),
    });
    assert.ok(reply.ok);
  }
  return id;
}
