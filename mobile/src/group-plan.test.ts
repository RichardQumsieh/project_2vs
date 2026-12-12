import { describe, expect, it } from "vitest";
import {
  applyGroupMessage, buildBallot, buildProposal, buildSlots, encodeGroupPayload, parseGroupPayload, shouldBallot, shouldPropose, validateGroupMessage, DEFAULT_GROUP_PREFS,
  type GroupMessage, type GroupPlan, type GroupPrefs,
} from "../../frontend/lib/agents/consensus";

/** Three phones, each folding the same E2EE moves and running its own agent: they converge on one plan. */
describe("group plan across three phones", () => {
  it("reaches one approved plan with private preferences", () => {
    const now = Date.parse("2026-12-15T08:00:00Z");
    const members = [{ userId: "u_rich", name: "Richard" }, { userId: "u_lina", name: "Lina" }, { userId: "u_omar", name: "Omar" }];
    const slots = buildSlots({ dates: ["2026-12-18"], from: "18:00", to: "22:00", durationMinutes: 120, offsetMinutes: 180, random: () => 0.42 }).map((s, i) => ({ ...s, id: "s_slot" + i }));
    const spec = { title: "Dinner Friday", budget: { amount: 15, currency: "JOD" }, members, slots, ballotDeadline: new Date(now + 600_000).toISOString(),
      venues: [{ id: "v_sushi", name: "Sushi Bar", tags: ["sushi", "bar"], perPerson: { amount: 14, currency: "JOD" }, origin: "member" as const }, { id: "v_falafel", name: "Falafel Spot", tags: ["falafel", "vegetarian-friendly"], perPerson: { amount: 5, currency: "JOD" }, origin: "member" as const }] };
    const prefs: Record<string, GroupPrefs> = {
      u_rich: { ...DEFAULT_GROUP_PREFS, likes: ["sushi"] },
      u_lina: { ...DEFAULT_GROUP_PREFS, diet: ["no-alcohol"], times: ["evening"] },
      u_omar: { ...DEFAULT_GROUP_PREFS, budgetCap: { amount: 10, currency: "JOD" } },
    };
    const busy: Record<string, { start: string; end: string }[] | null> = { u_rich: null, u_lina: [{ start: slots[0].start, end: slots[0].end }], u_omar: null };
    const phones: Record<string, GroupPlan | null> = { u_rich: null, u_lina: null, u_omar: null };
    let n = 0;
    const deliver = (raw: Record<string, unknown>) => {
      const checked = validateGroupMessage({ v: 1, id: "gm_" + String(++n).padStart(6, "0"), plan: "grp_dinner01", at: new Date(now + n * 1000).toISOString(), ...raw });
      if (!checked.ok) throw new Error(checked.error);
      const wire = parseGroupPayload(encodeGroupPayload(checked.message)) as GroupMessage;
      for (const id of Object.keys(phones)) {
        const result = applyGroupMessage(phones[id], "conv_1", wire);
        if (!result.ok) throw new Error(result.error);
        phones[id] = result.plan;
      }
      return wire;
    };
    deliver({ kind: "open", by: "human", from: "u_rich", fromName: "Richard", spec });
    for (const id of Object.keys(phones)) {
      const plan = phones[id]!;
      expect(shouldBallot(plan, id)).toBe(true);
      const ballot = buildBallot({ plan, me: id, prefs: prefs[id], busy: busy[id], offsetMinutes: 180 });
      const sent = deliver({ kind: "ballot", by: "agent", from: id, fromName: id, ballot });
      expect(encodeGroupPayload(sent)).not.toMatch(/no-alcohol|"10"|sushi"\]/);
    }
    const organiser = phones.u_rich!;
    expect(shouldPropose(organiser, "u_rich", now + 10_000)).toBe(true);
    const proposal = buildProposal(organiser)!;
    expect(proposal.venueId).toBe("v_falafel");
    expect(proposal.slotId).not.toBe(slots[0].id);
    deliver({ kind: "proposal", by: "agent", from: "u_rich", fromName: "Richard", proposal });
    for (const id of Object.keys(phones)) deliver({ kind: "vote", by: "human", from: id, fromName: id, vote: { round: 1, approve: true }, approval: { by: "human", at: new Date(now).toISOString() } });
    expect(new Set(Object.values(phones).map((p) => p!.status))).toEqual(new Set(["agreed"]));
  });
});
