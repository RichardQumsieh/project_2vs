/**
 * On-device search over end-to-end encrypted person-to-person chats.
 *
 * Privacy model:
 * - Person-to-person messages are E2EE; the server never sees plaintext and cannot search them.
 * - Decrypted messages live locally in SQLCipher (sophia-chat.db, key in SecureStore).
 * - This module builds a fast, in-memory-only normalized index over those decrypted messages
 *   while the vault is unlocked. Nothing is ever written to a plaintext file, and the index is
 *   wiped immediately on sign-out or vault lock via clearLocalSearchIndex().
 */

import { foldThread, isExtrasPlaintext } from "../../frontend/lib/chat-extras";
import type { LocalMessage } from "../../frontend/lib/crypto/types";
import { listAllLocalMessages } from "../../frontend/lib/idb.native";
import { isUnlocked } from "../../frontend/lib/session";
import type { Conversation } from "./api";
import { chatLabel } from "./sophia-client-tools";
import { messagePreviewText } from "../../frontend/lib/chat-payload";
import {
  buildSearchSnippet,
  matchesSearchTokens,
  normalizeSearchText,
  tokenizeSearchQuery,
} from "./search-text";

export type IndexedMessage = {
  id: string;
  conversationId: string;
  createdAt: string;
  fromMe: boolean;
  senderUserId?: string;
  text: string;
  normalized: string;
};

export type LocalMessageHit = {
  messageId: string;
  conversationId: string;
  conversationName: string;
  createdAt: string;
  fromMe: boolean;
  senderUserId?: string;
  snippet: string;
};

export type LocalChatHit = {
  conversation: Conversation;
  name: string;
  subtitle: string;
};

let indexByConversation: Map<string, IndexedMessage[]> | null = null;
let indexBuiltAt = 0;
const INDEX_TTL_MS = 15_000;

export function clearLocalSearchIndex(): void {
  indexByConversation = null;
  indexBuiltAt = 0;
}

export function invalidateLocalSearchConversation(conversationId: string): void {
  if (!indexByConversation) return;
  indexByConversation.delete(conversationId);
  indexBuiltAt = 0;
}

function buildEntriesForMessages(raw: readonly LocalMessage[]): IndexedMessage[] {
  const byLogical = new Map<string, LocalMessage>();
  for (const msg of raw) {
    const logicalId = msg.logicalMessageId ?? msg.id;
    const prev = byLogical.get(logicalId);
    if (!prev || msg.id === logicalId) byLogical.set(logicalId, msg);
  }
  const ordered = [...byLogical.values()].sort((a, b) =>
    a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt),
  );
  const folded = foldThread(ordered);
  const entries: IndexedMessage[] = [];
  for (const msg of folded.visible) {
    if (isExtrasPlaintext(msg.plaintext)) continue;
    const text = messagePreviewText(msg.plaintext).trim();
    if (!text) continue;
    const normalized = normalizeSearchText(text);
    if (!normalized) continue;
    entries.push({
      id: msg.id,
      conversationId: msg.conversationId,
      createdAt: msg.createdAt,
      fromMe: msg.fromMe,
      senderUserId: msg.senderUserId,
      text,
      normalized,
    });
  }
  return entries;
}

/** Pure helper for unit testing without SQLCipher. */
export function buildLocalSearchIndexFromMessages(messages: readonly LocalMessage[]): Map<string, IndexedMessage[]> {
  const grouped = new Map<string, LocalMessage[]>();
  for (const msg of messages) {
    const list = grouped.get(msg.conversationId);
    if (list) list.push(msg);
    else grouped.set(msg.conversationId, [msg]);
  }
  const result = new Map<string, IndexedMessage[]>();
  for (const [convId, list] of grouped) {
    result.set(convId, buildEntriesForMessages(list));
  }
  return result;
}

async function ensureIndex(): Promise<Map<string, IndexedMessage[]>> {
  if (!isUnlocked()) {
    clearLocalSearchIndex();
    return new Map();
  }
  const now = Date.now();
  if (indexByConversation && now - indexBuiltAt < INDEX_TTL_MS) {
    return indexByConversation;
  }
  const all = await listAllLocalMessages();
  indexByConversation = buildLocalSearchIndexFromMessages(all);
  indexBuiltAt = now;
  return indexByConversation;
}

/** Searches person-to-person conversations by display name, group title, or @username. */
export function searchConversationsByName(
  conversations: readonly Conversation[],
  query: string,
  limit = 15,
): LocalChatHit[] {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return [];
  const hits: LocalChatHit[] = [];
  for (const conversation of conversations) {
    const name = chatLabel(conversation);
    const haystack = normalizeSearchText(
      [name, conversation.title, conversation.peer?.displayName, conversation.peer?.username]
        .filter(Boolean)
        .join(" "),
    );
    if (matchesSearchTokens(haystack, tokens)) {
      hits.push({
        conversation,
        name,
        subtitle:
          conversation.type === "GROUP"
            ? (conversation.members?.length ? `${conversation.members.length} members` : "Group")
            : conversation.peer?.username
              ? `@${conversation.peer.username}`
              : "",
      });
      if (hits.length >= limit) break;
    }
  }
  return hits;
}

/** Searches all locally decrypted person-to-person messages on the device. */
export async function searchAllLocalMessages(
  conversations: readonly Conversation[],
  query: string,
  limit = 30,
): Promise<LocalMessageHit[]> {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0 || !isUnlocked()) return [];
  const index = await ensureIndex();
  const convMap = new Map(conversations.map((c) => [c.id, chatLabel(c)]));
  const hits: LocalMessageHit[] = [];
  for (const [convId, entries] of index) {
    const convName = convMap.get(convId);
    if (!convName) continue;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i]!;
      if (matchesSearchTokens(entry.normalized, tokens)) {
        hits.push({
          messageId: entry.id,
          conversationId: convId,
          conversationName: convName,
          createdAt: entry.createdAt,
          fromMe: entry.fromMe,
          senderUserId: entry.senderUserId,
          snippet: buildSearchSnippet(entry.text, query, 130),
        });
      }
    }
  }
  hits.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return hits.slice(0, limit);
}

/**
 * Searches ALL decrypted messages in one conversation (including older ones not yet paged into
 * the FlatList), returning matching message IDs sorted newest-first so up/down navigation works
 * across the entire local history.
 */
export async function searchSingleConversation(
  conversationId: string,
  query: string,
  loadedMessages?: readonly LocalMessage[],
): Promise<Array<{ messageId: string; createdAt: string; snippet: string }>> {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return [];

  let entries: IndexedMessage[];
  if (isUnlocked()) {
    const index = await ensureIndex();
    const fromDb = index.get(conversationId) ?? [];
    if (loadedMessages && loadedMessages.length > 0) {
      const fromLoaded = buildEntriesForMessages(loadedMessages);
      const merged = new Map<string, IndexedMessage>();
      for (const e of fromDb) merged.set(e.id, e);
      for (const e of fromLoaded) merged.set(e.id, e);
      entries = [...merged.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } else {
      entries = fromDb;
    }
  } else if (loadedMessages) {
    entries = buildEntriesForMessages(loadedMessages);
  } else {
    return [];
  }

  const hits: Array<{ messageId: string; createdAt: string; snippet: string }> = [];
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (matchesSearchTokens(entry.normalized, tokens)) {
      hits.push({
        messageId: entry.id,
        createdAt: entry.createdAt,
        snippet: buildSearchSnippet(entry.text, query, 120),
      });
    }
  }
  return hits;
}
