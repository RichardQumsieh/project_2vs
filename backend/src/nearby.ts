/**
 * Privacy-preserving "Add nearby":
 * - Encodes coordinates into a coarse precision-6 geohash (~1.2 km x 0.6 km) and discards exact lat/lng.
 * - Also supports a 4-digit room code for people in the same venue without sharing location.
 * - Sessions auto-expire after 15 minutes and are purged on read and on a periodic timer.
 */

export const NEARBY_TTL_MS = 15 * 60 * 1000;
export const GEOHASH_PRECISION = 6;

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

export function encodeGeohash(lat: number, lng: number, precision = GEOHASH_PRECISION): string {
  const clampedLat = Math.max(-90, Math.min(90, lat));
  const clampedLng = Math.max(-180, Math.min(180, lng));
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let isEven = true;
  let bit = 0;
  let ch = 0;
  let hash = "";

  while (hash.length < precision) {
    if (isEven) {
      const mid = (lngMin + lngMax) / 2;
      if (clampedLng >= mid) {
        ch = (ch << 1) | 1;
        lngMin = mid;
      } else {
        ch = ch << 1;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (clampedLat >= mid) {
        ch = (ch << 1) | 1;
        latMin = mid;
      } else {
        ch = ch << 1;
        latMax = mid;
      }
    }
    isEven = !isEven;
    bit += 1;
    if (bit === 5) {
      hash += BASE32[ch]!;
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

export function decodeGeohashBounds(hash: string): {
  latMin: number;
  latMax: number;
  lngMin: number;
  lngMax: number;
} | null {
  if (!hash || hash.length > 12) return null;
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let isEven = true;
  for (const char of hash.toLowerCase()) {
    const idx = BASE32.indexOf(char);
    if (idx === -1) return null;
    for (let mask = 16; mask >= 1; mask >>= 1) {
      if (isEven) {
        const mid = (lngMin + lngMax) / 2;
        if (idx & mask) lngMin = mid;
        else lngMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (idx & mask) latMin = mid;
        else latMax = mid;
      }
      isEven = !isEven;
    }
  }
  return { latMin, latMax, lngMin, lngMax };
}

/** Returns the cell itself plus its 8 surrounding cells so people near a cell edge still match. */
export function geohashNeighbors(cell: string): string[] {
  const bounds = decodeGeohashBounds(cell);
  if (!bounds) return [cell];
  const lat = (bounds.latMin + bounds.latMax) / 2;
  const lng = (bounds.lngMin + bounds.lngMax) / 2;
  const dLat = bounds.latMax - bounds.latMin;
  const dLng = bounds.lngMax - bounds.lngMin;
  const cells = new Set<string>([cell]);
  for (const dy of [-1, 0, 1]) {
    for (const dx of [-1, 0, 1]) {
      if (dx === 0 && dy === 0) continue;
      const nLat = Math.max(-89.9999, Math.min(89.9999, lat + dy * dLat));
      let nLng = lng + dx * dLng;
      if (nLng > 180) nLng -= 360;
      if (nLng < -180) nLng += 360;
      cells.add(encodeGeohash(nLat, nLng, cell.length));
    }
  }
  return [...cells];
}

export function normalizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.trim().replace(/\s+/g, "");
  return /^\d{4}$/.test(digits) ? digits : null;
}

export function normalizeCell(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim().toLowerCase();
  if (clean.length !== GEOHASH_PRECISION) return null;
  return /^[0-9bcdefghjkmnpqrstuvwxyz]{6}$/.test(clean) ? clean : null;
}

export function isNearbyActive(expiresAt: Date, now: Date = new Date()): boolean {
  return expiresAt.getTime() > now.getTime();
}

export function nearbyExpiryDate(now: Date = new Date()): Date {
  return new Date(now.getTime() + NEARBY_TTL_MS);
}
