/**
 * Live whereabouts while the app is open (foreground only; no background location permission).
 * One runner per journey. It stops by itself at the share's auto-stop time, when the server says
 * sharing is off, or when the person turns it off. Coarse sharing asks the OS for a low-accuracy
 * fix, and the server rounds it again (~1 km).
 */
import * as Location from "expo-location";
import { withExternalActivity } from "./app-lock";
import { journeysApi } from "./journeys-api";
import { shouldSendPosition, type LocationPrecision } from "./journey-model";

type Runner = { precision: LocationPrecision; expiresAt: number; sub: Location.LocationSubscription | null; timer: ReturnType<typeof setTimeout> | null; last: { lat: number; lng: number; at: number } | null };
const runners = new Map<string, Runner>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };

export function subscribeLiveRunners(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function isSharingLive(journeyId: string) {
  const runner = runners.get(journeyId);
  return Boolean(runner && runner.expiresAt > Date.now());
}

/** Asks for foreground location permission. Returns false when refused or location services are off. */
export async function ensureLocationPermission() {
  return withExternalActivity(async () => {
    if (!(await Location.hasServicesEnabledAsync())) return false;
    const existing = await Location.getForegroundPermissionsAsync();
    const permission = existing.granted ? existing : await Location.requestForegroundPermissionsAsync();
    return permission.granted;
  });
}

/** One position for a stop, at the requested precision. */
export async function currentPosition(precision: LocationPrecision) {
  if (!(await ensureLocationPermission())) return null;
  const position = await Location.getCurrentPositionAsync({ accuracy: precision === "precise" ? Location.Accuracy.High : Location.Accuracy.Low });
  return { lat: position.coords.latitude, lng: position.coords.longitude, accuracy: position.coords.accuracy ?? undefined };
}

export function stopLiveRunner(journeyId: string) {
  const runner = runners.get(journeyId);
  if (!runner) return;
  runner.sub?.remove();
  if (runner.timer) clearTimeout(runner.timer);
  runners.delete(journeyId);
  notify();
}

export async function startLiveRunner(journeyId: string, precision: LocationPrecision, expiresAtIso: string) {
  stopLiveRunner(journeyId);
  const expiresAt = Date.parse(expiresAtIso);
  const runner: Runner = { precision, expiresAt, sub: null, timer: null, last: null };
  runners.set(journeyId, runner);
  runner.timer = setTimeout(() => stopLiveRunner(journeyId), Math.max(0, expiresAt - Date.now()));
  notify();
  const send = async (coords: { latitude: number; longitude: number; accuracy: number | null }) => {
    if (runners.get(journeyId) !== runner) return;
    if (Date.now() >= runner.expiresAt) { stopLiveRunner(journeyId); return; }
    const next = { lat: coords.latitude, lng: coords.longitude };
    if (!shouldSendPosition(runner.last, next, Date.now(), runner.precision)) return;
    runner.last = { ...next, at: Date.now() };
    try {
      await journeysApi.sendPosition(journeyId, { ...next, ...(coords.accuracy !== null ? { accuracy: coords.accuracy } : {}) });
    } catch (error) {
      if ((error as { status?: number }).status === 409 || (error as { status?: number }).status === 404) stopLiveRunner(journeyId);
    }
  };
  runner.sub = await Location.watchPositionAsync(
    { accuracy: precision === "precise" ? Location.Accuracy.High : Location.Accuracy.Low, timeInterval: 20_000, distanceInterval: precision === "precise" ? 25 : 250 },
    (position) => { void send(position.coords); },
  );
  if (runners.get(journeyId) !== runner) runner.sub.remove();
}
