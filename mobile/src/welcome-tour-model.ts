/**
 * Pure model for Sophia's story-style new-user welcome tour.
 * Free of React Native imports so it is unit-tested in Vitest.
 */
import type { CopyKey } from "./i18n-core";

export type WelcomeSlideKind =
  | "e2ee"
  | "sophia"
  | "glows"
  | "moments"
  | "deals"
  | "horizon"
  | "people"
  | "ready";

export type WelcomeSlide = {
  id: WelcomeSlideKind;
  eyebrowKey: CopyKey;
  titleKey: CopyKey;
  bodyKey: CopyKey;
  /** Accent tint for the SVG illustration and subtle ambient glow. */
  accent: string;
  accentSoft: string;
  durationMs: number;
};

export const SLIDE_DURATION_MS = 7_000;

export const WELCOME_SLIDES: readonly WelcomeSlide[] = [
  {
    id: "e2ee",
    eyebrowKey: "tour.slide1.eyebrow",
    titleKey: "tour.slide1.title",
    bodyKey: "tour.slide1.body",
    accent: "#4E806B",
    accentSoft: "rgba(78, 128, 107, 0.22)",
    durationMs: SLIDE_DURATION_MS,
  },
  {
    id: "sophia",
    eyebrowKey: "tour.slide2.eyebrow",
    titleKey: "tour.slide2.title",
    bodyKey: "tour.slide2.body",
    accent: "#6D55A5",
    accentSoft: "rgba(109, 85, 165, 0.26)",
    durationMs: SLIDE_DURATION_MS,
  },
  {
    id: "glows",
    eyebrowKey: "tour.slide3.eyebrow",
    titleKey: "tour.slide3.title",
    bodyKey: "tour.slide3.body",
    accent: "#C06C84",
    accentSoft: "rgba(192, 108, 132, 0.24)",
    durationMs: SLIDE_DURATION_MS,
  },
  {
    id: "moments",
    eyebrowKey: "tour.slide4.eyebrow",
    titleKey: "tour.slide4.title",
    bodyKey: "tour.slide4.body",
    accent: "#3B82A6",
    accentSoft: "rgba(59, 130, 166, 0.24)",
    durationMs: SLIDE_DURATION_MS,
  },
  {
    id: "deals",
    eyebrowKey: "tour.slide5.eyebrow",
    titleKey: "tour.slide5.title",
    bodyKey: "tour.slide5.body",
    accent: "#B97835",
    accentSoft: "rgba(185, 120, 53, 0.24)",
    durationMs: SLIDE_DURATION_MS,
  },
  {
    id: "horizon",
    eyebrowKey: "tour.slide6.eyebrow",
    titleKey: "tour.slide6.title",
    bodyKey: "tour.slide6.body",
    accent: "#2D8A7B",
    accentSoft: "rgba(45, 138, 123, 0.24)",
    durationMs: SLIDE_DURATION_MS,
  },
  {
    id: "people",
    eyebrowKey: "tour.slide7.eyebrow",
    titleKey: "tour.slide7.title",
    bodyKey: "tour.slide7.body",
    accent: "#7C5CBF",
    accentSoft: "rgba(124, 92, 191, 0.24)",
    durationMs: SLIDE_DURATION_MS,
  },
  {
    id: "ready",
    eyebrowKey: "tour.slide8.eyebrow",
    titleKey: "tour.slide8.title",
    bodyKey: "tour.slide8.body",
    accent: "#6D55A5",
    accentSoft: "rgba(109, 85, 165, 0.28)",
    durationMs: SLIDE_DURATION_MS,
  },
];

export function nextSlideIndex(current: number, total: number = WELCOME_SLIDES.length): number | "done" {
  if (current + 1 >= total) return "done";
  return Math.max(0, current + 1);
}

export function prevSlideIndex(current: number): number {
  return Math.max(0, current - 1);
}

/**
 * Story tap zone: tapping the leading 32% goes back, trailing 68% advances.
 * Mirrored in RTL so Arabic readers tap the right edge to go back and left to advance.
 */
export function tapDirectionForX(x: number, width: number, rtl: boolean): "prev" | "next" {
  if (width <= 0) return "next";
  const ratio = x / width;
  if (rtl) return ratio > 0.68 ? "prev" : "next";
  return ratio < 0.32 ? "prev" : "next";
}

export function tourStorageKey(userId: string): string {
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "default";
  return `sophia_welcome_tour_v1_${safe}`;
}
