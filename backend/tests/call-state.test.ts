
import assert from "node:assert/strict";
import test from "node:test";
import { parseCallState } from "../src/call-state.js";

const conversationId = "cc1bebdc-bf72-47fd-a15b-4c357d01b220";
const caller = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
const cara = "33333333-3333-4333-8333-333333333333";

test("call state validation", async (t) => {
  await t.test("accepts valid direct calls", () => {
    assert.ok(parseCallState({
      conversationId,
      callerId: caller,
      calleeId: bob,
      status: "ringing",
    }));
  });

  await t.test("accepts valid group calls", () => {
    assert.ok(parseCallState({
      kind: "group",
      conversationId,
      callerId: caller,
      mode: "video",
      participantIds: [caller, bob, cara],
      joinedIds: [caller, bob],
      status: "active",
    }));
  });

  await t.test("rejects unknown call types", () => {
    assert.equal(parseCallState({
      kind: "unknown",
      conversationId,
      callerId: caller,
      calleeId: bob,
      status: "ringing",
    }), null);
  });

  await t.test("rejects malformed UUIDs", () => {
    assert.equal(parseCallState({
      conversationId: "invalid",
      callerId: caller,
      calleeId: bob,
      status: "ringing",
    }), null);
  });

  await t.test("rejects unexpected direct-call properties", () => {
    assert.equal(parseCallState({
      conversationId,
      callerId: caller,
      calleeId: bob,
      status: "ringing",
      unexpected: true,
    }), null);
  });

  await t.test("rejects duplicate group participants", () => {
    assert.equal(parseCallState({
      kind: "group",
      conversationId,
      callerId: caller,
      mode: "video",
      participantIds: [caller, bob, bob],
      joinedIds: [caller],
      status: "ringing",
    }), null);
  });
});
