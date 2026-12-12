/** Web update notice helpers (pure, unit tested). */

export function isNewBuild(loaded: string | null, current: string | null | undefined): boolean {
  if (!loaded || !current) return false;
  if (loaded === "dev" || current === "dev") return false;
  return loaded !== current;
}

/** Only https links are offered as the mobile download. */
export function safeDownloadUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}
