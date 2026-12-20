/**
 * Shared live-activity cards travel as E2EE chat messages whose plaintext starts with PM1ACT:.
 * The server stores the live vote/plan/widget state; the message only points at that activity.
 */

export const activityPayloadPrefix = "PM1ACT:";

export type ChatActivityKind = "place_vote" | "day_plan" | "studio";

export type ChatActivityMarker = {
  id: string;
  kind: ChatActivityKind;
  title: string;
};

export function encodeActivityMarker(input: ChatActivityMarker): string {
  const id = input.id.trim();
  const title = input.title.trim().slice(0, 160);
  if (!id || !title) throw new Error("An activity card needs an id and a title.");
  if (input.kind !== "place_vote" && input.kind !== "day_plan" && input.kind !== "studio") {
    throw new Error("Unknown activity kind.");
  }
  return activityPayloadPrefix + JSON.stringify({ id, kind: input.kind, title });
}

export function parseActivityMarker(plaintext: string): ChatActivityMarker | null {
  if (!plaintext.startsWith(activityPayloadPrefix)) return null;
  try {
    const value = JSON.parse(plaintext.slice(activityPayloadPrefix.length)) as Partial<ChatActivityMarker>;
    if (!value || typeof value.id !== "string" || typeof value.title !== "string") return null;
    if (value.kind !== "place_vote" && value.kind !== "day_plan" && value.kind !== "studio") return null;
    return { id: value.id, kind: value.kind, title: value.title.slice(0, 160) };
  } catch {
    return null;
  }
}

export function isActivityPlaintext(plaintext: string) {
  return plaintext.startsWith(activityPayloadPrefix);
}

export function activityPreviewText(plaintext: string): string | null {
  const marker = parseActivityMarker(plaintext);
  if (!marker) return isActivityPlaintext(plaintext) ? "Shared activity" : null;
  if (marker.kind === "place_vote") return "📍 " + marker.title;
  if (marker.kind === "day_plan") return "🗺️ " + marker.title;
  return "🎛️ " + marker.title;
}
