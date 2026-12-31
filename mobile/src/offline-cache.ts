/**
 * Offline read-through cache for Sophia's conversation list, recent chats,
 * and the My Files library so users can read recent content quietly while offline.
 */
import { deleteJsonCache, readJsonCache, writeJsonCache } from "./local-cache";
import type { SophiaConversationSummary, SophiaHistoryLine } from "./sophia-agent-api";
import type { LibraryItem } from "./sophia-library-api";

const CONVERSATIONS_KEY = "sophia_conversations_v1";
const RECENT_CHATS_INDEX_KEY = "sophia_recent_chats_index_v1";
const MY_FILES_KEY = "sophia_my_files_v1";
const MAX_CACHED_CHATS = 10;

export type CachedSophiaChat = {
  conversation: SophiaConversationSummary;
  messages: SophiaHistoryLine[];
  savedAt: number;
};

export async function saveSophiaConversationsCache(conversations: SophiaConversationSummary[]): Promise<void> {
  await writeJsonCache(CONVERSATIONS_KEY, { savedAt: Date.now(), conversations: conversations.slice(0, 50) });
}

export async function loadSophiaConversationsCache(): Promise<SophiaConversationSummary[] | null> {
  const data = await readJsonCache<{ savedAt: number; conversations: SophiaConversationSummary[] }>(CONVERSATIONS_KEY);
  return Array.isArray(data?.conversations) ? data.conversations : null;
}

export async function saveSophiaChatCache(conversation: SophiaConversationSummary, messages: SophiaHistoryLine[]): Promise<void> {
  const entry: CachedSophiaChat = {
    conversation,
    messages: messages.slice(-120),
    savedAt: Date.now(),
  };
  await writeJsonCache(`sophia_chat_${conversation.id}`, entry);
  const index = (await readJsonCache<string[]>(RECENT_CHATS_INDEX_KEY)) ?? [];
  const next = [conversation.id, ...index.filter((id) => id !== conversation.id)];
  const pruned = next.slice(MAX_CACHED_CHATS);
  await writeJsonCache(RECENT_CHATS_INDEX_KEY, next.slice(0, MAX_CACHED_CHATS));
  for (const oldId of pruned) {
    await deleteJsonCache(`sophia_chat_${oldId}`);
  }
}

export async function loadSophiaChatCache(conversationId: string): Promise<CachedSophiaChat | null> {
  const data = await readJsonCache<CachedSophiaChat>(`sophia_chat_${conversationId}`);
  if (!data || !Array.isArray(data.messages)) return null;
  return data;
}

export async function saveMyFilesCache(items: LibraryItem[]): Promise<void> {
  await writeJsonCache(MY_FILES_KEY, { savedAt: Date.now(), items: items.slice(0, 120) });
}

export async function loadMyFilesCache(): Promise<LibraryItem[] | null> {
  const data = await readJsonCache<{ savedAt: number; items: LibraryItem[] }>(MY_FILES_KEY);
  return Array.isArray(data?.items) ? data.items : null;
}
