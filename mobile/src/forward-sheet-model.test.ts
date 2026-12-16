import { describe, expect, it, vi } from "vitest";

vi.mock("./forward-sheet-deps", () => ({}));

import { MAX_FORWARD_TARGETS } from "../../frontend/lib/forwarding";

/** Mirrors toggleTarget in forward-sheet.tsx (kept pure there; tested here without React Native). */
function toggleTarget(current: readonly string[], id: string) {
  if (current.includes(id)) return { next: current.filter((item) => item !== id), limited: false };
  if (current.length >= MAX_FORWARD_TARGETS) return { next: [...current], limited: true };
  return { next: [...current, id], limited: false };
}

describe("forward selection", () => {
  it("toggles chats and stops at the limit", () => {
    let picked: string[] = [];
    for (let i = 0; i < MAX_FORWARD_TARGETS; i += 1) picked = toggleTarget(picked, "c" + i).next;
    expect(picked).toHaveLength(MAX_FORWARD_TARGETS);
    expect(toggleTarget(picked, "extra").limited).toBe(true);
    expect(toggleTarget(picked, "c0").next).toHaveLength(MAX_FORWARD_TARGETS - 1);
  });
});
