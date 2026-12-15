/**
 * Update notices: what the newest published app build is.
 *
 * Sources, lowest to highest priority:
 *   1. backend/app-release.json (committed, edited each release)
 *   2. environment overrides (SOPHIA_APP_RELEASE_* / SOPHIA_APP_RELEASE_JSON)
 *   3. the admin override saved by POST /admin/app-release (database)
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const RELEASE_PLATFORMS = ["android", "ios"] as const;
export type ReleasePlatform = (typeof RELEASE_PLATFORMS)[number];

export type AppRelease = {
  version: string;
  build: number;
  notes: string[];
  downloadUrl: string;
  minSupportedBuild: number;
  publishedAt: string;
};

export type AppReleaseSet = Record<ReleasePlatform, AppRelease>;

export const DEFAULT_RELEASE: AppRelease = {
  version: "1.0.0",
  build: 0,
  notes: [],
  downloadUrl: "",
  minSupportedBuild: 0,
  publishedAt: new Date(0).toISOString(),
};

export function isReleasePlatform(value: unknown): value is ReleasePlatform {
  return typeof value === "string" && (RELEASE_PLATFORMS as readonly string[]).includes(value);
}

/** Compare dotted versions ("1.2.10" > "1.2.9"). Non-numeric suffixes are ignored. Returns <0, 0 or >0. */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => value.trim().replace(/^v/i, "").split(/[.+-]/).map((part) => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) ? n : 0;
  });
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

const VERSION_RE = /^v?\d+(\.\d+){0,3}([+-][0-9A-Za-z.-]+)?$/;

function toBuild(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 1_000_000_000) return null;
  return n;
}

function toNotes(value: unknown): string[] | null {
  const list = typeof value === "string" ? value.split(/\r?\n|\|/) : value;
  if (!Array.isArray(list)) return null;
  const notes = list
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().replace(/^[-*•]\s*/, "").slice(0, 280))
    .filter(Boolean)
    .slice(0, 30);
  return notes;
}

function safeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (url === "") return "";
  if (url.length > 500) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export type ReleasePatch = Partial<AppRelease>;

/** Validate a partial release. `strict` rejects unknown/invalid fields; otherwise invalid fields are dropped. */
export function parseReleasePatch(input: unknown, strict: boolean): { patch: ReleasePatch; errors: string[] } {
  const patch: ReleasePatch = {};
  const errors: string[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) return { patch, errors: ["Expected an object"] };
  const raw = input as Record<string, unknown>;
  if (raw.version !== undefined) {
    if (typeof raw.version === "string" && VERSION_RE.test(raw.version.trim())) patch.version = raw.version.trim().replace(/^v/i, "");
    else errors.push("version must look like 1.2.3");
  }
  if (raw.build !== undefined) {
    const build = toBuild(raw.build);
    if (build !== null) patch.build = build;
    else errors.push("build must be a whole number");
  }
  if (raw.minSupportedBuild !== undefined) {
    const min = toBuild(raw.minSupportedBuild);
    if (min !== null) patch.minSupportedBuild = min;
    else errors.push("minSupportedBuild must be a whole number");
  }
  if (raw.notes !== undefined) {
    const notes = toNotes(raw.notes);
    if (notes !== null) patch.notes = notes;
    else errors.push("notes must be a list of strings");
  }
  if (raw.downloadUrl !== undefined) {
    const url = safeUrl(raw.downloadUrl);
    if (url !== null) patch.downloadUrl = url;
    else errors.push("downloadUrl must be an https URL");
  }
  if (raw.publishedAt !== undefined) {
    const date = typeof raw.publishedAt === "string" ? new Date(raw.publishedAt) : null;
    if (date && !Number.isNaN(date.getTime())) patch.publishedAt = date.toISOString();
    else errors.push("publishedAt must be an ISO date");
  }
  return { patch, errors: strict ? errors : [] };
}

export function mergeRelease(base: AppRelease, patch: ReleasePatch | undefined): AppRelease {
  return patch ? { ...base, ...patch } : { ...base };
}

