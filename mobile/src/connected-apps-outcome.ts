import type { ConnectionProvider } from "./sophia-agent-api";

/** Reads the status the server callback put on the deep link. */
export function connectOutcome(url: string | null | undefined) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const status = parsed.searchParams.get("status");
    if (!status) return null;
    return {
      provider: parsed.searchParams.get("provider"),
      ok: status === "connected",
      reason: parsed.searchParams.get("reason"),
      detail: parsed.searchParams.get("detail"),
    };
  } catch {
    return null;
  }
}

/**
 * When the sign-in browser closes without handing back the deep link (the person
 * closed the finish page themselves, or the browser never followed it), decide
 * from the refreshed list whether the connection actually went through.
 */
export function connectedMeanwhile(
  before: Pick<ConnectionProvider, "connected" | "status" | "connectedAt"> | null | undefined,
  after: Pick<ConnectionProvider, "connected" | "status" | "connectedAt"> | null | undefined,
): boolean {
  if (!after?.connected) return false;
  if (!before?.connected) return true;
  if (before.status !== "CONNECTED" && after.status === "CONNECTED") return true;
  return Boolean(after.connectedAt && before.connectedAt && after.connectedAt !== before.connectedAt);
}
