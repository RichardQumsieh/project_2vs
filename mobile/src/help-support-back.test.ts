import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parentView, type HelpView } from "./help-support-model";
import { goBackWithinHelp, helpBackHandler, registerHelpBack } from "./support-nav";

function mount(initial: HelpView) {
  let view = initial;
  const unregister = registerHelpBack(helpBackHandler(() => view, parentView, (next) => { view = next; }));
  return { get view() { return view; }, unregister };
}

describe("Help back navigation", () => {
  it("steps back through the thread and My tickets before leaving Help", () => {
    const help = mount({ name: "thread", ticketId: "t1", from: "tickets" });
    expect(goBackWithinHelp("help")).toBe(true);
    expect(help.view).toEqual({ name: "tickets" });
    expect(goBackWithinHelp("help")).toBe(true);
    expect(help.view).toEqual({ name: "home" });
    expect(goBackWithinHelp("help")).toBe(false);
    help.unregister();
  });

  it.each<HelpView>([
    { name: "contact" },
    { name: "sent", ticketId: "t1", reference: "S-0001" },
    { name: "tickets" },
    { name: "thread", ticketId: "t1", from: "notification" },
    { name: "thread", ticketId: "t1", from: "sent" },
  ])("returns from $name to the Help root, then leaves", (initial) => {
    const help = mount(initial);
    expect(goBackWithinHelp("help")).toBe(true);
    expect(help.view).toEqual({ name: "home" });
    expect(goBackWithinHelp("help")).toBe(false);
    help.unregister();
  });

  it("ignores other pages and unmounted screens", () => {
    const help = mount({ name: "contact" });
    expect(goBackWithinHelp("usage")).toBe(false);
    expect(help.view).toEqual({ name: "contact" });
    help.unregister();
    expect(goBackWithinHelp("help")).toBe(false);
  });

  it("is used by the app shell for Android back and the header back button", () => {
    const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
    const shellBack = app.slice(app.indexOf("function goBack()"), app.indexOf("function openConversation("));
    expect(shellBack.indexOf("goBackWithinHelp(page)")).toBeGreaterThan(-1);
    expect(shellBack.indexOf("goBackWithinHelp(page)")).toBeLessThan(shellBack.indexOf("const parent = parentOf(page)"));
    expect(app).toContain("if (isSubpage) { dismissKeyboard(); goBack(); return true; }");
    const screen = readFileSync(new URL("./help-support-screen.tsx", import.meta.url), "utf8");
    expect(screen).toContain("registerHelpBack(");
    // A second Android listener loses to the shell, which re-registers on every render.
    expect(screen).not.toContain("BackHandler.addEventListener");
  });
});
