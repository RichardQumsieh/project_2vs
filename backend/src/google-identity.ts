import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

/** Google's published signing keys for ID tokens (cached and rotated by jose). */
export const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

export type VerifiedIdentity = {
  provider: "google";
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
};

export class InvalidIdentityToken extends Error {
  constructor(message = "That sign-in didn't go through. Please try again.") {
    super(message);
    this.name = "InvalidIdentityToken";
  }
}

/** Splits "a, b,,c" into ["a","b","c"]. */
export function parseClientIds(raw: string | undefined | null): string[] {
  if (!raw) return [];
  return [...new Set(raw.split(",").map((part) => part.trim()).filter(Boolean))];
}

function claimString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Verifies a Google ID token: RS256 signature against Google's JWKS, issuer, audience (one of our
 * client IDs), expiry. Returns the stable subject and the email only when Google says it is verified.
 */
export function createGoogleVerifier(clientIds: string[], keys: JWTVerifyGetKey = createRemoteJWKSet(new URL(GOOGLE_JWKS_URL))) {
  return async function verifyGoogleIdToken(idToken: string): Promise<VerifiedIdentity> {
    if (clientIds.length === 0) throw new InvalidIdentityToken("Google sign-in is not configured.");
    let payload;
    try {
      ({ payload } = await jwtVerify(idToken, keys, {
        issuer: GOOGLE_ISSUERS,
        audience: clientIds,
        algorithms: ["RS256"],
        clockTolerance: 30,
      }));
    } catch {
      throw new InvalidIdentityToken();
    }
    const subject = claimString(payload.sub);
    if (!subject) throw new InvalidIdentityToken();
    const email = claimString(payload.email)?.toLowerCase() ?? null;
    const emailVerified = payload.email_verified === true || payload.email_verified === "true";
    return {
      provider: "google",
      subject,
      email,
      emailVerified: Boolean(email) && emailVerified,
      name: claimString(payload.name),
      picture: claimString(payload.picture),
    };
  };
}
