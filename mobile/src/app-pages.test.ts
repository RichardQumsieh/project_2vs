import { describe, expect, it } from "vitest";
import { SUBPAGE_TITLES, TABS, isSubpage, isTab, pageForNavTarget, subpageParent } from "./app-pages";

describe("app pages", () => {
  it("has only Inbox and You in the bottom bar (Plan was removed)", () => {
    expect(TABS).toEqual(["inbox", "you"]);
    expect(isTab("plan")).toBe(false);
    expect(isTab("inbox")).toBe(true);
  });

  it("sends saved mini-app links to Today or Plan to Inbox, where the Daily brief lives", () => {
    expect(pageForNavTarget("today")).toBe("inbox");
    expect(pageForNavTarget("plan")).toBe("inbox");
    expect(pageForNavTarget("inbox")).toBe("inbox");
  });

  it("keeps the other nav targets as before", () => {
    expect(pageForNavTarget("avatar")).toBe("avatar");
    expect(pageForNavTarget("you")).toBe("you");
    expect(pageForNavTarget("themes")).toBe("themes");
    expect(pageForNavTarget("notifications")).toBe("notifications");
    expect(pageForNavTarget("agent")).toBe("agent");
    expect(pageForNavTarget("negotiations")).toBe("negotiations");
    expect(pageForNavTarget("library")).toBe("living");
    expect(pageForNavTarget("living")).toBe("living");
  });

  it("treats every settings screen, including Usage, as a sub-page with a back button", () => {
    for (const page of ["themes", "notifications", "sophia-memory", "connected-apps", "living", "studio", "agent", "negotiations", "knowledge", "quests", "usage"]) {
      expect(isSubpage(page)).toBe(true);
      expect(SUBPAGE_TITLES[page as keyof typeof SUBPAGE_TITLES]).toBeTruthy();
    }
    expect(isSubpage("inbox")).toBe(false);
    expect(isSubpage("you")).toBe(false);
  });

  it("no longer knows the removed Ask Sophia and Connected tools pages", () => {
    expect(isSubpage("assistant")).toBe(false);
    expect(isSubpage("web")).toBe(false);
    expect(Object.values(SUBPAGE_TITLES)).not.toContain("Ask Sophia");
    expect(Object.values(SUBPAGE_TITLES)).not.toContain("Connected tools");
    expect(SUBPAGE_TITLES["connected-apps"]).toBe("Connected apps");
  });

  it("goes back to the parent page", () => {
    expect(subpageParent("knowledge")).toBe("agent");
    expect(subpageParent("themes")).toBe("you");
    expect(subpageParent("usage")).toBe("you");
  });
});
