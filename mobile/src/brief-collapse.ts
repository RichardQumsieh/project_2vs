/**
 * Remembers whether the Daily brief card at the top of Inbox is collapsed.
 * Pure parse/serialize plus a tiny store with injectable storage, so it is unit-tested without native modules.
 */

export const BRIEF_COLLAPSE_KEY = "sophia.daily_brief_collapsed";

/** Stored "0" = expanded, "1" = collapsed. Anything else (first run) = collapsed, as the card always started. */
export function parseBriefCollapsed(raw: string | null | undefined): boolean {
  return raw !== "0";
}

export function serializeBriefCollapsed(collapsed: boolean): string {
  return collapsed ? "1" : "0";
}

export type BriefCollapseStorage = {
  get: () => Promise<string | null>;
  set: (value: string) => Promise<void>;
};

export function createBriefCollapseStore(storage: BriefCollapseStorage) {
  let collapsed = true;
  let loaded = false;
  // A tap before the stored value arrives wins over the stored value.
  let touched = false;
  const listeners = new Set<(collapsed: boolean) => void>();
  const publish = () => { for (const listener of listeners) listener(collapsed); };
  return {
    current: () => collapsed,
    isLoaded: () => loaded,
    async load(): Promise<boolean> {
      if (!loaded) {
        let raw: string | null = null;
        try { raw = await storage.get(); } catch { raw = null; }
        loaded = true;
        if (!touched) {
          const next = parseBriefCollapsed(raw);
          if (next !== collapsed) { collapsed = next; publish(); }
        }
      }
      return collapsed;
    },
    set(next: boolean) {
      touched = true;
      if (next !== collapsed) { collapsed = next; publish(); }
      void storage.set(serializeBriefCollapsed(next)).catch(() => undefined);
    },
    toggle() { this.set(!collapsed); },
    subscribe(listener: (collapsed: boolean) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
