import { describe, expect, it, vi } from "vitest";
import type { CalendarEvent, PendingClientCall } from "./sophia-agent-api";
import { buildToolHandlers, type ToolDeps } from "./sophia-agent-tools";
import { runClientTools } from "./sophia-client-tools";
import { findFreeSlots } from "./free-time";
import { relativeTime } from "./sophia-cards-time";

function event(id: string, start: string, end: string, provider = "google"): CalendarEvent {
  return { id, provider, title: id, start, end, allDay: false, location: null, attendees: [], link: null };
}

function setup(over: Partial<ToolDeps> = {}) {
  const deps: ToolDeps = {
    loadChats: async () => [],
    openChatId: () => null,
    openMini: () => undefined,
    closeMini: () => undefined,
    isUnlocked: () => true,
    readMessages: async () => [],
    showDraft: vi.fn(),
    confirm: async () => ({ approved: true }),
    waitForThread: async () => null,
    getMedia: async () => { throw new Error("no media"); },
    waitForMedia: async () => { throw new Error("no media"); },
    encodeMedia: async () => "",
    setSetting: vi.fn(),
    startCall: vi.fn(async () => undefined),
    timeZone: () => "UTC",
    ...over,
  };
  const call = (name: PendingClientCall["name"], args: Record<string, unknown>) => runClientTools([{ id: "t1", name, args }], buildToolHandlers(deps)).then((results) => results[0]!);
  return { call, deps };
}

describe("email on the phone", () => {
  it("shows the confirm card, sends the edited body after the tap", async () => {
    const confirm = vi.fn(async () => ({ approved: true, text: "Edited body" }));
    const sendEmail = vi.fn(async () => ({ provider: "google", id: "m1" }));
    const { call } = setup({ confirm, sendEmail, connectedApps: () => ["google"] });
    const result = await call("send_email", { to: ["ada@example.com"], subject: "Lunch", body: "Draft body" });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ tool: "send_email", email: expect.objectContaining({ to: ["ada@example.com"], subject: "Lunch", account: "google" }) }));
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ body: "Edited body", subject: "Lunch" }));
    expect(result.ok).toBe(true);
    expect(result.summary).toContain("Gmail");
  });

  it("does not send when they cancel", async () => {
    const sendEmail = vi.fn();
    const { call } = setup({ confirm: async () => ({ approved: false }), sendEmail });
    const result = await call("send_email", { to: ["ada@example.com"], subject: "Lunch", body: "Hi" });
    expect(result.ok).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("points to Connected apps when the account is not connected", async () => {
    const suggestConnect = vi.fn();
    const { call } = setup({ sendEmail: async () => { throw new Error("Not connected: connect Google in Settings > Connected apps"); }, suggestConnect });
    const result = await call("send_email", { to: ["a@b.co"], subject: "x", body: "y" });
    expect(result.ok).toBe(false);
    expect(suggestConnect).toHaveBeenCalled();
    expect(result.data).toMatchObject({ not_connected: true });
  });
});

describe("other apps", () => {
  const linking = () => ({ canOpenURL: vi.fn(async () => true), openURL: vi.fn(async () => undefined) });

  it("asks before dialing a number", async () => {
    const confirm = vi.fn(async () => ({ approved: false }));
    const links = linking();
    const { call } = setup({ confirm, linking: links });
    const result = await call("open_app", { app: "phone", phone: "+962 79 000 0000" });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ tool: "open_app" }));
    expect(result.ok).toBe(false);
    expect(links.openURL).not.toHaveBeenCalled();
  });

  it("opens YouTube search without a confirm", async () => {
    const confirm = vi.fn(async () => ({ approved: true }));
    const links = linking();
    const { call } = setup({ confirm, linking: links });
    const result = await call("open_app", { app: "youtube", query: "jensen huang keynote" });
    expect(confirm).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(links.openURL).toHaveBeenCalled();
  });

  it("asks before handing a prefilled text to Messages", async () => {
    const confirm = vi.fn(async () => ({ approved: true }));
    const { call } = setup({ confirm, linking: linking() });
    await call("open_app", { app: "sms", phone: "+15551234567", text: "Running late" });
    expect(confirm).toHaveBeenCalled();
  });

  it("opens only web links in the in-app browser", async () => {
    const openLink = vi.fn(async () => undefined);
    const { call } = setup({ openLink });
    expect((await call("open_link", { url: "javascript:alert(1)" })).ok).toBe(false);
    expect((await call("open_link", { url: "https://x.com/nvidia/status/1" })).ok).toBe(true);
    expect(openLink).toHaveBeenCalledWith("https://x.com/nvidia/status/1");
  });
});

