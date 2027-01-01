import { describe, expect, it } from "vitest";
import {
  checkStep, createGroupBody, groupInitials, nextStep, previousStep, toggleMember,
} from "./group-create-model";
import { localizedSystemText } from "./group-system-text";
import { encodeSystemPayload, parseChatPayload } from "../../frontend/lib/chat-payload";

describe("guided new group flow", () => {
  it("needs at least two other people before leaving the members step", () => {
    expect(checkStep("members", { memberIds: ["a"], name: "", description: "", photoBase64: null })).toEqual({ ok: false, reason: "members" });
    expect(checkStep("members", { memberIds: ["a", "b"], name: "", description: "", photoBase64: null })).toEqual({ ok: true });
  });

  it("requires a group name on the details and review steps", () => {
    expect(checkStep("details", { memberIds: ["a", "b"], name: "   ", description: "", photoBase64: null })).toEqual({ ok: false, reason: "name" });
    expect(checkStep("review", { memberIds: ["a", "b"], name: "Family", description: "", photoBase64: null })).toEqual({ ok: true });
  });

  it("moves forward and back through members, details, review", () => {
    expect(nextStep("members")).toBe("details");
    expect(nextStep("details")).toBe("review");
    expect(nextStep("review")).toBe("review");
    expect(previousStep("review")).toBe("details");
    expect(previousStep("members")).toBeNull();
  });

  it("caps a group at 8 members including you", () => {
    let selected: string[] = [];
    for (const id of ["a", "b", "c", "d", "e", "f", "g", "h"]) selected = toggleMember(selected, id);
    expect(selected).toHaveLength(7);
    expect(toggleMember(selected, "a")).toHaveLength(6);
  });

  it("sends a trimmed name and description", () => {
    expect(createGroupBody({ memberIds: ["a", "b"], name: "  Family ", description: " Weekend plans ", photoBase64: null }))
      .toEqual({ memberUserIds: ["a", "b"], title: "Family", description: "Weekend plans" });
    expect(createGroupBody({ memberIds: ["a", "b"], name: "Work", description: "  ", photoBase64: null }))
      .toEqual({ memberUserIds: ["a", "b"], title: "Work" });
  });

  it("builds initials for groups without a photo", () => {
    expect(groupInitials("Family trip")).toBe("FT");
    expect(groupInitials("  عائلة ")).toBe("ع");
    expect(groupInitials("")).toBe("#");
  });
});

describe("group system messages", () => {
  it("round-trips the new photo and description events", () => {
    for (const event of ["photo_changed", "photo_removed", "description_changed", "promoted", "demoted"] as const) {
      const parsed = parseChatPayload(encodeSystemPayload({ event, actor: "Sara", target: "Omar" }));
      expect(parsed.type).toBe("system");
      if (parsed.type === "system") expect(parsed.event).toBe(event);
    }
  });

  it("localizes system messages in Arabic and keeps English otherwise", () => {
    expect(localizedSystemText({ event: "photo_changed", actor: "Sara" }, "en")).toBe("Sara changed the group photo");
    expect(localizedSystemText({ event: "photo_changed", actor: "Sara" }, "ar")).toBe("Sara غيّر صورة المجموعة");
    expect(localizedSystemText({ event: "description_changed", actor: "Sara" }, "ar")).toBe("Sara غيّر وصف المجموعة");
    expect(localizedSystemText({ event: "added", actor: "Sara", target: "Omar" }, "ar")).toBe("Sara أضاف Omar");
    expect(localizedSystemText({ event: "renamed", actor: "Sara", title: "Family" }, "en")).toBe("Sara named the group “Family”");
  });
});
