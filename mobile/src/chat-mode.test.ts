import { describe, expect, it, vi } from "vitest";

const storeMap = new Map<string, string>();
vi.mock("expo-secure-store", () => ({
  getItem: (key: string) => storeMap.get(key) ?? null,
  setItem: (key: string, val: string) => { storeMap.set(key, val); },
}));

import {
  DEFAULT_VIEW_MODE,
  normalizeViewMode,
  sophiaViewModeStore,
  viewModeStorageKey,
} from "./chat-mode";

describe("chat-mode per-user persistence", () => {
  it("normalizes unknown values to studio and accepts chat", () => {
    expect(normalizeViewMode(undefined)).toBe(DEFAULT_VIEW_MODE);
    expect(normalizeViewMode(null)).toBe("studio");
    expect(normalizeViewMode("other")).toBe("studio");
    expect(normalizeViewMode("chat")).toBe("chat");
  });

  it("scopes storage keys per user and remembers each user's preference", () => {
    storeMap.clear();
    expect(viewModeStorageKey("user-1")).toBe("sophia_view_mode_v1_user-1");
    expect(viewModeStorageKey("user-2")).toBe("sophia_view_mode_v1_user-2");

    sophiaViewModeStore.set("chat", "user-1");
    expect(sophiaViewModeStore.loadForUser("user-1")).toBe("chat");

    // Different user defaults to studio
    expect(sophiaViewModeStore.loadForUser("user-2")).toBe("studio");

    // Switching back to user-1 restores chat
    expect(sophiaViewModeStore.loadForUser("user-1")).toBe("chat");
  });
});
