import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ANDROID_QUERY_PACKAGES, ANDROID_QUERY_SCHEMES, APP_REGISTRY, openPlan, planAppLink, type LinkingLike } from "./app-links";
import { findFreeSlots, zoneOffsetMinutes } from "./free-time";

function linking(installed: (url: string) => boolean, failing: string[] = []): LinkingLike & { opened: string[] } {
  const opened: string[] = [];
  return {
    opened,
    canOpenURL: async (url) => installed(url),
    openURL: async (url) => { if (failing.some((prefix) => url.startsWith(prefix))) throw new Error("no"); opened.push(url); },
    sendIntent: async (action) => { opened.push(action); },
  };
}

describe("app link registry", () => {
  it("covers the 14 apps", () => {
    expect(Object.keys(APP_REGISTRY)).toHaveLength(14);
  });

  it("builds deep links with web fallbacks", () => {
    expect(planAppLink({ app: "whatsapp", phone: "+962 79-123 4567", text: "On my way" }).candidates).toEqual([
      "whatsapp://send?phone=962791234567&text=On%20my%20way",
      "https://wa.me/962791234567?text=On%20my%20way",
    ]);
    expect(planAppLink({ app: "maps", action: "directions", query: "Rainbow Street, Amman", mode: "walking" }).candidates[1]).toBe("https://www.google.com/maps/dir/?api=1&destination=Rainbow%20Street%2C%20Amman&travelmode=walking");
    expect(planAppLink({ app: "youtube", query: "https://youtu.be/dQw4w9WgXcQ" }).candidates[0]).toBe("vnd.youtube:dQw4w9WgXcQ");
    expect(planAppLink({ app: "youtube", query: "lofi beats" }).candidates[0]).toContain("search_query=lofi%20beats");
    expect(planAppLink({ app: "x", query: "@nvidia" }).candidates).toEqual(["twitter://user?screen_name=nvidia", "https://x.com/nvidia"]);
    expect(planAppLink({ app: "email", to: "ada@x.com", subject: "Hi", text: "Hello there" }).candidates[0]).toBe("mailto:ada@x.com?subject=Hi&body=Hello%20there");
    expect(planAppLink({ app: "sms", phone: "+1 555 0100", text: "hi" }).candidates[0]).toBe("sms:+15550100?body=hi");
    expect(planAppLink({ app: "spotify", query: "Fairuz" }).candidates[0]).toBe("spotify:search:Fairuz");
    expect(planAppLink({ app: "camera" }).intent).toBe("android.media.action.STILL_IMAGE_CAMERA");
    expect(planAppLink({ app: "browser", url: "javascript:alert(1)" }).error).toBeTruthy();
  });

  it("asks before dialing a number but not for opening the dialer", () => {
    expect(planAppLink({ app: "phone", phone: "+962791234567" }).needsConfirm).toBe(true);
    expect(planAppLink({ app: "phone" }).needsConfirm).toBe(false);
    expect(planAppLink({ app: "whatsapp", phone: "1" }).needsConfirm).toBe(false);
  });

  it("checks canOpenURL, falls back to the web, then the Play Store", async () => {
    const plan = planAppLink({ app: "spotify", query: "Fairuz" });
    const installed = linking((url) => url.startsWith("spotify:"));
    expect((await openPlan(plan, installed)).via).toBe("app");
    const missing = linking(() => false);
    const web = await openPlan(plan, missing);
    expect(web.via).toBe("web");
    expect(web.summary).toContain("may not be installed");
    const noWeb = linking(() => false, ["https://"]);
    const store = await openPlan(planAppLink({ app: "whatsapp", phone: "1234" }), noWeb);
    expect(store.via).toBe("store");
    expect(noWeb.opened).toEqual(["market://details?id=com.whatsapp"]);
    expect((await openPlan(planAppLink({ app: "settings" }), linking(() => false))).via).toBe("intent");
  });

  it("declares package visibility for every registry app in the manifest and app.json", () => {
    const manifest = readFileSync(new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url), "utf8");
    const appJson = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
    for (const pkg of ANDROID_QUERY_PACKAGES) expect(manifest).toContain(`<package android:name="${pkg}"/>`);
    for (const scheme of ANDROID_QUERY_SCHEMES) expect(manifest).toContain(`android:scheme="${scheme}"`);
    expect(manifest).toContain('android:scheme="com.sophia.messenger"');
    expect(manifest).toContain("android.permission.READ_CALENDAR");
    expect(appJson.expo.scheme).toEqual(["sophia", "com.sophia.messenger"]);
    expect(appJson.expo.android.permissions).toContain("android.permission.WRITE_CALENDAR");
  });
});

describe("free time", () => {
  it("knows Amman's offset", () => {
    expect(zoneOffsetMinutes("Asia/Amman", new Date("2026-12-06T12:00:00Z"))).toBe(180);
  });

  it("finds gaps inside working hours across merged events", () => {
    const slots = findFreeSlots({
      from: "2026-12-06T09:00:00Z",
      to: "2026-12-06T16:00:00Z",
      timeZone: "Asia/Amman",
      dayStart: "12:00",
      dayEnd: "18:00",
      durationMinutes: 30,
      events: [
        { start: "2026-12-06T10:00:00Z", end: "2026-12-06T11:00:00Z" },
        { start: "2026-12-06T10:30:00Z", end: "2026-12-06T12:00:00Z" },
        { start: "2026-12-06T13:00:00Z", end: "2026-12-06T13:20:00Z" },
      ],
    });
    // Window is 09:00Z–15:00Z (12:00–18:00 Amman).
    expect(slots).toEqual([
      { start: "2026-12-06T09:00:00.000Z", end: "2026-12-06T10:00:00.000Z", minutes: 60 },
      { start: "2026-12-06T12:00:00.000Z", end: "2026-12-06T13:00:00.000Z", minutes: 60 },
      { start: "2026-12-06T13:20:00.000Z", end: "2026-12-06T15:00:00.000Z", minutes: 100 },
    ]);
  });
});
