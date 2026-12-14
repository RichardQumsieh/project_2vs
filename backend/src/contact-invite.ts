import { randomBytes } from "node:crypto";
import { inviteCodeFromBytes, normalizeInviteCode } from "./invite-code.js";

/**
 * Personal contact QR codes. Each user has one random, revocable code (not their user id)
 * that is shown as a QR and shared as a link. Resetting replaces the code, so old
 * QR codes and links stop working.
 */

export const contactInviteCodeLength = 12;

export function generateContactInviteCode(): string {
  return inviteCodeFromBytes(randomBytes(contactInviteCodeLength));
}

/** Codes are 12 symbols from the unambiguous invite alphabet. Anything else is not a code. */
export function parseContactInviteCode(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 64) return null;
  const code = normalizeInviteCode(raw);
  return code.length === contactInviteCodeLength && /^[A-HJ-NP-Z2-9]+$/.test(code) ? code : null;
}

export function contactInvitePath(code: string): string {
  return `/add/${encodeURIComponent(code)}`;
}

export function contactInviteLinks(code: string, webOrigin: string) {
  const origin = webOrigin.replace(/\/+$/, "");
  return {
    url: origin ? `${origin}${contactInvitePath(code)}` : null,
    appUrl: `sophia://add/${encodeURIComponent(code)}`,
  };
}

export type ContactInvitePerson = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  avatarConfig?: unknown;
  greetingText?: string | null;
  greetingAnimation?: string | null;
};

export type ContactInviteStore = {
  /** The user's current code, creating one on first use. */
  getOrCreate(userId: string): Promise<string>;
  /** Replace the user's code with a new random one; old codes stop resolving. */
  reset(userId: string): Promise<string>;
  findOwner(code: string): Promise<ContactInvitePerson | null>;
  findDirectConversationId(a: string, b: string): Promise<string | null>;
};
