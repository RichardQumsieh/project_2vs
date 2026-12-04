-- Sophia memory is per user and encrypted at rest.
-- Apply with `npx prisma db push` from backend/, or run this SQL if you manage the database directly.

CREATE TABLE IF NOT EXISTS "SophiaMemory" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SophiaMemory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SophiaMemory_userId_createdAt_idx" ON "SophiaMemory"("userId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "SophiaMemory"
    ADD CONSTRAINT "SophiaMemory_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
