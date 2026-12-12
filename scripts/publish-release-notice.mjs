#!/usr/bin/env node
/**
 * Publish an update notice: writes backend/app-release.json, which the API serves at GET /app/latest.
 *
 *   node scripts/publish-release-notice.mjs --build 45 --notes "Photo editor fixes|Faster calls" \
 *     --url https://github.com/RichardQumsieh/project_2vs/releases/download/build-45/Sophia-build-45.apk \
 *     [--version 1.0.0] [--min-build 40] [--platform android|ios|all] [--published-at ISO]
 *
 * Notes can be separated by "|" or given as repeated --note "...".
 * It only edits the file. Commit, deploy, and make the GitHub release public yourself (see docs/releasing.md).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const file = resolve(root, "backend", "app-release.json");

function parseArgs(argv) {
  const out = { notes: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const [key, inline] = arg.slice(2).split(/=(.*)/s);
    const value = inline !== undefined ? inline : argv[++i];
    if (key === "note") out.notes.push(value);
    else if (key === "notes") out.notes.push(...String(value).split(/\||\r?\n/));
    else out[key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
  }
  out.notes = out.notes.map((n) => String(n).trim().replace(/^[-*•]\s*/, "")).filter(Boolean);
  return out;
}

function fail(message) {
  console.error("Error: " + message);
  console.error("Usage: node scripts/publish-release-notice.mjs --build <n> --notes \"a|b\" --url <https url> [--version 1.0.0] [--min-build n] [--platform android|ios|all]");
  process.exit(1);
}

const args = parseArgs(process.argv.slice(2));
const build = Number(args.build);
if (!Number.isInteger(build) || build <= 0) fail("--build must be a positive whole number (the Android versionCode).");
if (!args.url || !/^https:\/\//.test(args.url)) fail("--url must be an https download link.");
const platform = args.platform ?? "android";
if (!["android", "ios", "all"].includes(platform)) fail("--platform must be android, ios or all.");
const minBuild = args.minBuild === undefined ? undefined : Number(args.minBuild);
if (minBuild !== undefined && (!Number.isInteger(minBuild) || minBuild < 0 || minBuild > build)) fail("--min-build must be a whole number between 0 and --build.");

const data = JSON.parse(readFileSync(file, "utf8"));
const targets = platform === "all" ? ["android", "ios"] : [platform];
for (const target of targets) {
  const prev = data[target] ?? {};
  if (typeof prev.build === "number" && build < prev.build) fail("build " + build + " is older than the current " + target + " build " + prev.build + ".");
  data[target] = {
    version: args.version ?? prev.version ?? "1.0.0",
    build,
    notes: args.notes.length ? args.notes : prev.notes ?? [],
    downloadUrl: args.url,
    minSupportedBuild: minBuild ?? prev.minSupportedBuild ?? 0,
    publishedAt: args.publishedAt ? new Date(args.publishedAt).toISOString() : new Date().toISOString(),
  };
}
writeFileSync(file, JSON.stringify(data, null, 2) + "\n");

console.log("Updated backend/app-release.json for " + targets.join(" and ") + ":");
console.log(JSON.stringify(Object.fromEntries(targets.map((t) => [t, data[t]])), null, 2));
console.log(`
Next steps:
  1. Review the change:   git diff backend/app-release.json
  2. Commit and push it, open a PR, and merge it into main once CI is green (with Richard's approval).
  3. Make sure the GitHub release holding the APK is PUBLIC (drafts and private releases can't be downloaded by users),
     and that --url opens the APK without signing in.
  4. Deploy the backend on the server:
       cd /opt/sophia && git pull && C="docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.server.yml" && $C up -d --build --force-recreate backend
  5. Check it:            curl -s https://api.sophia-build.com/app/latest?platform=android
  Optional, without redeploying: an admin can POST the same values to /admin/app-release (saved in the database and wins over the file).

  TODO(update-email): once the mailer branch is merged, call sendUpdateAnnouncement(version, notes, url) here
  (or from an admin action) to email users about the update. Email is intentionally not implemented in this script.
`);
