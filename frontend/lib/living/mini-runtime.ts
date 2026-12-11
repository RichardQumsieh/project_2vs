import { SandboxError, SandboxInstance, type JsonValue } from "./sandbox";
import { validateUiScreen, type MiniAppDefinition, type UiJson, type UiScreen } from "./ui-spec";

/**
 * Runs one mini-app inside the sandbox with Sophia's small capability API:
 *   sophia.get(key, fallback) / sophia.set(key, value)  storage scoped to this mini-app only
 *   sophia.send(text)                                   asks to post a chat message; the user must approve
 *   sophia.toast(text)                                  a short notice under the card
 *   sophia.now() / Math.random()                        time and randomness
 * Mini-app contract: render(state) returns a UI spec; init(seed) and on(event, state, value, inputs) are optional.
 */

export type MiniAppStore = { [key: string]: JsonValue };
export const MINI_STORE_LIMIT = { keys: 64, bytes: 24_000 } as const;
export const STATE_KEY = "__state";

export type MiniRender = { screen: UiScreen | null; warnings: string[]; error: string | null };

export function storeBytes(store: MiniAppStore) {
  return JSON.stringify(store).length;
}

export class MiniAppSession {
  private readonly sandbox: SandboxInstance | null;
  private state: JsonValue = {};
  readonly store: MiniAppStore;
  private outbox: string[] = [];
  private toasts: string[] = [];
  /** Set when the code itself could not start (syntax error, forbidden feature). */
  startError: string | null;

  constructor(readonly app: MiniAppDefinition, store: MiniAppStore = {}, options: { now?: () => number; random?: () => number; maxSteps?: number } = {}) {
    this.store = { ...store };
    let sandbox: SandboxInstance | null = null;
    let startError: string | null = null;
    try {
      sandbox = new SandboxInstance(app.source, {
        random: options.random,
        maxSteps: options.maxSteps,
        host: {
          sophia: {
            get: (key, fallback) => {
              const name = String(key ?? "");
              return Object.prototype.hasOwnProperty.call(this.store, name) && name !== STATE_KEY ? this.store[name]! : fallback ?? null;
            },
            set: (key, value) => {
              const name = String(key ?? "").slice(0, 64);
              if (!name || name === STATE_KEY) return false;
              const next = { ...this.store, [name]: value ?? null };
              if (Object.keys(next).length > MINI_STORE_LIMIT.keys || storeBytes(next) > MINI_STORE_LIMIT.bytes) throw new SandboxError("Mini-app storage is full", "runtime");
              this.store[name] = value ?? null;
              return true;
            },
            send: (text) => {
              const message = typeof text === "string" ? text.trim().slice(0, 1_000) : "";
              if (!message || this.outbox.length >= 3) return false;
              this.outbox.push(message);
              return "pending-approval";
            },
            toast: (text) => {
              if (typeof text === "string" && text.trim() && this.toasts.length < 5) this.toasts.push(text.trim().slice(0, 160));
              return null;
            },
            now: () => (options.now ?? Date.now)(),
            name: app.name,
          },
        },
      });
    } catch (error) {
      startError = describe(error);
    }
    this.sandbox = sandbox;
    this.startError = startError;
    if (!sandbox || startError) return;
    const saved = this.store[STATE_KEY];
    if (saved !== undefined) this.state = saved;
    else {
      try {
        this.state = sandbox.has("init") ? sandbox.call("init", [(app.seed ?? null) as JsonValue]) ?? {} : (app.seed as JsonValue) ?? {};
      } catch (error) {
        this.startError = describe(error);
      }
    }
  }

  getState() { return this.state; }

  render(): MiniRender {
    if (!this.sandbox || this.startError) return { screen: null, warnings: [], error: this.startError ?? "This mini-app could not start." };
    try {
      if (!this.sandbox.has("render")) return { screen: null, warnings: [], error: "This mini-app has no render(state) function." };
      const spec = this.sandbox.call("render", [this.state]);
      const checked = validateUiScreen(spec);
      if (!checked.ok) return { screen: null, warnings: [], error: checked.errors[0] ?? "The mini-app drew an invalid screen." };
      return { screen: checked.screen, warnings: checked.warnings, error: null };
    } catch (error) {
      return { screen: null, warnings: [], error: describe(error) };
    }
  }

  /** Handle a UI event. Returns the error text if the handler failed (state is left unchanged). */
  dispatch(name: string, value: UiJson | undefined, inputs: { [id: string]: string | boolean }): string | null {
    if (!this.sandbox || this.startError) return this.startError;
    if (!this.sandbox.has("on")) return null;
    const before = this.state;
    const savedStore = { ...this.store };
    try {
      const next = this.sandbox.call("on", [name, this.state, (value ?? null) as JsonValue, inputs as JsonValue]);
      if (next !== undefined) {
        if (JSON.stringify(next).length > MINI_STORE_LIMIT.bytes) throw new SandboxError("Mini-app state is too large", "runtime");
        this.state = next;
      }
      this.store[STATE_KEY] = this.state;
      return null;
    } catch (error) {
      this.state = before;
      for (const key of Object.keys(this.store)) delete this.store[key];
      Object.assign(this.store, savedStore);
      this.outbox = [];
      return describe(error);
    }
  }

  reset() {
    delete this.store[STATE_KEY];
    try { this.state = this.sandbox?.has("init") ? this.sandbox.call("init", [(this.app.seed ?? null) as JsonValue]) ?? {} : (this.app.seed as JsonValue) ?? {}; } catch { this.state = {}; }
  }

  /** Messages the mini-app asked to send. Each needs the user's explicit tap before it is sent. */
  takeOutbox() { const out = this.outbox; this.outbox = []; return out; }
  takeToasts() { const out = this.toasts; this.toasts = []; return out; }
}

function describe(error: unknown) {
  if (error instanceof SandboxError) return error.message;
  return error instanceof Error ? "Mini-app error: " + error.message : "Mini-app error";
}
