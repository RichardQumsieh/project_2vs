import { describe, expect, it } from "vitest";
import { firstLink } from "../../frontend/lib/link-preview";
import { nextDismissed, shouldPreview } from "./link-preview-gate";

/** Replays what the composer does as the text changes. */
function run(texts: string[], dismissAt: number[]) {
  let dismissed: string | null = null;
  const shown: boolean[] = [];
  texts.forEach((text, index) => {
    const detected = firstLink(text);
    dismissed = nextDismissed(dismissed, detected);
    const show = shouldPreview(detected, dismissed);
    shown.push(show);
    if (show && dismissAt.includes(index)) dismissed = detected;
  });
  return shown;
}

const YT = "https://youtu.be/dQw4w9WgXcQ";

describe("composer link preview after dismiss", () => {
  it("stays hidden while the same link is typed around", () => {
    expect(run([YT, YT + " nice", "wow " + YT + " nice"], [0])).toEqual([true, false, false]);
  });
  it("comes back when the link is edited", () => {
    expect(run([YT, YT + "x"], [0])).toEqual([true, true]);
  });
  it("comes back for a different link", () => {
    expect(run([YT, "https://example.com/a"], [0])).toEqual([true, true]);
  });
  it("comes back when the link is removed and added again", () => {
    expect(run([YT, "hello", YT], [0])).toEqual([true, false, true]);
  });
  it("comes back after sending (the box empties)", () => {
    expect(run([YT, "", YT], [0])).toEqual([true, false, true]);
  });
});
