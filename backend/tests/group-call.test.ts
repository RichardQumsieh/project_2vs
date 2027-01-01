import assert from "node:assert/strict";
import test from "node:test";
import {
  assertGroupMediaRoute,
  createGroupCall,
  joinGroupCall,
  leaveGroupCall,
  shouldCreateGroupOffer,
  removeGroupCallParticipant,
  ringingIds,
} from "../src/group-call.js";

const caller = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
const cara = "33333333-3333-4333-8333-333333333333";

test("group call membership stays inside the conversation", () => {
  const created = createGroupCall({
    conversationId: "cc1bebdc-bf72-47fd-a15b-4c357d01b220",
    callerId: caller,
    mode: "video",
    memberIds: [caller, bob, cara],
  });
  assert.deepEqual(created.joinedIds, [caller]);
  assert.equal(created.status, "ringing");

  const joined = joinGroupCall(created, bob);
  assert.equal(joined.status, "active");
  assert.equal(joined.joinedIds.includes(bob), true);
  assert.throws(() => joinGroupCall(created, "44444444-4444-4444-8444-444444444444"), /not a participant/);

  assert.doesNotThrow(() => assertGroupMediaRoute(joined, caller, bob));
  assert.throws(() => assertGroupMediaRoute(joined, caller, cara), /Join the call/);
  assert.throws(() => assertGroupMediaRoute(joined, caller, caller), /yourself/);

  // Declining keeps cara eligible, so she can join later while the call lives.
  const afterLeave = leaveGroupCall(joined, cara);
  assert.equal(afterLeave.ended, false);
  assert.equal(afterLeave.state?.participantIds.includes(cara), true);
  assert.deepEqual(afterLeave.state?.declinedIds, [cara]);
  assert.equal(joinGroupCall(afterLeave.state!, cara).joinedIds.includes(cara), true);
  // Bob leaves: the call has started, so it stays open for the caller alone and others can rejoin.
  const afterBob = leaveGroupCall(afterLeave.state!, bob);
  assert.equal(afterBob.ended, false);
  assert.deepEqual(afterBob.state?.joinedIds, [caller]);
  // The last person leaving ends it.
  const ended = leaveGroupCall(afterBob.state!, caller);
  assert.equal(ended.ended, true);
  assert.equal(ended.state, null);
});

test("group call promotes a remaining participant when the caller leaves", () => {
  const created = createGroupCall({
    conversationId: "cc1bebdc-bf72-47fd-a15b-4c357d01b220",
    callerId: caller,
    mode: "video",
    memberIds: [caller, bob, cara],
  });

  const joined = joinGroupCall(created, bob);
  const result = leaveGroupCall(joined, caller);

  assert.equal(result.ended, false);
  assert.ok(result.state);
  assert.equal(result.state?.callerId, bob);
  assert.equal(result.state?.participantIds.includes(bob), true);
  assert.equal(result.state?.participantIds.includes(caller), true);
  assert.equal(joinGroupCall(result.state!, caller).joinedIds.includes(caller), true);
  assert.equal(result.state?.joinedIds.includes(caller), false);
  assert.equal(result.state?.status, "ringing");
});

test("mesh offers are created by exactly one side of each pair", () => {
  assert.equal(shouldCreateGroupOffer(bob, caller), false);
  assert.equal(shouldCreateGroupOffer(caller, bob), true);
  assert.equal(shouldCreateGroupOffer(caller, caller), false);
});

test("group calls reject rooms outside the supported size", () => {
  assert.throws(() => createGroupCall({
    conversationId: "cc1bebdc-bf72-47fd-a15b-4c357d01b220",
    callerId: caller,
    mode: "audio",
    memberIds: [caller],
  }), /2 to 8/);
});

const dan = "55555555-5555-4555-8555-555555555555";
const conversationId = "cc1bebdc-bf72-47fd-a15b-4c357d01b220";

test("group calls allow up to 8 people and reject 9", () => {
  const eight = Array.from({ length: 8 }, (_, i) => `aaaaaaaa-aaaa-4aaa-8aaa-00000000000${i}`);
  assert.equal(createGroupCall({ conversationId, callerId: eight[0]!, mode: "audio", memberIds: eight }).participantIds.length, 8);
  const nine = [...eight, "aaaaaaaa-aaaa-4aaa-8aaa-000000000009"];
  assert.throws(() => createGroupCall({ conversationId, callerId: nine[0]!, mode: "video", memberIds: nine }), /2 to 8/);
});

test("a call nobody answers ends once everyone declined", () => {
  const created = createGroupCall({ conversationId, callerId: caller, mode: "audio", memberIds: [caller, bob, cara] });
  assert.deepEqual(ringingIds(created), [bob, cara]);
  const bobNo = leaveGroupCall(created, bob);
  assert.equal(bobNo.ended, false);
  const allNo = leaveGroupCall(bobNo.state!, cara);
  assert.equal(allNo.ended, true);
});

test("a member removed from the group is taken out of the call and cannot rejoin", () => {
  const created = createGroupCall({ conversationId, callerId: caller, mode: "video", memberIds: [caller, bob, cara] });
  const joined = joinGroupCall(joinGroupCall(created, bob), cara);
  const removed = removeGroupCallParticipant(joined, cara);
  assert.equal(removed.ended, false);
  assert.equal(removed.state?.participantIds.includes(cara), false);
  assert.equal(removed.state?.joinedIds.includes(cara), false);
  assert.throws(() => joinGroupCall(removed.state!, cara), /not a participant/);
  assert.throws(() => assertGroupMediaRoute(removed.state!, cara, bob), /not a participant/);
});

test("someone added to the group after the call began can join if there is room", () => {
  const created = createGroupCall({ conversationId, callerId: caller, mode: "audio", memberIds: [caller, bob] });
  assert.throws(() => joinGroupCall(created, dan), /not a participant/);
  const joined = joinGroupCall(created, dan, true);
  assert.equal(joined.participantIds.includes(dan), true);
  assert.equal(joined.status, "active");
});

import { groupCallHeartbeatTimeoutMs } from "../src/group-call.js";

test("group-call heartbeat timeout tolerates Android background timer throttling (~90s)", () => {
  assert.equal(groupCallHeartbeatTimeoutMs, 90_000);
});
