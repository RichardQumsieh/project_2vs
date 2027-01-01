import { prisma } from "./db.js";

/**
 * Privacy opt-out for Sophia's memory. Defaults to on (current behaviour).
 * If the column is missing (db push not run yet) memory stays on, as before.
 */
export async function isMemoryEnabled(userId: string, db: typeof prisma = prisma): Promise<boolean> {
  try {
    const row = await db.sophiaAgentPreference.findUnique({ where: { userId }, select: { memoryEnabled: true } });
    return row?.memoryEnabled ?? true;
  } catch {
    return true;
  }
}

export async function setMemoryEnabled(userId: string, enabled: boolean, db: typeof prisma = prisma) {
  await db.sophiaAgentPreference.upsert({
    where: { userId },
    create: { userId, memoryEnabled: enabled },
    update: { memoryEnabled: enabled },
  });
  return enabled;
}
