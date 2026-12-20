import { describe, expect, it } from "vitest";
import { SUBPAGE_TITLES, TABS, isSubpage, isTab, pageForNavTarget, subpageParent, tabIndex } from "./app-pages";

describe("app pages", () => {
  it("has Inbox, Glows, Studio, Horizon and Pulse in the bottom bar, Studio beside Horizon", () => {
    expect(TABS).toEqual(["inbox", "moments", "studio", "horizon", "pulse"]);
    expect(tabIndex("studio")).toBe(2);
    expect(tabIndex("horizon")).toBe(3);
    expect(isTab("moments")).toBe(true);
    expect(isTab("studio")).toBe(true);
    expect(isTab("horizon")).toBe(true);
    expect(isTab("pulse")).toBe(true);
    expect(isTab("you")).toBe(false);
    expect(isSubpage("moments")).toBe(false);
    expect(isSubpage("studio")).toBe(false);
    expect(isSubpage("pulse")).toBe(false);
    expect(isSubpage("you")).toBe(true);
    expect(isTab("plan")).toBe(false);
    expect(isTab("inbox")).toBe(true);
  });

  it("sends saved mini-app links to Today or Plan to Inbox, where the Daily brief lives", () => {
    expect(pageForNavTarget("today")).toBe("inbox");
    expect(pageForNavTarget("plan")).toBe("inbox");
    expect(pageForNavTarget("inbox")).toBe("inbox");
  });

  it("opens Moments for Glows and Journeys links, Studio for Living Studio, and Pulse for the magazine", () => {
    expect(pageForNavTarget("moments")).toBe("moments");
    expect(pageForNavTarget("glows")).toBe("moments");
    expect(pageForNavTarget("journeys")).toBe("moments");
    expect(pageForNavTarget("studio")).toBe("studio");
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
    expect(pageForNavTarget("memory")).toBe("sophia-memory");
    expect(pageForNavTarget("capsules")).toBe("capsules");
  });

  it("treats You and every settings screen, including Usage, as a sub-page with a back button", () => {
    for (const page of ["you", "themes", "notifications", "sophia-memory", "connected-apps", "living", "agent", "negotiations", "knowledge", "quests", "usage", "capsules"]) {
      expect(isSubpage(page)).toBe(true);
      expect(SUBPAGE_TITLES[page as keyof typeof SUBPAGE_TITLES]).toBeTruthy();
    }
    expect(isSubpage("inbox")).toBe(false);
    expect(isSubpage("studio")).toBe(false);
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
    expect(subpageParent("you")).toBe("inbox");
    expect(subpageParent("capsules")).toBe("you");
  });
});
