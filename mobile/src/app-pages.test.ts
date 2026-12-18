import { describe, expect, it } from "vitest";
import { SUBPAGE_TITLES, TABS, isSubpage, isTab, pageForNavTarget, subpageParent, tabIndex } from "./app-pages";

describe("app pages", () => {
  it("has Inbox, Moments, Pulse and You in the bottom bar, You last (Plan was removed)", () => {
    expect(TABS).toEqual(["inbox", "moments", "horizon", "pulse", "you"]);
    expect(tabIndex("you")).toBe(TABS.length - 1);
    expect(isTab("moments")).toBe(true);
    expect(isTab("horizon")).toBe(true);
    expect(isTab("pulse")).toBe(true);
    expect(isSubpage("moments")).toBe(false);
    expect(isSubpage("pulse")).toBe(false);
    expect(isTab("plan")).toBe(false);
    expect(isTab("inbox")).toBe(true);
  });

  it("sends saved mini-app links to Today or Plan to Inbox, where the Daily brief lives", () => {
    expect(pageForNavTarget("today")).toBe("inbox");
    expect(pageForNavTarget("plan")).toBe("inbox");
    expect(pageForNavTarget("inbox")).toBe("inbox");
  });

  it("opens Moments for Glows and Journeys links and Pulse for the magazine", () => {
    expect(pageForNavTarget("moments")).toBe("moments");
    expect(pageForNavTarget("glows")).toBe("moments");
    expect(pageForNavTarget("journeys")).toBe("moments");
    expect(pageForNavTarget("horizon")).toBe("horizon");
    expect(pageForNavTarget("places")).toBe("horizon");
    expect(pageForNavTarget("pulse")).toBe("pulse");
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
