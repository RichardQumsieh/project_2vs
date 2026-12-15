import { describe, expect, it } from "vitest";
import { initials, journeyMapState, personColor, updateTrails } from "./journey-map-model";
import type { JourneyDetail } from "./journey-model";

const stop = (id: string, over: Partial<JourneyDetail["stops"][number]> = {}): JourneyDetail["stops"][number] => ({ id, authorId: "a", place: id, note: null, mood: null, at: "2026-12-15T08:00:00Z", planned: false, location: { lat: 31, lng: 35, precision: "precise", expiresAt: "2027-01-01T00:00:00Z" }, photoIds: [], caption: null, ...over });

describe("journey map state", () => {
  it("numbers located stops, splits reached and planned, and marks live people", () => {
    const state = journeyMapState({
      currentIndex: 1,
      stops: [stop("s1"), stop("s2", { location: { lat: 31.1, lng: 35.1, precision: "coarse", expiresAt: "x" } }), stop("s3", { location: null }), stop("s4", { planned: true, location: { lat: 31.2, lng: 35.2, precision: "precise", expiresAt: "x" } })],
      live: [{ userId: "u1", precision: "coarse", startedAt: "", expiresAt: "", position: { lat: 31.5, lng: 35.5, accuracy: 20, at: null } }, { userId: "u2", precision: "precise", startedAt: "", expiresAt: "", position: null }],
    }, { u1: { id: "u1", username: "lina", displayName: "Lina Haddad", avatarUrl: "/private/avatar" } }, "#A855F7");
    expect(state.route).toHaveLength(2);
    expect(state.planned).toEqual([{ lat: 31.2, lng: 35.2 }]);
    expect(state.markers.map((m) => m.label)).toEqual(["1", "2", "3", "LH"]);
    expect(state.markers[1]!.current).toBe(true);
    const live = state.markers[3]!;
    expect(live.avatarUrl).toBeNull();
    expect(live.accuracy).toBe(1000);
  });

  it("keeps trails for precise sharing only, in memory", () => {
    const live = [{ userId: "u1", precision: "precise" as const, startedAt: "", expiresAt: "", position: { lat: 31, lng: 35, accuracy: 5, at: null } }, { userId: "u2", precision: "coarse" as const, startedAt: "", expiresAt: "", position: { lat: 30, lng: 35, accuracy: 1000, at: null } }];
    let trails = updateTrails({}, live);
    trails = updateTrails(trails, [{ ...live[0]!, position: { lat: 31.01, lng: 35, accuracy: 5, at: null } }]);
    expect(trails.u1).toHaveLength(2);
    expect(trails.u2).toBeUndefined();
    expect(journeyMapState({ currentIndex: -1, stops: [], live: [] }, {}, "#fff", trails).trails).toHaveLength(1);
  });

  it("gives stable colours and initials", () => {
    expect(personColor("abc")).toBe(personColor("abc"));
    expect(initials({ id: "x", username: "sami", displayName: null, avatarUrl: null })).toBe("SA");
  });
});
