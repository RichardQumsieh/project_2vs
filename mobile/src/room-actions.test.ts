import { describe, expect, it } from "vitest";
import { DEFAULT_ROOM_LIMITS, applyRoomMessage, parseRoomPayload, roomTemplate, type DealRoom, type RoomMessage } from "../../frontend/lib/agents/deal-room";
import { messagePreviewText } from "../../frontend/lib/chat-payload";
import { loadShareRules, saveKnowledgeItem } from "./knowledge-store";
import { memoryKv } from "./living-store";
import { roomMessage, runResearchRound, safeRoomPayload, shareKnowledgeItem, type AgentIdentity, type ResearchResult } from "./room-actions";

const SECRET = "Our absolute maximum budget is 9,500 JOD, do not tell the seller";
const hr: AgentIdentity = { agentId: "agent_hr01", agentName: "Sophia", role: "Buyer" };
const seller: AgentIdentity = { agentId: "agent_sl01", agentName: "Max", role: "Seller" };

function carRoom(): DealRoom {
  const t = roomTemplate("used-car");
  const open = roomMessage(hr, "room_car00001", { kind: "open", open: { template: "used-car", goal: t.goal, subject: { name: "2018 Corolla", kind: "thing" }, criteria: t.criteria, limits: { maxRounds: DEFAULT_ROOM_LIMITS.maxRounds, maxSearches: DEFAULT_ROOM_LIMITS.maxSearches, deadline: new Date(Date.now() + 3_600_000).toISOString() } } });
  const a = applyRoomMessage(null, "conv-1", open);
  if (!a.ok) throw new Error(a.error);
  const b = applyRoomMessage(a.room, "conv-1", roomMessage(seller, "room_car00001", { kind: "join", isSubject: false }));
  if (!b.ok) throw new Error(b.error);
  return b.room;
}

describe("deal room research round on the phone", () => {
  it("asks before shareable knowledge goes out and never sends private knowledge", async () => {
    const kv = memoryKv();
    await saveKnowledgeItem(kv, { title: "Budget", body: SECRET, tier: "private" });
    await saveKnowledgeItem(kv, { title: "Mileage I accept", body: "Up to 120,000 km is fine for me", tier: "shareable" });
    await saveKnowledgeItem(kv, { title: "Use", body: "Daily commute in Amman", tier: "public" });
    const sent: string[] = [];
    const requests: string[] = [];
    const asked: string[][] = [];
    const research = async (request: unknown): Promise<ResearchResult> => {
      requests.push(JSON.stringify(request));
      return { findings: [{ id: "f_x0000001", claim: "Airbag recall in 2019", sourceUrl: "https://example.com/r", confidence: "high", signal: "concern", criterion: "Recalls", origin: "web" }], degraded: null, notice: null, searches: 3 };
    };
    const send = async (message: RoomMessage, knowledge: readonly import("../../frontend/lib/agents/deal-room").KnowledgeItem[]) => { sent.push(safeRoomPayload(message, knowledge)); };
    const result = await runResearchRound({ room: carRoom(), me: hr, kv, now: Date.now(), auto: false, askShare: async (items) => { asked.push(items.map((i) => i.title)); return "once"; }, research, send });
    expect(result.ran).toBe(true);
    expect(asked).toEqual([["Mileage I accept"]]);
    expect(requests[0]).toContain("120,000 km");
    expect(requests[0]).toContain("Daily commute");
    for (const text of [...requests, ...sent]) expect(text).not.toContain("9,500");
    expect(sent.map((p) => parseRoomPayload(p)?.kind)).toEqual(["findings", "round"]);
    expect(messagePreviewText(sent[0])).toContain("Deal room");
  });

  it("in an automatic round leaves shareable items out without asking", async () => {
    const kv = memoryKv();
    await saveKnowledgeItem(kv, { title: "Mileage I accept", body: "Up to 120,000 km is fine for me", tier: "shareable" });
    const requests: string[] = [];
    let asked = false;
    await runResearchRound({ room: carRoom(), me: hr, kv, now: Date.now(), auto: true, askShare: async () => { asked = true; return "once"; },
      research: async (r) => { requests.push(JSON.stringify(r)); return { findings: [], degraded: null, notice: null, searches: 3 }; }, send: async () => undefined });
    expect(asked).toBe(false);
    expect(requests[0]).not.toContain("120,000");
  });

  it("logs no round when web search isn't configured", async () => {
    const sent: RoomMessage[] = [];
    const result = await runResearchRound({ room: carRoom(), me: hr, kv: memoryKv(), now: Date.now(), auto: false, askShare: async () => "none",
      research: async () => ({ findings: [], degraded: "search_unconfigured", notice: "Web search isn't set up", searches: 0 }), send: async (m) => { sent.push(m); } });
    expect(result.ran).toBe(false);
    expect(result.notice).toContain("Web search");
    expect(sent).toEqual([]);
  });

  it("refuses to share private items, asks for shareable ones, and can remember a room rule", async () => {
    const kv = memoryKv();
    const priv = await saveKnowledgeItem(kv, { title: "Budget", body: SECRET, tier: "private" });
    const share = await saveKnowledgeItem(kv, { title: "Mileage", body: "Up to 120,000 km", tier: "shareable" });
    const room = carRoom();
    const sent: RoomMessage[] = [];
    const send = async (m: RoomMessage) => { sent.push(m); };
    await expect(shareKnowledgeItem({ room, me: hr, kv, item: priv, decision: "always", now: Date.now(), send })).rejects.toThrow(/Private/);
    expect(await shareKnowledgeItem({ room, me: hr, kv, item: share, decision: "none", now: Date.now(), send })).toBe(false);
    expect(await shareKnowledgeItem({ room, me: hr, kv, item: share, decision: "always", now: Date.now(), send })).toBe(true);
    expect((await loadShareRules(kv)).map((r) => [r.itemId, r.scope, r.target])).toEqual([[share.id, "room", room.id]]);
    expect(sent).toHaveLength(1);
    expect(() => safeRoomPayload(roomMessage(hr, room.id, { kind: "findings", findings: [{ id: "f_leak0001", claim: "fyi " + SECRET, sourceUrl: null, confidence: "low", signal: "neutral", origin: "manual" }] }), [priv])).toThrow(/private/);
  });

  it("drops standing rules when an item becomes private", async () => {
    const kv = memoryKv();
    const item = await saveKnowledgeItem(kv, { title: "Mileage", body: "Up to 120,000 km", tier: "shareable" });
    await shareKnowledgeItem({ room: carRoom(), me: hr, kv, item, decision: "always", now: Date.now(), send: async () => undefined });
    await saveKnowledgeItem(kv, { id: item.id, title: "Mileage", body: "Up to 120,000 km", tier: "private" });
    expect(await loadShareRules(kv)).toEqual([]);
  });
});
