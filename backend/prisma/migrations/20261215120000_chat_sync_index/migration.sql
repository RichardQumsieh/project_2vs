-- Chat speed: each sync reads one device's envelopes in a conversation in (createdAt, id) order.
-- Additive only, no data change. The backend container applies the schema on start with
-- npx prisma db push; run this SQL instead if you manage the database directly.

CREATE INDEX IF NOT EXISTS "Message_conversationId_recipientDeviceId_createdAt_id_idx"
  ON "Message"("conversationId", "recipientDeviceId", "createdAt", "id");
