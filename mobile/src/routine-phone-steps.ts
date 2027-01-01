/**
 * Finishes routine steps that were parked because they need the calendar and no
 * Google/Outlook calendar is connected. Runs when the app opens: reads the
 * phone's own calendar (only if the person allowed it) and sends the events
 * back so the server can finish the routine honestly.
 */
import { sophiaRoutinesApi } from "./sophia-docs-routines-api";
import { listDeviceEvents } from "./device-calendar";

let running: Promise<number> | null = null;

export function finishRoutinePhoneSteps(cookie: string): Promise<number> {
  if (running) return running;
  running = (async () => {
    let finished = 0;
    const { steps } = await sophiaRoutinesApi.phoneSteps(cookie);
    for (const step of steps) {
      let events: Awaited<ReturnType<typeof listDeviceEvents>> = null;
      try {
        events = await listDeviceEvents(step.from, step.to);
      } catch {
        events = null;
      }
      await sophiaRoutinesApi.completePhoneStep(
        cookie,
        step.id,
        events === null
          ? { available: false }
          : {
              available: true,
              events: events.map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location })),
            },
      );
      finished += 1;
    }
    return finished;
  })().finally(() => {
    running = null;
  });
  return running;
}
