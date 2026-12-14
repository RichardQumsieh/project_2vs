/**
 * Personal contact QR codes: link building and parsing. Pure (no React Native) so it is unit-tested.
 *
 * A QR encodes the web link https://<web>/add/<code>, which any camera app can open (the web page
 * then offers "Open in app"). The app also accepts sophia://add/<code> and
 * com.sophia.messenger://add/<code>. The code is a random, revocable 12-symbol invite code.
 */

export const CONTACT_CODE_LENGTH = 12;
const ALPHABET = /^[A-HJ-NP-Z2-9]{12}$/;

export function normalizeContactCode(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.length > 64) return null;
  const code = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return code.length === CONTACT_CODE_LENGTH && ALPHABET.test(code) ? code : null;
}

export function contactWebLink(code: string, webUrl: string): string {
  return `${webUrl.replace(/\/+$/, "")}/add/${encodeURIComponent(code)}`;
}

export function contactAppLink(code: string): string {
  return `sophia://add/${encodeURIComponent(code)}`;
}

/** Pretty form for reading aloud or typing: ABCD-EFGH-JKMN. */
export function formatContactCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, "$1-");
}

const APP_SCHEMES = new Set(["sophia:", "com.sophia.messenger:"]);

function safeDecode(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}

/**
 * The contact code inside a scanned or opened link, or null when it isn't a Sophia contact link.
 * Accepts the web link on any https host (links shared from another deployment still work),
 * the app schemes, and a bare code typed by hand.
 */
export function parseContactLink(input: string | null | undefined): string | null {
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (!text || text.length > 512) return null;
  const bare = normalizeContactCode(text);
  if (bare && !/[/:?#]/.test(text)) return bare;

  const schemeMatch = /^([a-z][a-z0-9+.-]*:)\/\/([^?#]*)/i.exec(text) ?? /^([a-z][a-z0-9+.-]*:)([^?#]*)/i.exec(text);
  if (!schemeMatch) return null;
  const scheme = schemeMatch[1]!.toLowerCase();
  const rest = schemeMatch[2]!;
  let segments: string[];
  if (scheme === "https:" || scheme === "http:") {
    // rest = host[:port]/path
    const slash = rest.indexOf("/");
    if (slash < 0) return null;
    segments = rest.slice(slash + 1).split("/");
  } else if (APP_SCHEMES.has(scheme)) {
    segments = rest.replace(/^\/+/, "").split("/");
    // sophia:///add/CODE and sophia://add/CODE both land here.
  } else {
    return null;
  }
  segments = segments.filter((part) => part.length > 0).map(safeDecode);
  if (segments.length !== 2 || segments[0]!.toLowerCase() !== "add") return null;
  return normalizeContactCode(segments[1]);
}

export type ContactPreview = {
  user: { id: string; username: string; displayName: string | null; avatarUrl: string | null };
  self: boolean;
  conversationId: string | null;
};

/** Friendly copy for the preview card's main button. */
export function contactActionLabel(preview: Pick<ContactPreview, "self" | "conversationId">): string {
  if (preview.self) return "This is your own code";
  return preview.conversationId ? "Open chat" : "Add";
}

/** Friendly copy for lookup failures. */
export function contactLookupError(status: number, serverMessage?: string): string {
  if (status === 404) return serverMessage || "This QR code is no longer active. Ask them for their new code.";
  if (status === 429) return "Too many tries. Please wait a minute and scan again.";
  if (status === 401 || status === 403) return "Please sign in again to add people.";
  if (status === 0) return "Can't reach Sophia. Check your connection and try again.";
  if (status === 404 || status >= 500) return "Sophia couldn't look up this code right now. Try again in a moment.";
  return serverMessage || "Sophia couldn't look up this code right now. Try again in a moment.";
}
