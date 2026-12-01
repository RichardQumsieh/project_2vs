import assert from "node:assert/strict";
import test from "node:test";
import { isStoredInvite } from "../src/call-invite.js";

const validInvite = {
  callId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  conversationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  senderId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  mode: "video",
  scope: "group",
};

test("accepts a valid stored group invite", () => {
  assert.equal(isStoredInvite(validInvite), true);
});

test("rejects invalid call IDs", () => {
  assert.equal(
    isStoredInvite({ ...validInvite, callId: "invalid" }),
    false,
  );
});

test("rejects invalid conversation IDs", () => {
  assert.equal(
    isStoredInvite({ ...validInvite, conversationId: "invalid" }),
    false,
  );
});

test("rejects invalid sender IDs", () => {
  assert.equal(
    isStoredInvite({ ...validInvite, senderId: "invalid" }),
    false,
  );
});

test("rejects malformed SDP offers", () => {
  assert.equal(
    isStoredInvite({
      ...validInvite,
      offer: { type: "answer", sdp: "test" },
    }),
    false,
  );
});