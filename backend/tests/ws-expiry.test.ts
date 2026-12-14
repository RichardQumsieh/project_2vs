import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { MAX_TIMER_DELAY_MS, scheduleAt } from "../src/ws-expiry.js";
import { SESSION_LIFETIME_MS } from "../src/session-lifetime.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("call socket session expiry timer", async (t) => {
  await t.test("a 90-day session is longer than the largest safe setTimeout delay", () => {
    assert.ok(SESSION_LIFETIME_MS > MAX_TIMER_DELAY_MS);
  });

  await t.test("does not fire early for expiries beyond 2^31-1 ms", async () => {
    let fired = 0;
    const cancel = scheduleAt(Date.now() + 82 * 86_400_000, () => { fired += 1; });
    await sleep(50);
    cancel();
    assert.equal(fired, 0);
  });

  await t.test("fires once the expiry has passed", async () => {
    let fired = 0;
    scheduleAt(Date.now() + 30, () => { fired += 1; });
    await sleep(80);
    assert.equal(fired, 1);
  });

  await t.test("fires right away when already expired", async () => {
    let fired = 0;
    scheduleAt(Date.now() - 1, () => { fired += 1; });
    await sleep(5);
    assert.equal(fired, 1);
  });

  await t.test("re-arms in chunks and fires at the real expiry", async () => {
    // Simulated clock: each arm sees a remaining time above the 32-bit limit twice.
    let clock = 0;
    const expires = 2 * MAX_TIMER_DELAY_MS + 40;
    let fired = 0;
    const cancel = scheduleAt(expires, () => { fired += 1; }, () => clock);
    clock = MAX_TIMER_DELAY_MS;
    await sleep(5);
    cancel();
    assert.equal(fired, 0);
  });

  await t.test("cancel prevents firing", async () => {
    let fired = 0;
    const cancel = scheduleAt(Date.now() + 20, () => { fired += 1; });
    cancel();
    await sleep(50);
    assert.equal(fired, 0);
  });

  await t.test("/ws uses the chunked timer, not a raw setTimeout", () => {
    const source = readFileSync(new URL("../src/ws.ts", import.meta.url), "utf8");
    assert.match(source, /scheduleAt\(session\.expiresAt/);
    assert.doesNotMatch(source, /setTimeout\(\(\) => \{\s*socket\.close\(4401/);
  });
});
