/**
 * Per-conversation send routing (recipient devices + account-archive keys), cached in memory.
 *
 * Every direct message used to fetch both lists over HTTP before it could even be encrypted:
 * two serial round trips per message. They rarely change, and the server re-checks the exact
 * device set and archive keys on every send (409 when stale), so a cached copy can never make a
 * message reach a revoked device or skip a member: a stale cache only costs one refetch + retry.
 * Nothing secret is cached here: device ids, usernames and public keys only.
 */
export type RoutingCache<T> = {
  get(key: string, options?: { fresh?: boolean }): Promise<T>;
  invalidate(key: string): void;
  clear(): void;
};

export function createRoutingCache<T>(
  load: (key: string) => Promise<T>,
  options: { ttlMs?: number; now?: () => number; maxEntries?: number } = {},
): RoutingCache<T> {
  const ttlMs = options.ttlMs ?? 120_000;
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? 64;
  const entries = new Map<string, { value: T; at: number }>();
  const inflight = new Map<string, Promise<T>>();
  let generation = 0;

  return {
    async get(key, getOptions = {}) {
      const hit = entries.get(key);
      if (!getOptions.fresh && hit && now() - hit.at < ttlMs) return hit.value;
      if (!getOptions.fresh) {
        const pending = inflight.get(key);
        if (pending) return pending;
      }
      const startedIn = generation;
      const request = load(key).then((value) => {
        // A clear() (lock / sign-out) while loading must not repopulate the cache.
        if (startedIn === generation) {
          entries.delete(key);
          entries.set(key, { value, at: now() });
          while (entries.size > maxEntries) {
            const oldest = entries.keys().next().value;
            if (oldest === undefined) break;
            entries.delete(oldest);
          }
        }
        return value;
      }).finally(() => {
        if (inflight.get(key) === request) inflight.delete(key);
      });
      inflight.set(key, request);
      return request;
    },
    invalidate(key) {
      entries.delete(key);
      inflight.delete(key);
    },
    clear() {
      generation += 1;
      entries.clear();
      inflight.clear();
    },
  };
}

/** True for the server's "your device list / archive keys are stale, refresh and retry" answer. */
export function isStaleRoutingError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const status = (error as { status?: unknown }).status;
  const message = error instanceof Error ? error.message : String((error as { message?: unknown }).message ?? "");
  if (status !== 409 && !/\b409\b/.test(message)) return false;
  return /device list changed|archive keys changed|needs an active messaging device/i.test(message);
}
