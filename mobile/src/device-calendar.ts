/**
 * The phone's own calendar (expo-calendar), as an offline option next to the
 * connected Google / Microsoft accounts. Off until the person allows it in
 * Settings > Connected apps (OS permission + a stored opt-in).
 */

import * as Calendar from "expo-calendar/legacy";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import type { CalendarEvent, EventPayload } from "./sophia-agent-api";

const KEY = "sophia.deviceCalendar";

export async function deviceCalendarEnabled() {
  try {
    if ((await SecureStore.getItemAsync(KEY)) !== "on") return false;
    const permission = await Calendar.getCalendarPermissionsAsync();
    return permission.granted;
  } catch {
    return false;
  }
}

/** Ask the OS, then remember the opt-in. Returns whether it is now on. */
export async function setDeviceCalendarEnabled(on: boolean) {
  if (!on) {
    await SecureStore.setItemAsync(KEY, "off");
    return false;
  }
  const permission = await Calendar.requestCalendarPermissionsAsync();
  await SecureStore.setItemAsync(KEY, permission.granted ? "on" : "off");
  return permission.granted;
}

async function calendars() {
  return Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
}

async function writableCalendar() {
  if (Platform.OS === "ios") {
    try { return (await Calendar.getDefaultCalendarAsync()).id; } catch { /* fall through */ }
  }
  const list = await calendars();
  const writable = list.filter((entry) => entry.allowsModifications);
  const owner = writable.find((entry) => entry.isPrimary) ?? writable.find((entry) => entry.accessLevel === Calendar.CalendarAccessLevel.OWNER) ?? writable[0];
  return owner?.id ?? null;
}

function view(event: Calendar.Event): CalendarEvent {
  return {
    id: `device:${event.id}`,
    provider: "phone",
    title: event.title || "(busy)",
    start: new Date(event.startDate).toISOString(),
    end: new Date(event.endDate).toISOString(),
    allDay: Boolean(event.allDay),
    location: event.location || null,
    attendees: [],
    link: null,
  };
}

export async function listDeviceEvents(from: string, to: string): Promise<CalendarEvent[] | null> {
  if (!(await deviceCalendarEnabled())) return null;
  const ids = (await calendars()).map((entry) => entry.id);
  if (ids.length === 0) return [];
  const events = await Calendar.getEventsAsync(ids, new Date(from), new Date(to));
  return events.map(view);
}

export async function createDeviceEvent(event: EventPayload): Promise<CalendarEvent | null> {
  if (!(await deviceCalendarEnabled())) return null;
  const calendarId = await writableCalendar();
  if (!calendarId || !event.start || !event.end) return null;
  const details = {
    title: event.title ?? "Event",
    startDate: new Date(event.start),
    endDate: new Date(event.end),
    location: event.location,
    notes: event.description,
    timeZone: event.timeZone,
    allDay: event.allDay,
  };
  const id = await Calendar.createEventAsync(calendarId, details);
  return { id: `device:${id}`, provider: "phone", title: details.title, start: details.startDate.toISOString(), end: details.endDate.toISOString(), allDay: Boolean(details.allDay), location: details.location ?? null, attendees: [], link: null };
}

export async function updateDeviceEvent(id: string, change: EventPayload): Promise<CalendarEvent | null> {
  if (!(await deviceCalendarEnabled())) return null;
  const raw = id.replace(/^device:/, "");
  const details: Partial<Calendar.Event> = {};
  if (change.title) details.title = change.title;
  if (change.start) details.startDate = new Date(change.start);
  if (change.end) details.endDate = new Date(change.end);
  if (change.location !== undefined) details.location = change.location;
  if (change.description !== undefined) details.notes = change.description;
  await Calendar.updateEventAsync(raw, details);
  return view(await Calendar.getEventAsync(raw));
}
