import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  channelForDevice,
  planNotifications,
  type RecipientSnapshot,
} from "../src/notifications-policy.js";
import { expoMessage } from "../src/push-delivery.js";

const now = new Date("2026-12-26T12:00:00.000Z");
const conversationId = "11111111-1111-4111-8111-111111111111";

function recipient(devices: RecipientSnapshot["devices"]): RecipientSnapshot {
  return {
    userId: "user-b",
    hidePreviews: true,
    badgeCount: 0,
    muteExists: false,
    mutedUntil: null,
    openConversationId: null,
    openUntil: null,
    foregroundUntil: null,
    devices,
  };
}

describe("Sophia chime channels", () => {
  it("keeps the old channel for devices that never reported the new ones", () => {
    assert.equal(channelForDevice({ platform: "android" }, "message"), "messages");
    assert.equal(channelForDevice({ platform: "android", channels: [] }, "message"), "messages");
    assert.equal(channelForDevice({ platform: "ios", channels: ["messages_v2"] }, "message"), "messages");
  });

  it("uses messages_v2 and ai_v2 on Android devices that created them", () => {
    const device = { platform: "android" as const, channels: ["messages_v2", "ai_v2"] };
    assert.equal(channelForDevice(device, "message"), "messages_v2");
    assert.equal(channelForDevice(device, "message", "music"), "messages_v2");
    assert.equal(channelForDevice(device, "message", "ai"), "ai_v2");
    assert.equal(channelForDevice({ platform: "android", channels: ["ai_v2"] }, "message", "ai"), "ai_v2");
    assert.equal(channelForDevice({ platform: "android", channels: ["ai_v2"] }, "message"), "messages");
  });

  it("never moves calls off the calls channel", () => {
    assert.equal(channelForDevice({ platform: "android", channels: ["messages_v2", "ai_v2"] }, "call"), "calls");
  });

  it("plans per device, so one account can mix old and new installs", () => {
    const plan = planNotifications({
      recipients: [recipient([
        { platform: "android", token: "ExponentPushToken[new]", channels: ["messages_v2", "ai_v2"] },
        { platform: "android", token: "ExponentPushToken[old]" },
        { platform: "ios", token: "ExponentPushToken[ios]", channels: ["messages_v2", "ai_v2"] },
      ])],
      senderUserId: "user-a",
      conversationId,
      now,
      kind: "message",
    });
    assert.deepEqual(plan.deliveries.map((d) => d.channelId), ["messages_v2", "messages", "messages"]);
    const [fresh, old, ios] = plan.deliveries.map(expoMessage);
    assert.equal(fresh.channelId, "messages_v2");
    assert.equal(fresh.categoryId, "message");
    assert.equal(old.sound, undefined);
    assert.equal(ios.sound, "sophia_chime.wav");
  });

  it("leaves call pushes without the chime", () => {
    const plan = planNotifications({
      recipients: [recipient([{ platform: "ios", token: "ExponentPushToken[ios]", channels: ["messages_v2"] }])],
      senderUserId: "user-a",
      conversationId,
      now,
      kind: "call",
      call: { callId: "call-1", mode: "audio", scope: "direct" },
    });
    assert.equal(plan.deliveries[0].channelId, "calls");
    assert.equal(expoMessage(plan.deliveries[0]).sound, undefined);
  });
});
