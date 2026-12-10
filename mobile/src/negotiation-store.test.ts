import { describe, expect, it } from "vitest";
import { DEFAULT_PERSONA, humanMessage, parseNegotiationPayload } from "../../frontend/lib/agents/negotiation";
import { messagePreviewText } from "../../frontend/lib/chat-payload";
import { memoryKv } from "./living-store";
import { ingestNegotiation, listThreads, loadPersona, loadTrust, negotiationPlaintext, savePersona, setTakenOver } from "./negotiation-store";

let n = 0;
const newId = () => "t_" + String(++n).padStart(6, "0");
const terms = { title: "Coffee", price: { amount: 90, currency: "USD" } };

describe("negotiation store", () => {
  it("answers fresh deals inside the rules and never replays history", async () => {
    const kv = memoryKv();
    await savePersona(kv, { ...DEFAULT_PERSONA, enabled: true, spendLimit: { amount: 40, currency: "USD" } });
    const now = Date.parse("2026-12-10T10:00:00Z");
    const proposal = humanMessage(null, "proposal", terms, { now: new Date(now).toISOString(), newId });
    const result = await ingestNegotiation(kv, "chat-1", proposal, false, now);
    expect(result.reply?.kind).toBe("counter");
    expect(result.reply?.terms.price?.amount).toBe(40);
    expect(parseNegotiationPayload(negotiationPlaintext(result.reply!))).toEqual(result.reply);
    // The same message again (the bubble re-mounted) does nothing.
    expect((await ingestNegotiation(kv, "chat-1", proposal, false, now)).reply).toBeNull();
    // An old proposal replayed on a fresh install gets no automatic answer.
    const old = humanMessage(null, "proposal", terms, { now: "2026-12-01T10:00:00Z", newId });
    expect((await ingestNegotiation(kv, "chat-2", old, false, now)).reply).toBeNull();
    expect(await listThreads(kv)).toHaveLength(2);
  });

  it("stops answering once the owner takes over, and scores trust on commit", async () => {
    const kv = memoryKv();
    await savePersona(kv, { ...DEFAULT_PERSONA, enabled: true, spendLimit: { amount: 100, currency: "USD" } });
    const now = Date.parse("2026-12-10T10:00:00Z");
    const at = new Date(now).toISOString();
    const proposal = humanMessage(null, "proposal", terms, { now: at, newId });
    const first = await ingestNegotiation(kv, "chat-1", proposal, false, now);
    expect(first.reply?.kind).toBe("accept");
    let thread = (await ingestNegotiation(kv, "chat-1", first.reply!, true, now)).thread!;
    expect(thread.status).toBe("agreed");
    const theirCommit = humanMessage(thread, "commit", thread.agreed!, { now: at, newId });
    thread = (await ingestNegotiation(kv, "chat-1", theirCommit, false, now)).thread!;
    expect(thread.committedByThem).toBe(true);
    const myCommit = humanMessage(thread, "commit", thread.agreed!, { now: at, newId });
    thread = (await ingestNegotiation(kv, "chat-1", myCommit, true, now)).thread!;
    expect(thread.status).toBe("committed");
    expect((await loadTrust(kv))["chat-1"].score).toBe(58);

    const second = humanMessage(null, "proposal", terms, { now: at, newId });
    await ingestNegotiation(kv, "chat-1", { ...second }, true, now);
    await setTakenOver(kv, second.thread, true);
    const counter = humanMessage((await listThreads(kv)).find((t) => t.id === second.thread)!, "counter", { ...terms, price: { amount: 95, currency: "USD" } }, { now: at, newId });
    expect((await ingestNegotiation(kv, "chat-1", counter, false, now)).reply).toBeNull();
  });

  it("defaults to an agent that is off, and previews in the inbox", async () => {
    expect((await loadPersona(memoryKv())).enabled).toBe(false);
    const proposal = humanMessage(null, "proposal", terms, { now: "2026-12-10T10:00:00Z", newId });
    expect(messagePreviewText(negotiationPlaintext(proposal))).toContain("Coffee");
  });
});
