/** Pure logic for the guided "New group" flow: members, then details, then review. */

export type GroupCreateStep = "members" | "details" | "review";
export const GROUP_CREATE_STEPS: GroupCreateStep[] = ["members", "details", "review"];

/** Groups hold at most 8 members including the creator (MLS small-group limit). */
export const GROUP_MAX_MEMBERS = 8;
export const GROUP_MIN_OTHERS = 2;
export const GROUP_NAME_MAX = 80;
export const GROUP_DESCRIPTION_MAX = 500;

export type GroupDraft = {
  memberIds: readonly string[];
  name: string;
  description: string;
  photoBase64: string | null;
};

export function toggleMember(selected: readonly string[], userId: string): string[] {
  if (selected.includes(userId)) return selected.filter((id) => id !== userId);
  if (selected.length >= GROUP_MAX_MEMBERS - 1) return [...selected];
  return [...selected, userId];
}

export type StepCheck = { ok: true } | { ok: false; reason: "members" | "name" };

export function checkStep(step: GroupCreateStep, draft: GroupDraft): StepCheck {
  if (step === "members") {
    return draft.memberIds.length >= GROUP_MIN_OTHERS ? { ok: true } : { ok: false, reason: "members" };
  }
  const name = draft.name.trim();
  if (!name || name.length > GROUP_NAME_MAX) return { ok: false, reason: "name" };
  if (draft.memberIds.length < GROUP_MIN_OTHERS) return { ok: false, reason: "members" };
  return { ok: true };
}

export function nextStep(step: GroupCreateStep): GroupCreateStep {
  const index = GROUP_CREATE_STEPS.indexOf(step);
  return GROUP_CREATE_STEPS[Math.min(index + 1, GROUP_CREATE_STEPS.length - 1)]!;
}

export function previousStep(step: GroupCreateStep): GroupCreateStep | null {
  const index = GROUP_CREATE_STEPS.indexOf(step);
  return index <= 0 ? null : GROUP_CREATE_STEPS[index - 1]!;
}

/** Body for POST /conversations/group. Only call after checkStep("review") passes. */
export function createGroupBody(draft: GroupDraft) {
  const description = draft.description.trim().slice(0, GROUP_DESCRIPTION_MAX);
  return {
    memberUserIds: [...draft.memberIds],
    title: draft.name.trim(),
    ...(description ? { description } : {}),
  };
}

/** Initials for a group without a photo: first letters of the first two words. */
export function groupInitials(title: string | null | undefined): string {
  const words = (title ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "#";
  const letters = words.slice(0, 2).map((word) => Array.from(word)[0] ?? "").join("");
  return letters.toLocaleUpperCase() || "#";
}
