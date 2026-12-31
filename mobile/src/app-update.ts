/**
 * Update notices: pure logic shared by the update checker UI (no React Native imports, unit tested).
 */

export type LatestRelease = {
  platform: string;
  version: string;
  build: number;
  notes: string[];
  downloadUrl: string;
  minSupportedBuild: number;
  publishedAt: string;
};

export type InstalledApp = { version: string; build: number | null };

export type UpdateStatus = "current" | "available" | "required";

/** Compare dotted versions ("1.2.10" > "1.2.9"). Returns <0, 0 or >0. */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => value.trim().replace(/^v/i, "").split(/[.+-]/).map((part) => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) ? n : 0;
  });
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

function intOrNull(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : null;
}

/** Validate the server payload; returns null if unusable. */
export function parseLatestRelease(input: unknown): LatestRelease | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const build = intOrNull(raw.build);
  if (build === null || typeof raw.version !== "string") return null;
  const notes = Array.isArray(raw.notes) ? raw.notes.filter((n): n is string => typeof n === "string" && n.trim() !== "").map((n) => n.trim()).slice(0, 30) : [];
  const url = typeof raw.downloadUrl === "string" && /^https:\/\//i.test(raw.downloadUrl.trim()) ? raw.downloadUrl.trim() : "";
  const published = typeof raw.publishedAt === "string" && !Number.isNaN(Date.parse(raw.publishedAt)) ? raw.publishedAt : "";
  return {
    platform: typeof raw.platform === "string" ? raw.platform : "android",
    version: raw.version,
    build,
    notes,
    downloadUrl: url,
    minSupportedBuild: intOrNull(raw.minSupportedBuild) ?? 0,
    publishedAt: published,
  };
}

/** Is the published release newer than what's installed? Uses build numbers when known, else the version name. */
export function isNewer(latest: LatestRelease, installed: InstalledApp): boolean {
  if (latest.build <= 0) return false;
  if (installed.build !== null && installed.build > 0) {
    if (latest.build !== installed.build) return latest.build > installed.build;
    return compareVersions(latest.version, installed.version) > 0;
  }
  return compareVersions(latest.version, installed.version) > 0;
}

export function updateStatus(latest: LatestRelease | null, installed: InstalledApp): UpdateStatus {
  if (!latest) return "current";
  if (installed.build !== null && installed.build > 0 && latest.minSupportedBuild > installed.build) return "required";
  return isNewer(latest, installed) ? "available" : "current";
}

/** Stable key for remembering "later" per published version. */
export function releaseKey(latest: LatestRelease): string {
  return latest.version + "+" + latest.build;
}

export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Don't hammer the server on quick app switches. */
export const MIN_CHECK_GAP_MS = 15 * 60 * 1000;

export function shouldCheck(lastCheckedAt: number | null, now: number, reason: "launch" | "foreground" | "interval" | "manual"): boolean {
  if (reason === "launch" || reason === "manual") return true;
  if (lastCheckedAt === null) return true;
  const gap = now - lastCheckedAt;
  if (gap < 0) return true;
  return reason === "interval" ? gap >= CHECK_INTERVAL_MS : gap >= MIN_CHECK_GAP_MS;
}

export function installedLabel(installed: InstalledApp): string {
  return installed.build ? "Version " + installed.version + " (build " + installed.build + ")" : "Version " + installed.version;
}

/**
 * Google Play distribution.
 *
 * Play's Device and Network Abuse policy forbids an app installed from Play from
 * updating itself with an APK downloaded outside Play. The Play build is made with
 * the EAS "production" profile, which sets EXPO_PUBLIC_PLAY_STORE=1 at bundle time.
 * In that build every "Update" button opens Sophia's Google Play listing instead of
 * the GitHub APK download. Sideloaded APK builds keep the current download notice.
 */
export const PLAY_PACKAGE = "com.sophia.messenger";
export const PLAY_STORE_MARKET_URL = "market://details?id=" + PLAY_PACKAGE;
export const PLAY_STORE_WEB_URL = "https://play.google.com/store/apps/details?id=" + PLAY_PACKAGE;
export const SIDELOAD_FALLBACK_URL = "https://github.com/RichardQumsieh/project_2vs/releases/latest";

/** True when this bundle was built for Google Play (EXPO_PUBLIC_PLAY_STORE=1). */
export function isPlayStoreBuild(flag: string | undefined): boolean {
  if (typeof flag !== "string") return false;
  const value = flag.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

/**
 * Where the Update button should go, in order of preference.
 * Play builds: the Play Store app, then the Play listing in a browser. Never an APK.
 * Sideloaded builds: the published APK download, then the releases page.
 */
export function updateTargets(latest: LatestRelease | null, playBuild: boolean): string[] {
  if (playBuild) return [PLAY_STORE_MARKET_URL, PLAY_STORE_WEB_URL];
  const apk = latest?.downloadUrl?.trim();
  return apk ? [apk] : [SIDELOAD_FALLBACK_URL];
}
