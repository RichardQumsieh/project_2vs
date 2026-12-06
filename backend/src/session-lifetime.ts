/**
 * A signed-in session lasts until the user signs out or the session is revoked from the server
 * (sessions are still checked against the database on every request, so revoking works at once).
 * The long lifetime is what lets the apps keep the E2EE keys unlocked without password prompts.
 */
export const SESSION_LIFETIME_DAYS = 90;
export const SESSION_LIFETIME_SECONDS = SESSION_LIFETIME_DAYS * 24 * 60 * 60;
export const SESSION_LIFETIME_MS = SESSION_LIFETIME_SECONDS * 1000;
export const SESSION_JWT_EXPIRATION = `${SESSION_LIFETIME_DAYS}d`;
