/**
 * Chat drafts (pure part, unit tested): the unsent text of each chat, kept on this phone only.
 */
export type DraftEntry = { text: string; updatedAt: string };
export type DraftMap = Record<string, DraftEntry>;

export const DRAFT_MAX_CHARS = 8000;
export const DRAFT_MAX_CHATS = 200;

/** Sets or clears one chat's draft. Whitespace-only text clears it. Keeps the newest chats. */
export function withDraft(map: DraftMap, conversationId: string, text: string, now: Date): DraftMap {
  const next: DraftMap = { ...map };
  if (!text.trim()) {
    delete next[conversationId];
    return next;
  }
  next[conversationId] = { text: text.slice(0, DRAFT_MAX_CHARS), updatedAt: now.toISOString() };
  const ids = Object.keys(next);
  if (ids.length > DRAFT_MAX_CHATS) {
    ids.sort((a, b) => next[b]!.updatedAt.localeCompare(next[a]!.updatedAt));
    for (const id of ids.slice(DRAFT_MAX_CHATS)) delete next[id];
  }
  return next;
}

/** One line for the Inbox row: whitespace collapsed, cut at 90 characters. */
export function draftPreview(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 90 ? line.slice(0, 89).trimEnd() + "…" : line;
}

export function parseDrafts(raw: string | null): DraftMap {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const out: DraftMap = {};
    for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry && typeof entry === "object" && typeof (entry as DraftEntry).text === "string" && typeof (entry as DraftEntry).updatedAt === "string") {
        out[id] = { text: (entry as DraftEntry).text.slice(0, DRAFT_MAX_CHARS), updatedAt: (entry as DraftEntry).updatedAt };
      }
    }
    return out;
  } catch {
    return {};
  }
}
