/** Continuous studio fader math. Volume is linear gain; 0 dB is unity, +3 dB is the top. */

export const FADER_MIN_DB = -60;
export const FADER_MAX_DB = 3;
export const FADER_UNITY = 1;

export function clampFader(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function dbFromGain(gain: number): number {
  if (!Number.isFinite(gain) || gain <= 0.001) return Number.NEGATIVE_INFINITY;
  return 20 * Math.log10(gain);
}

export function gainFromDb(db: number): number {
  if (!Number.isFinite(db) || db <= FADER_MIN_DB) return 0;
  return Math.pow(10, Math.min(FADER_MAX_DB, db) / 20);
}

export function formatFaderDb(gain: number): string {
  const db = dbFromGain(gain);
  if (!Number.isFinite(db)) return "-∞";
  const rounded = Math.round(db * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)} dB`;
}

/** Map a 0..1 drag position (bottom to top) onto gain covering -∞ .. +3 dB. */
export function gainFromFaderPosition(position: number): number {
  const t = clampFader(position, 0, 1);
  if (t <= 0.02) return 0;
  const db = FADER_MIN_DB + t * (FADER_MAX_DB - FADER_MIN_DB);
  return gainFromDb(db);
}

export function faderPositionFromGain(gain: number): number {
  if (!Number.isFinite(gain) || gain <= 0.001) return 0;
  const db = clampFader(dbFromGain(gain), FADER_MIN_DB, FADER_MAX_DB);
  return (db - FADER_MIN_DB) / (FADER_MAX_DB - FADER_MIN_DB);
}

export function faderFromVerticalDrag(startGain: number, dy: number, height = 148): number {
  const start = faderPositionFromGain(startGain);
  return gainFromFaderPosition(start - dy / Math.max(48, height));
}

export function resetFaderGain() {
  return FADER_UNITY;
}

export type MixFlags = { mute: boolean; solo: boolean };

export function trackAudible(row: MixFlags, anySolo: boolean): boolean {
  if (row.mute) return false;
  if (anySolo && !row.solo) return false;
  return true;
}

export function toggleMute<T extends MixFlags>(row: T): T {
  return { ...row, mute: !row.mute };
}

export function toggleSolo<T extends MixFlags>(row: T): T {
  return { ...row, solo: !row.solo };
}
