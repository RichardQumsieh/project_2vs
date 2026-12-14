import { describe, expect, it } from "vitest";
import { ar } from "./i18n-ar";
import { mirrorIcon, needsDirectionChange, resolveLanguage, translate } from "./i18n-core";
import { en } from "./i18n-en";

const placeholders = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();

describe("mobile i18n", () => {
  it("has the same keys in English and Arabic", () => {
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
  });

  it("keeps every placeholder and translates every string", () => {
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(placeholders(ar[key]), key).toEqual(placeholders(en[key]));
      expect(ar[key].trim().length, key).toBeGreaterThan(0);
    }
    expect(translate("ar", "settings.language")).toBe("اللغة");
    expect(translate("ar", "message.seeMore")).toMatch(/\p{Script=Arabic}/u);
    expect(translate("en", "app.peopleSelected", { count: 3 })).toBe("3/7 people selected");
  });

  it("defaults to Arabic only on Arabic phones and honours a saved choice", () => {
    expect(resolveLanguage(null, "ar")).toBe("ar");
    expect(resolveLanguage(undefined, "en")).toBe("en");
    expect(resolveLanguage(null, null)).toBe("en");
    expect(resolveLanguage("en", "ar")).toBe("en");
    expect(resolveLanguage("ar", "fr")).toBe("ar");
    expect(resolveLanguage("de", "fr")).toBe("en");
  });

  it("mirrors direction and arrows for Arabic", () => {
    expect(needsDirectionChange("ar", false)).toBe(true);
    expect(needsDirectionChange("en", false)).toBe(false);
    expect(mirrorIcon("chevron-forward", true)).toBe("chevron-back");
    expect(mirrorIcon("arrow-back", false)).toBe("arrow-back");
  });

  it("has no religious references in the copy", () => {
    const all = JSON.stringify(en) + JSON.stringify(ar);
    expect(all).not.toMatch(/ramadan|islam|halal|رمضان/i);
  });
});
