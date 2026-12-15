/**
 * Journeys map state from a journey's timeline (pure, unit tested).
 */
import { appendTrail, isFiniteLatLng, safeAvatarUrl, type LatLng, type MapState, type MapTrail } from "./journey-map-html";
import { personName, type JourneyDetail, type JourneyPerson } from "./journey-model";

/** Live marker colours (content colours, independent of the app theme). */
export const PERSON_COLORS = ["#22C55E", "#38BDF8", "#F472B6", "#FBBF24", "#A78BFA", "#FB7185", "#2DD4BF", "#F97316"] as const;

export function personColor(userId: string) {
  let hash = 0;
  for (let i = 0; i < userId.length; i += 1) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return PERSON_COLORS[hash % PERSON_COLORS.length]!;
}

export function initials(person: JourneyPerson | undefined | null) {
  const name = personName(person, "?").trim();
  const parts = name.split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0]!.charAt(0) + parts[parts.length - 1]!.charAt(0) : name.slice(0, 2);
  return letters.toUpperCase() || "?";
}

/** Adds the latest live positions to the in-memory trails (nothing is stored on the device or server). */
export function updateTrails(trails: Record<string, LatLng[]>, live: JourneyDetail["live"]) {
  const next: Record<string, LatLng[]> = {};
  for (const share of live) {
    if (!share.position || !isFiniteLatLng(share.position)) continue;
    // Coarse sharing is an area, not a path: never draw a trail for it.
    if (share.precision !== "precise") continue;
    next[share.userId] = appendTrail(trails[share.userId] ?? [], share.position);
  }
  return next;
}

export function journeyMapState(journey: Pick<JourneyDetail, "stops" | "live" | "currentIndex">, people: Record<string, JourneyPerson>, accent: string, trails: Record<string, LatLng[]> = {}): MapState {
  const markers: MapState["markers"] = [];
  const route: LatLng[] = [];
  const planned: LatLng[] = [];
  let number = 0;
  journey.stops.forEach((stop, index) => {
    if (!stop.location || !isFiniteLatLng(stop.location)) return;
    number += 1;
    const point = { lat: stop.location.lat, lng: stop.location.lng };
    if (stop.planned) planned.push(point); else route.push(point);
    markers.push({ id: "stop:" + stop.id, kind: "stop", ...point, color: accent, label: String(number), planned: stop.planned, current: index === journey.currentIndex });
  });
  for (const share of journey.live) {
    if (!share.position || !isFiniteLatLng(share.position)) continue;
    const person = people[share.userId];
    markers.push({
      id: "live:" + share.userId, kind: "live", lat: share.position.lat, lng: share.position.lng, color: personColor(share.userId),
      label: initials(person), avatarUrl: safeAvatarUrl(person?.avatarUrl), accuracy: share.precision === "coarse" ? Math.max(1000, share.position.accuracy ?? 1000) : share.position.accuracy,
    });
  }
  const trailList: MapTrail[] = Object.entries(trails).filter(([, points]) => points.length > 1).map(([userId, points]) => ({ id: userId, color: personColor(userId), points }));
  return { markers, route, planned, trails: trailList };
}

export function hasMapContent(state: MapState) {
  return state.markers.length > 0;
}