describe("calendar", () => {
  const from = "2026-12-07T00:00:00Z";
  const to = "2026-12-08T00:00:00Z";

  it("merges account and phone calendars in time order", async () => {
    const { call } = setup({
      accountEvents: async () => ({ accounts: ["google"], events: [event("standup", "2026-12-07T09:00:00Z", "2026-12-07T09:30:00Z")], errors: [] }),
      deviceEvents: async () => [event("device:dentist", "2026-12-07T08:00:00Z", "2026-12-07T08:30:00Z", "device")],
    });
    const result = await call("list_events", { from, to });
    expect(result.ok).toBe(true);
    const events = (result.data as { events: Array<{ id: string }> }).events;
    expect(events.map((entry) => entry.id)).toEqual(["device:dentist", "standup"]);
    expect(result.summary).toContain("phone calendar");
  });

  it("says not connected when there is no calendar at all", async () => {
    const suggestConnect = vi.fn();
    const { call } = setup({ accountEvents: async () => ({ accounts: [], events: [], errors: [] }), deviceEvents: async () => null, suggestConnect });
    const result = await call("list_events", { from, to });
    expect(result.ok).toBe(false);
    expect(result.data).toMatchObject({ not_connected: true });
    expect(suggestConnect).toHaveBeenCalled();
  });

  it("finds free time around busy events", async () => {
    const { call } = setup({
      accountEvents: async () => ({ accounts: ["google"], events: [event("a", "2026-12-07T09:00:00Z", "2026-12-07T12:00:00Z")], errors: [] }),
    });
    const result = await call("find_free_time", { from, to, duration_minutes: 60, day_start: "09:00", day_end: "14:00" });
    expect(result.ok).toBe(true);
    const free = (result.data as { free: Array<{ start: string; end: string }> }).free;
    expect(free[0]?.start).toBe("2026-12-07T12:00:00.000Z");
  });

  it("adds an event only after the tap, to the phone when no account is connected", async () => {
    const createDeviceEvent = vi.fn(async () => event("device:1", "2026-12-07T15:00:00Z", "2026-12-07T16:00:00Z", "device"));
    const confirm = vi.fn(async () => ({ approved: true }));
    const { call } = setup({ confirm, createDeviceEvent, connectedApps: () => [] });
    const result = await call("create_event", { title: "Gym", start: "2026-12-07T15:00:00Z", end: "2026-12-07T16:00:00Z" });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ tool: "create_event" }));
    expect(createDeviceEvent).toHaveBeenCalled();
    expect(result.ok).toBe(true);
  });

  it("free-slot math skips overlaps", () => {
    const slots = findFreeSlots({ from, to, events: [{ start: "2026-12-07T10:00:00Z", end: "2026-12-07T11:00:00Z" }], durationMinutes: 30, dayStart: "09:00", dayEnd: "12:00", timeZone: "UTC" });
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) expect(Date.parse(slot.end) <= Date.parse("2026-12-07T10:00:00Z") || Date.parse(slot.start) >= Date.parse("2026-12-07T11:00:00Z")).toBe(true);
  });
});

describe("result card time", () => {
  it("formats relative times", () => {
    const now = Date.parse("2026-12-06T12:00:00Z");
    expect(relativeTime("2026-12-06T11:30:00Z", now)).toBe("30m ago");
    expect(relativeTime("2026-12-06T09:00:00Z", now)).toBe("3h ago");
    expect(relativeTime("2026-12-05T10:00:00Z", now)).toBe("yesterday");
    expect(relativeTime(null, now)).toBe("");
  });
});
