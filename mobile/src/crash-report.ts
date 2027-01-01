/**
 * Free, self-hosted crash reporting.
 *
 * Crashes are scrubbed on the phone, kept in a small local queue, and sent to
 * POST /telemetry/crash on Sophia's own server at the next launch (or right away
 * when the app is still running). No user id, cookie, email or message text is sent.
 */
import * as Application from "expo-application";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { WEB_URL } from "./api";
import { appLocale } from "./i18n";

export type CrashKind = "render" | "fatal" | "unhandled";

export type CrashPayload = {
  kind: CrashKind;
  message: string;
  stack: string | null;
  componentStack: string | null;
  platform: string;
  osVersion: string;
  appVersion: string | null;
  buildVersion: string | null;
  language: string;
  occurredAt: string;
};

const QUEUE_KEY = "sophia_crash_queue_v1";
const QUEUE_MAX = 5;
const API_BASE = (process.env.EXPO_PUBLIC_API_URL || "https://api.sophia-build.com").replace(/\/$/, "");
const REQUEST_ORIGIN = new URL(WEB_URL).origin;

const SCRUBBERS: Array<[RegExp, string]> = [
  [/\b(bearer|basic)\s+[a-z0-9._~+/=-]+/gi, "$1 [redacted]"],
  [/\beyJ[a-zA-Z0-9_-]{5,}\.[a-zA-Z0-9_-]{5,}\.[a-zA-Z0-9_-]{5,}\b/g, "[token]"],
  [/\b(token|access_token|refresh_token|id_token|password|passwd|pwd|secret|api[_-]?key|apikey|cookie|session|authorization|auth)\b\s*[=:]\s*[^\s,;&"']+/gi, "$1=[redacted]"],
  [/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "[email]"],
  [/([a-z][a-z0-9+.-]*:\/\/[^\s?#"']+)[?#][^\s"']*/gi, "$1?[query]"],
  [/\b[a-f0-9]{24,}\b/gi, "[hex]"],
  [/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, "[blob]"],
  [/(^|[^\w.])\+?\d[\d\s-]{5,}\d(?![\w.])/g, "$1[number]"],
];

export function scrubCrashText(input: string): string {
  let text = input;
  for (const [pattern, replacement] of SCRUBBERS) text = text.replace(pattern, replacement);
  return text;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return scrubCrashText(value.trim()).slice(0, max);
}

export function buildCrashPayload(kind: CrashKind, error: unknown, componentStack?: string | null, now = new Date()): CrashPayload {
  const err = error instanceof Error ? error : null;
  const message = text(err ? `${err.name}: ${err.message}` : typeof error === "string" ? error : String(error ?? "Unknown error"), 500) ?? "Unknown error";
  return {
    kind,
    message,
    stack: text(err?.stack ?? null, 6000),
    componentStack: text(componentStack ?? null, 3000),
    platform: Platform.OS,
    osVersion: String(Platform.Version),
    appVersion: Application.nativeApplicationVersion ?? null,
    buildVersion: Application.nativeBuildVersion ?? null,
    language: appLocale(),
    occurredAt: now.toISOString(),
  };
}

async function readQueue(): Promise<CrashPayload[]> {
  try {
    const raw = await SecureStore.getItemAsync(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as CrashPayload[]).slice(-QUEUE_MAX) : [];
  } catch {
    return [];
  }
}

async function writeQueue(queue: CrashPayload[]): Promise<void> {
  try {
    if (queue.length === 0) await SecureStore.deleteItemAsync(QUEUE_KEY);
    else await SecureStore.setItemAsync(QUEUE_KEY, JSON.stringify(queue.slice(-QUEUE_MAX)));
  } catch {
    // Storage unavailable: the report is dropped rather than crashing again.
  }
}

async function send(payload: CrashPayload): Promise<boolean> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
  try {
    const response = await fetch(`${API_BASE}/telemetry/crash`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: REQUEST_ORIGIN },
      body: JSON.stringify(payload),
      signal: controller?.signal,
    });
    // 400/413 mean the server will never accept this report; drop it. 429/5xx: keep for later.
    return response.ok || response.status === 400 || response.status === 413;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

let flushing: Promise<void> | null = null;

/** Sends queued reports in order and stops at the first one the server could not take. */
export function flushCrashReports(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    const queue = await readQueue();
    while (queue.length > 0) {
      const next = queue[0]!;
      if (!(await send(next))) break;
      queue.shift();
      await writeQueue(queue);
    }
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

/** Records a crash. Never throws. */
export async function reportCrash(kind: CrashKind, error: unknown, componentStack?: string | null): Promise<void> {
  try {
    const queue = await readQueue();
    queue.push(buildCrashPayload(kind, error, componentStack));
    await writeQueue(queue);
    await flushCrashReports();
  } catch {
    // Reporting must never cause another crash.
  }
}

type GlobalErrorHandler = (error: unknown, isFatal?: boolean) => void;
type ErrorUtilsLike = { getGlobalHandler?: () => GlobalErrorHandler; setGlobalHandler?: (handler: GlobalErrorHandler) => void };

let installed = false;

/** Captures fatal and unhandled JS errors, then lets React Native's own handler continue. */
export function installGlobalCrashHandler(): void {
  if (installed) return;
  installed = true;
  const errorUtils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!errorUtils?.setGlobalHandler) return;
  const previous = errorUtils.getGlobalHandler?.();
  errorUtils.setGlobalHandler((error, isFatal) => {
    void reportCrash(isFatal ? "fatal" : "unhandled", error);
    previous?.(error, isFatal);
  });
}
