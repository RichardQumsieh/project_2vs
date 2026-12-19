#!/usr/bin/env node
/**
 * Safe Places & Photos diagnostic CLI. Never prints API keys or secrets.
 * Usage (inside backend container):
 *   node scripts/places-diagnose.mjs "cafe in Amman"
 */
import { createHmac } from "node:crypto";

const query = process.argv.slice(2).join(" ").trim() || "cafe in Amman";
const rawKey = process.env.GOOGLE_PLACES_API_KEY || "";
const key = rawKey.trim().replace(/^["'](.*)["']$/, "$1").trim();
const jwtSecret = (process.env.JWT_SECRET || "").trim();
const publicOrigin = (process.env.API_PUBLIC_ORIGIN || "").trim().replace(/\/$/, "");
const port = process.env.PORT || "3001";

console.log("=== Sophia Places Diagnostic ===");
console.log("Query:", query);
console.log("GOOGLE_PLACES_API_KEY:", key ? `set (length ${key.length})` : "MISSING");
console.log("API_PUBLIC_ORIGIN:", publicOrigin || "(not set — derived from request Host)");

if (!key) {
  console.log("Result: Using free OpenStreetMap (Overpass + Photon + Wikimedia) because GOOGLE_PLACES_API_KEY is not set.");
  process.exit(0);
}

let sampleRef = null;

// 1. Test Google Places API (New)
try {
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "places.id,places.displayName,places.photos",
    },
    body: JSON.stringify({ textQuery: query, maxResultCount: 5 }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json().catch(() => ({}));
  const places = Array.isArray(data.places) ? data.places : [];
  const withPhotos = places.filter((p) => Array.isArray(p.photos) && p.photos.length > 0);
  const firstRef = withPhotos[0]?.photos?.[0]?.name || null;
  if (firstRef && !sampleRef) sampleRef = firstRef;
  console.log("Places API (New):", `HTTP ${res.status}`, `places=${places.length}`, `withPhotos=${withPhotos.length}`, firstRef ? `refLen=${firstRef.length}` : "");
  if (!res.ok) {
    console.log("  New API error:", data?.error?.status || "", (data?.error?.message || "").slice(0, 180));
  }
} catch (err) {
  console.log("Places API (New): ERROR", err instanceof Error ? err.message : String(err));
}

// 2. Test Legacy Google Places API
try {
  const qs = new URLSearchParams({ query, key });
  const res = await fetch(`https://maps.googleapis.com/maps/api/place/textsearch/json?${qs.toString()}`, {
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json().catch(() => ({}));
  const results = Array.isArray(data.results) ? data.results : [];
  const withPhotos = results.filter((p) => Array.isArray(p.photos) && p.photos.length > 0);
  const firstRef = withPhotos[0]?.photos?.[0]?.photo_reference ? `legacy:${withPhotos[0].photos[0].photo_reference}` : null;
  if (firstRef && !sampleRef) sampleRef = firstRef;
  console.log("Places API (Legacy):", `HTTP ${res.status}`, `status=${data.status || "?"}`, `places=${results.length}`, `withPhotos=${withPhotos.length}`, firstRef ? `refLen=${firstRef.length}` : "");
  if (data.error_message) {
    console.log("  Legacy API error:", String(data.error_message).slice(0, 180));
  }
} catch (err) {
  console.log("Places API (Legacy): ERROR", err instanceof Error ? err.message : String(err));
}

// 3. Test local /places/photo proxy with the sample ref
if (sampleRef && jwtSecret) {
  const w = 800;
  const sig = createHmac("sha256", jwtSecret).update(`${sampleRef}:${w}`).digest("hex").slice(0, 32);
  const qs = new URLSearchParams({ ref: sampleRef, w: String(w), sig });
  const localUrl = `http://127.0.0.1:${port}/places/photo?${qs.toString()}`;
  try {
    const res = await fetch(localUrl, { signal: AbortSignal.timeout(12_000) });
    const buf = await res.arrayBuffer();
    console.log("Local /places/photo proxy:", `HTTP ${res.status}`, `content-type=${res.headers.get("content-type")}`, `bytes=${buf.byteLength}`);
  } catch (err) {
    console.log("Local /places/photo proxy: ERROR", err instanceof Error ? err.message : String(err));
  }
} else {
  console.log("Local /places/photo proxy: skipped (no sample photo ref or JWT_SECRET)");
}
