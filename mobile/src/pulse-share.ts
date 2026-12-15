import { api, type Conversation } from "./api";
import { encryptOutgoing, isUnlocked, storeSentMessage } from "../../frontend/lib/session";

/** Direct chats can receive a shared Pulse story (group chats use a different encryption path). */
export function shareableChats(conversations: Conversation[]): Conversation[] {
  return conversations
    .filter((c) => c.type === "DIRECT" && c.peer)
    .sort((a, b) => Date.parse(b.lastMessageAt ?? b.updatedAt) - Date.parse(a.lastMessageAt ?? a.updatedAt));
}

/** Sends the story as a normal end-to-end encrypted text message. */
export async function sendStoryToChat(conversationId: string, plaintext: string) {
  if (!isUnlocked()) throw new Error("locked");
  const payload = await encryptOutgoing(conversationId, plaintext);
  const result = await api.sendMessage(conversationId, payload);
  await storeSentMessage({ id: result.logicalMessageId, conversationId, plaintext, createdAt: result.createdAt });
}
