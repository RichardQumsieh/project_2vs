/**
 * Living canvas was merged into Living Studio. Pure helpers, unit-tested.
 *
 * Saved data needs no conversion: the mini-app library and each mini-app's private storage stay in the
 * same encrypted rows on the phone ("living:library:v1", "living:store:<id>"), and Living Studio now
 * shows them. Only links change: anything that used to open the Living canvas opens Living Studio.
 */
import { pageForNavTarget } from "./app-pages";

/** Nav targets (from saved mini-apps and generated screens) that used to open the Living canvas. */
export function isLegacyLivingTarget(to: string): boolean {
  return to === "living" || to === "library" || to === "living-canvas";
}

/** Old Living canvas targets, including unknown ones, which used to open that page too. */
export function opensLegacyLibrary(to: string): boolean {
  return isLegacyLivingTarget(to) || (pageForNavTarget(to) === "studio" && to !== "studio" && to !== "living-studio");
}

export type LayoutLink = "library" | "studio" | "you" | "settings";

/** sophia://living (and living-canvas, library) are old links; sophia://you and sophia://settings open You. */
export function parseLayoutLink(url: string | null | undefined): LayoutLink | null {
  if (!url || url.length > 512) return null;
  const match = /^(?:sophia|com\.sophia\.messenger):\/\/\/?([^/?#]+)\/?(?:[?#].*)?$/i.exec(url.trim());
  if (!match) return null;
  const target = match[1]!.toLowerCase();
  if (isLegacyLivingTarget(target)) return "library";
  if (target === "studio" || target === "living-studio") return "studio";
  if (target === "you") return "you";
  if (target === "settings") return "settings";
  return null;
}

// A settings link can arrive before the You tab has mounted.
let settingsRequested = false;
const settingsListeners = new Set<() => void>();
export function requestSettings() {
  settingsRequested = true;
  settingsListeners.forEach((listener) => { settingsRequested = false; listener(); });
}
export function takeSettingsRequest() {
  const requested = settingsRequested;
  settingsRequested = false;
  return requested;
}
export function subscribeSettingsRequest(listener: () => void) {
  settingsListeners.add(listener);
  return () => { settingsListeners.delete(listener); };
}
