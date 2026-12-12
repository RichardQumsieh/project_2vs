-- Getting to know you: what Sophia learned by asking, and where the interview is.
-- Additive only. The backend container applies the schema on start with npx prisma db push.

CREATE TABLE IF NOT EXISTS "SophiaProfileFact" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "valueCiphertext" TEXT NOT NULL,
    "questionCiphertext" TEXT,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.7,
    "source" TEXT NOT NULL DEFAULT 'interview',
    "share" TEXT NOT NULL DEFAULT 'private',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SophiaProfileFact_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SophiaProfileFact_userId_key_key" ON "SophiaProfileFact"("userId", "key");
CREATE INDEX IF NOT EXISTS "SophiaProfileFact_userId_updatedAt_idx" ON "SophiaProfileFact"("userId", "updatedAt");
DO $$ BEGIN
    ALTER TABLE "SophiaProfileFact" ADD CONSTRAINT "SophiaProfileFact_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "SophiaInterviewState" (
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "asked" INTEGER NOT NULL DEFAULT 0,
    "answered" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "skippedJson" TEXT NOT NULL DEFAULT '{}',
    "lastQuestionKey" TEXT,
    "lastQuestionCiphertext" TEXT,
    "lastAskedAt" TIMESTAMP(3),
    "snoozeUntil" TIMESTAMP(3),
    "firstRunDoneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SophiaInterviewState_pkey" PRIMARY KEY ("userId")
);
DO $$ BEGIN
    ALTER TABLE "SophiaInterviewState" ADD CONSTRAINT "SophiaInterviewState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
