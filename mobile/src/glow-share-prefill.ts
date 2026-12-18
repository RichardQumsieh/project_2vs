import type { GlowBackgroundId, GlowTextItem } from "./glows-model";

export type GlowShareTarget = {
  sourceKind: "journey" | "memory";
  journeyId: string;
  title: string;
  subtitle?: string | null;
  place?: string | null;
  cover?: string | null;
  photoId?: string | null;
};

/** Maps a Journey cover gradient id to the closest Glow backdrop template. */
export function coverToGlowBackground(cover: string | null | undefined): GlowBackgroundId {
  const id = cover?.startsWith("gradient:") ? cover.slice(9) : "dusk";
  switch (id) {
    case "desert": return "citrus";
    case "ocean": return "ocean";
    case "aurora": return "aurora";
    case "neon": return "vice-city";
    case "forest": return "forest";
    case "rose": return "candy";
    case "night": return "midnight";
    default: return "sunset";
  }
}

/**
 * Builds editable Canva-style text layers for sharing a Journey or Memory as a Glow.
 * Exact place is omitted unless includePlace is explicitly true (privacy by default).
 */
export function buildJourneyGlowTextLayers(input: {
  title: string;
  subtitle?: string | null;
  place?: string | null;
  includePlace: boolean;
  hasPhoto: boolean;
}): Omit<GlowTextItem, "id">[] {
  const layers: Omit<GlowTextItem, "id">[] = [];
  const title = input.title.trim().slice(0, 160);
  if (title) {
    layers.push({
      text: title,
      font: input.hasPhoto ? "poster" : "neon",
      color: "#FFFFFF",
      align: "center",
      animation: "fade",
      style: input.hasPhoto ? "pill" : "none",
      x: 0.5,
      y: input.hasPhoto ? 0.72 : 0.42,
      scale: 1,
      rotate: 0,
    });
  }
  const subtitle = input.subtitle?.trim().slice(0, 120) ?? "";
  if (subtitle) {
    layers.push({
      text: subtitle,
      font: "classic",
      color: "#FDE047",
      align: "center",
      animation: "slide",
      style: input.hasPhoto ? "pill" : "none",
      x: 0.5,
      y: input.hasPhoto ? 0.82 : 0.55,
      scale: 0.82,
      rotate: 0,
    });
  }
  const place = input.includePlace ? (input.place?.trim().slice(0, 80) ?? "") : "";
  if (place) {
    layers.push({
      text: "📍 " + place,
      font: "classic",
      color: "#FFFFFF",
      align: "center",
      animation: "none",
      style: "pill",
      x: 0.5,
      y: input.hasPhoto ? 0.18 : 0.67,
      scale: 0.85,
      rotate: 0,
    });
  }
  return layers;
}
