/** Contact QR links opened in the browser: /add/<code>. Pure helpers, unit tested. */

export const RELEASES_URL = "https://github.com/RichardQumsieh/project_2vs/releases/latest";

export function normalizeContactCode(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.length > 64) return null;
  let value = raw;
  try { value = decodeURIComponent(raw); } catch { /* keep raw */ }
  const code = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /^[A-HJ-NP-Z2-9]{12}$/.test(code) ? code : null;
}

export function appContactLink(code: string): string {
  return `sophia://add/${encodeURIComponent(code)}`;
}

export function formatContactCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, "$1-");
}