/** Accepts { android: {...}, ios: {...} } or a flat release applied to every platform. */
export function parseReleaseSet(input: unknown, strict: boolean): { set: Partial<Record<ReleasePlatform, ReleasePatch>>; errors: string[] } {
  const set: Partial<Record<ReleasePlatform, ReleasePatch>> = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return { set, errors: ["Expected an object"] };
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const keyed = RELEASE_PLATFORMS.some((platform) => platform in raw);
  if (keyed) {
    for (const platform of RELEASE_PLATFORMS) {
      if (raw[platform] === undefined) continue;
      const parsed = parseReleasePatch(raw[platform], strict);
      errors.push(...parsed.errors.map((error) => platform + ": " + error));
      set[platform] = parsed.patch;
    }
    if ("platform" in raw && isReleasePlatform(raw.platform)) {
      // { platform: "android", build: 45, ... } from the admin route
      const { platform: _p, ...rest } = raw;
      const parsed = parseReleasePatch(rest, strict);
      errors.push(...parsed.errors);
      set[raw.platform] = { ...(set[raw.platform] ?? {}), ...parsed.patch };
    }
  } else {
    const platforms = isReleasePlatform(raw.platform) ? [raw.platform] : [...RELEASE_PLATFORMS];
    const { platform: _p, ...rest } = raw;
    const parsed = parseReleasePatch(rest, strict);
    errors.push(...parsed.errors);
    for (const platform of platforms) set[platform] = parsed.patch;
  }
  return { set, errors };
}

export function emptySet(): AppReleaseSet {
  return { android: { ...DEFAULT_RELEASE }, ios: { ...DEFAULT_RELEASE } };
}

export function applySet(base: AppReleaseSet, set: Partial<Record<ReleasePlatform, ReleasePatch>>): AppReleaseSet {
  return {
    android: mergeRelease(base.android, set.android),
    ios: mergeRelease(base.ios, set.ios),
  };
}

/** Where app-release.json is looked for: the working dir, inside dist/ (copied by npm run build), next to dist/, the repo's backend folder. */
export function releaseFileCandidates(moduleDir: string = dirname(fileURLToPath(import.meta.url)), cwd: string = process.cwd()): string[] {
  const list = [
    resolve(cwd, "app-release.json"),
    resolve(moduleDir, "app-release.json"),
    resolve(moduleDir, "..", "app-release.json"),
    resolve(moduleDir, "..", "..", "app-release.json"),
    resolve(cwd, "backend", "app-release.json"),
  ];
  return [...new Set(list)];
}

/** Reads backend/app-release.json from the first candidate path that exists. */
export function loadReleaseFile(explicitPath?: string, candidatesOverride?: string[]): { set: Partial<Record<ReleasePlatform, ReleasePatch>>; path: string | null; error?: string; searched: string[] } {
  const candidates = explicitPath ? [explicitPath] : (candidatesOverride ?? releaseFileCandidates());
  for (const path of candidates) {
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    try {
      return { ...parseReleaseSet(JSON.parse(text), false), path, searched: candidates };
    } catch {
      return { set: {}, path, error: "app-release.json is not valid JSON", searched: candidates };
    }
  }
  return { set: {}, path: null, searched: candidates };
}

/** Environment overrides. Per platform: SOPHIA_APP_RELEASE_<PLATFORM>_<FIELD>; unprefixed applies to all. */
export function envReleaseOverrides(envVars: Record<string, string | undefined>): Partial<Record<ReleasePlatform, ReleasePatch>> {
  const set: Partial<Record<ReleasePlatform, ReleasePatch>> = {};
  const json = envVars.SOPHIA_APP_RELEASE_JSON;
  if (json && json.trim()) {
    try {
      Object.assign(set, parseReleaseSet(JSON.parse(json), false).set);
    } catch {
      // ignore malformed override
    }
  }
  const fields: [string, keyof AppRelease][] = [
    ["VERSION", "version"], ["BUILD", "build"], ["NOTES", "notes"], ["DOWNLOAD_URL", "downloadUrl"],
    ["MIN_SUPPORTED_BUILD", "minSupportedBuild"], ["PUBLISHED_AT", "publishedAt"],
  ];
  for (const platform of RELEASE_PLATFORMS) {
    for (const [suffix, key] of fields) {
      const value = envVars[`SOPHIA_APP_RELEASE_${platform.toUpperCase()}_${suffix}`] ?? envVars[`SOPHIA_APP_RELEASE_${suffix}`];
      if (value === undefined || value.trim() === "") continue;
      const parsed = parseReleasePatch({ [key]: value }, false).patch;
      if (parsed[key] !== undefined) set[platform] = { ...(set[platform] ?? {}), ...parsed };
    }
  }
  return set;
}
