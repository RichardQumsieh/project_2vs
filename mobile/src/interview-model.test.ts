import { describe, expect, it } from "vitest";
import { groupFacts, personaHints, progressLabel, pushExchange, type ProfileFactView } from "./interview-model";

const f = (key: string, value: string, category: ProfileFactView["category"] = "work"): ProfileFactView => ({ id: key, key, label: key, category, value, confidence: 0.9, source: "interview", share: "private" });

describe("interview model", () => {
  it("keeps only the last exchanges", () => {
    let list = pushExchange([], "q0", "a0");
    for (let i = 1; i < 9; i += 1) list = pushExchange(list, "q" + i, "a" + i);
    expect(list).toHaveLength(6);
    expect(list[0]!.question).toBe("q3");
  });

  it("labels progress", () => {
    expect(progressLabel(null)).toMatch(/get to know/);
    expect(progressLabel({ known: 3, total: 30, percent: 10, facts: 3, byCategory: [] })).toMatch(/10%/);
    expect(progressLabel({ known: 30, total: 30, percent: 100, facts: 30, byCategory: [] })).toMatch(/essentials/);
  });

  it("groups facts by category in a stable order", () => {
    const groups = groupFacts([f("work.role", "Founder"), f("identity.name", "Richard", "identity")]);
    expect(groups.map((g) => g.category)).toEqual(["identity", "work"]);
  });

  it("suggests negotiating-agent settings from answers", () => {
    const hints = personaHints([f("negotiation.style", "firm and to the point", "negotiation"), f("work.hours", "9am to 5pm, Sunday to Thursday"), f("money.limit", "Anything above 500 JOD", "money")]);
    expect(hints).toEqual({ tone: "brief", hours: { start: "09:00", end: "17:00" }, spendLimit: { amount: 500, currency: "JOD" } });
    expect(personaHints([f("negotiation.style", "warm: I like relationships", "negotiation"), f("negotiation.authority", "$2k", "negotiation")])).toEqual({ tone: "warm", spendLimit: { amount: 2000, currency: "USD" } });
    expect(personaHints([])).toEqual({});
  });
});
