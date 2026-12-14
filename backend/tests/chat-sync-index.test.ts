import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const schema = readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
const messageModel = schema.match(/model Message \{[\s\S]*?\n\}/)?.[0] ?? "";

describe("chat sync index", () => {
  it("indexes a device's envelopes per conversation in cursor order", () => {
    assert.match(messageModel, /@@index\(\[conversationId, recipientDeviceId, createdAt, id\]\)/);
  });

  it("ships the matching additive SQL for hand-managed databases", () => {
    const sql = readFileSync(
      new URL("../prisma/migrations/20261215120000_chat_sync_index/migration.sql", import.meta.url),
      "utf8",
    );
    assert.match(sql, /CREATE INDEX IF NOT EXISTS "Message_conversationId_recipientDeviceId_createdAt_id_idx"/);
    assert.doesNotMatch(sql, /DROP|ALTER TABLE|DELETE/i);
  });
});
