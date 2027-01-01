/**
 * Living canvas was merged into Living Studio. Pure helpers, unit-tested.
 *
 * Saved data needs no conversion: the mini-app library and each mini-app's private storage stay in the
 * same encrypted rows on the phone ("living:library:v1", "living:store:<id>"), and Living Studio now
 * shows them. Only links change: anything that used to open the Living canvas opens Living Studio.
 */

/** Nav targets (from saved mini-apps and generated screens) that used to open the Living canvas. */
export function isLegacyLivingTarget(to: string): boolean {
  return to === "living" || to === "library" || to === "living-canvas";
}
