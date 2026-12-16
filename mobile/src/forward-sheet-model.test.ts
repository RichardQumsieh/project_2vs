import { describe, expect, it } from "vitest";
import { MAX_FORWARD_TARGETS } from "../../frontend/lib/forwarding";
import { toggleTarget } from "./forward-model";

describe("forward selection", () => {
  it("toggles chats and stops at the limit", () => {
    let picked: string[] = [];
    for (let i = 0; i < MAX_FORWARD_TARGETS; i += 1) picked = toggleTarget(picked, "c" + i).next;
    expect(picked).toHaveLength(MAX_FORWARD_TARGETS);
    expect(toggleTarget(picked, "extra").limited).toBe(true);
    expect(toggleTarget(picked, "c0").next).toHaveLength(MAX_FORWARD_TARGETS - 1);
  });
});
