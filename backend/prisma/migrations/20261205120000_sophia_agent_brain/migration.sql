-- Sophia agent brain: persistent conversations, generated media and the studio scene.
-- Apply with `npx prisma db push` from backend/, or run this SQL if you manage the database directly.

CREATE TABLE IF NOT EXISTS "SophiaConversation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "titleCiphertext" TEXT NOT NULL,
    "summaryCiphertext" TEXT,
    "summarizedSeq" INTEGER NOT NULL DEFAULT 0,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SophiaConversation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SophiaConversation_userId_updatedAt_idx" ON "SophiaConversation"("userId", "updatedAt");

CREATE TABLE IF NOT EXISTS "SophiaMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "role" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SophiaMessage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SophiaMessage_conversationId_seq_key" ON "SophiaMessage"("conversationId", "seq");
CREATE INDEX IF NOT EXISTS "SophiaMessage_userId_createdAt_idx" ON "SophiaMessage"("userId", "createdAt");

CREATE TABLE IF NOT EXISTS "SophiaMedia" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "promptCiphertext" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "providerRequestId" TEXT,
    "mime" TEXT,
    "bytes" INTEGER,
    "durationSeconds" INTEGER,
    "error" TEXT,
    "saved" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SophiaMedia_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SophiaMedia_userId_createdAt_idx" ON "SophiaMedia"("userId", "createdAt");

CREATE TABLE IF NOT EXISTS "SophiaStudioState" (
    "userId" TEXT NOT NULL,
    "scene" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SophiaStudioState_pkey" PRIMARY KEY ("userId")
);

DO $$ BEGIN
  ALTER TABLE "SophiaConversation" ADD CONSTRAINT "SophiaConversation_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "SophiaMessage" ADD CONSTRAINT "SophiaMessage_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "SophiaConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "SophiaMedia" ADD CONSTRAINT "SophiaMedia_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "SophiaStudioState" ADD CONSTRAINT "SophiaStudioState_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
