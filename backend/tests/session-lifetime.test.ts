import assert from "node:assert/strict";
import test from "node:test";
import {
  SESSION_JWT_EXPIRATION,
  SESSION_LIFETIME_DAYS,
  SESSION_LIFETIME_MS,
  SESSION_LIFETIME_SECONDS,
} from "../src/session-lifetime.js";

test("signed-in sessions persist until sign-out or revocation", async (t) => {
  await t.test("the session outlives the old 7-day forced re-login", () => {
    assert.ok(SESSION_LIFETIME_DAYS > 7);
    assert.equal(SESSION_LIFETIME_DAYS, 90);
  });

  await t.test("cookie, database row and token all use the same lifetime", () => {
    assert.equal(SESSION_LIFETIME_MS, SESSION_LIFETIME_SECONDS * 1000);
    assert.equal(SESSION_JWT_EXPIRATION, `${SESSION_LIFETIME_DAYS}d`);
    assert.equal(SESSION_LIFETIME_SECONDS, SESSION_LIFETIME_DAYS * 86_400);
  });
});
