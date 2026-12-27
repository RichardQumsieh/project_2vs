import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { capabilitiesAr, capabilitiesEn } from "./i18n-capabilities";
import { mirrorIcon } from "./i18n-core";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const capabilities = read("./character-capabilities.ts");
const ui = read("./character-capabilities-ui.tsx");
const room = read("./avatar-room.tsx");
const toolsSource = read("../../backend/src/sophia-tools.ts");

const placeholders = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();

/** Tool names declared in the server's TOOL_SPECS. */
function serverTools(): Set<string> {
  const start = toolsSource.indexOf("TOOL_SPECS = {");
  const end = toolsSource.indexOf("export type ToolName", start);
  const block = toolsSource.slice(start, end);
  return new Set([...block.matchAll(/^  ([a-z_]+): \{/gm)].map((match) => match[1]!));
}

describe("character capabilities showcase", () => {
  it("maps every capability to tools the server really has", () => {
    const tools = serverTools();
    expect(tools.size).toBeGreaterThan(20);
    const block = capabilities.slice(capabilities.indexOf("CAPABILITY_TOOLS"), capabilities.indexOf("const INTRO_KEY"));
    const entries = [...block.matchAll(/(\w+): \[([^\]]*)\]/g)];
    expect(entries.length).toBe(14);
    for (const [, id, list] of entries) {
      const names = [...list!.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]!);
      expect(names.length, id).toBeGreaterThan(0);
      for (const name of names) expect(tools.has(name), `${id} -> ${name}`).toBe(true);
    }
  });

  it("lists a tool mapping for every capability card", () => {
    const ids = [...capabilities.matchAll(/\{ id: "(\w+)"/g)].map((match) => match[1]!);
    expect(ids).toEqual(["email", "day", "research", "music", "docs", "media", "messages", "look", "apps", "booking", "payments", "money", "documents", "routines"]);
    for (const id of ids) expect(capabilities).toContain(`  ${id}: [`);
  });

  it("does not promise reminders or Listen Together, which are not character tools", () => {
    const copy = JSON.stringify(capabilitiesEn) + JSON.stringify(capabilitiesAr);
    expect(copy).not.toMatch(/reminder|listen together/i);
    expect(copy).not.toMatch(/تذكير|الاستماع معًا/);
  });

  it("has matching English and Arabic copy with the same placeholders", () => {
    expect(Object.keys(capabilitiesAr).sort()).toEqual(Object.keys(capabilitiesEn).sort());
    for (const key of Object.keys(capabilitiesEn) as (keyof typeof capabilitiesEn)[]) {
      expect(placeholders(capabilitiesAr[key]), key).toEqual(placeholders(capabilitiesEn[key]));
      expect(capabilitiesAr[key].trim().length, key).toBeGreaterThan(0);
      expect(capabilitiesAr[key], key).toMatch(/\p{Script=Arabic}/u);
    }
  });

  it("points directional arrows the right way in Arabic", () => {
    expect(room).toContain('dirIcon("chevron-forward")');
    expect(ui).toContain('dirIcon("arrow-forward")');
    expect(ui).not.toMatch(/name="arrow-forward"/);
    expect(mirrorIcon("chevron-forward", true)).toBe("chevron-back");
    expect(mirrorIcon("arrow-forward", true)).toBe("arrow-back");
  });

  it("uses timed easing only, no springs", () => {
    expect(ui).toContain("withTiming");
    expect(ui).not.toMatch(/withSpring|withDecay/);
  });
});
