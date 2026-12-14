import { randomInt } from "node:crypto";

/** Usernames follow the register rules: 3–24 of [a-z0-9_]. */
export const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/;

function slug(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
}

/**
 * Username ideas for a new social account, best first: the email's local part, then the name,
 * then the same with a short number. Always valid for the register rules.
 */
export function usernameCandidates(email: string | null, name: string | null, random: () => number = () => randomInt(1000, 10000)): string[] {
  const bases = [email ? slug(email.split("@")[0] ?? "") : "", name ? slug(name) : ""]
    .map((base) => base.slice(0, 18))
    .filter((base) => base.length >= 3);
  if (bases.length === 0) bases.push("sophia_user");
  const out: string[] = [];
  for (const base of bases) out.push(base);
  for (let i = 0; i < 6; i += 1) out.push(`${bases[0]}${random()}`.slice(0, 24));
  return [...new Set(out)].filter((candidate) => USERNAME_PATTERN.test(candidate));
}

/** A display name for a new account: Google's name, else the email's local part. */
export function displayNameFor(name: string | null, email: string | null): string {
  const picked = (name ?? email?.split("@")[0] ?? "").trim().slice(0, 80);
  return picked || "Sophia user";
}

export type SignInPlan =
  | { kind: "existing-identity"; userId: string }
  | { kind: "link-by-email"; userId: string }
  | { kind: "create" }
  | { kind: "unverified-email" };

/**
 * Who a verified provider identity signs in as:
 * 1. an identity we already know → its user;
 * 2. else a user with the same email, but only when the provider verified that email → link;
 * 3. else, with a verified email → a new account; without one → refuse.
 */
export function planSignIn(input: {
  identityUserId: string | null;
  emailUserId: string | null;
  emailVerified: boolean;
}): SignInPlan {
  if (input.identityUserId) return { kind: "existing-identity", userId: input.identityUserId };
  if (!input.emailVerified) return { kind: "unverified-email" };
  if (input.emailUserId) return { kind: "link-by-email", userId: input.emailUserId };
  return { kind: "create" };
}
