import { applyRoomMessage, newRoomId, type DealRoom, type RoomMessage } from "../../frontend/lib/agents/deal-room";
import type { LivingKv } from "./living-store";

/** Deal rooms as this phone sees them, folded from PM1ROOM chat messages, kept in encrypted SQLite. */

export const ROOMS_KEY = "agent:rooms:v1";
export const AGENT_ID_KEY = "agent:id:v1";
const MAX_ROOMS = 60;

const listeners = new Set<() => void>();
export function subscribeRooms(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function changed() {
  for (const listener of listeners) {
    try { listener(); } catch { /* keep going */ }
  }
}

let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

export async function loadRooms(kv: LivingKv): Promise<Record<string, DealRoom>> {
  try {
    const raw = await kv.get(ROOMS_KEY);
    const value = raw ? JSON.parse(raw) as unknown : {};
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, DealRoom> : {};
  } catch {
    return {};
  }
}

async function saveRooms(kv: LivingKv, rooms: Record<string, DealRoom>) {
  const list = Object.values(rooms).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_ROOMS);
  await kv.set(ROOMS_KEY, JSON.stringify(Object.fromEntries(list.map((room) => [room.id, room]))));
}

export async function listRooms(kv: LivingKv) {
  return Object.values(await loadRooms(kv)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getRoom(kv: LivingKv, roomId: string) {
  return (await loadRooms(kv))[roomId] ?? null;
}

export function ingestRoomMessage(kv: LivingKv, conversationId: string, message: RoomMessage) {
  return serial(async () => {
    const rooms = await loadRooms(kv);
    const before = rooms[message.room] ?? null;
    const result = applyRoomMessage(before, conversationId, message);
    if (!result.ok) return { room: before, error: result.error };
    if (result.duplicate) return { room: result.room };
    rooms[result.room.id] = result.room;
    await saveRooms(kv, rooms);
    changed();
    return { room: result.room };
  });
}

export function removeRoom(kv: LivingKv, roomId: string) {
  return serial(async () => {
    const rooms = await loadRooms(kv);
    delete rooms[roomId];
    await saveRooms(kv, rooms);
    changed();
  });
}

/**
 * This phone's agent id in rooms: the signed-in user id when it fits the protocol's id format, so
 * one person's devices act as one agent; otherwise a random id kept on this phone.
 */
export async function roomAgentId(kv: LivingKv, userId: string | null) {
  if (userId && /^[A-Za-z0-9_-]{4,64}$/.test(userId)) return userId;
  const saved = await kv.get(AGENT_ID_KEY).catch(() => null);
  if (saved) return saved;
  const fresh = newRoomId(Math.random, "a_");
  await kv.set(AGENT_ID_KEY, fresh);
  return fresh;
}

export function newMessageId() {
  return newRoomId(Math.random, "rm_");
}
