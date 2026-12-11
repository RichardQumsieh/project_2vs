import { describe, expect, it } from "vitest";
import { inspectAndEncryptFileAttachmentBytes } from "../../frontend/lib/crypto/file-attachment";
import { BUILTIN_MINI_APPS } from "../../frontend/lib/living/builtins";
import { MiniAppSession } from "../../frontend/lib/living/mini-runtime";
import {
  MINI_APP_LIMITS, miniAppFromAttachmentText, miniAppNeedsAttachment, parseMiniAppFileRef, parseMiniAppPayload, validateMiniAppDefinition,
  type MiniAppDefinition, type UiJson,
} from "../../frontend/lib/living/ui-spec";
import { messagePreviewText } from "../../frontend/lib/chat-payload";
import { decryptAesGcmBytes } from "./media-bytes";
import { loadMiniAppAttachment, miniAppChatPlaintext, miniAppFileName, type MiniAppTransferDeps } from "./mini-app-transfer";

function bigApp(chars: number): MiniAppDefinition {
  const filler = "// " + "x".repeat(chars) + "\n";
  return { v: 1, id: "big-app", name: "Big app", emoji: "🧩", description: "Lots of code", author: "person", source: filler + "function render(state) { return { type: 'text', text: 'hi' }; }" };
}

function fakeServer() {
  const stored = new Map<string, Uint8Array>();
  let uploads = 0;
  const deps: MiniAppTransferDeps = {
    encrypt: async (bytes, name) => {
      const out = await inspectAndEncryptFileAttachmentBytes(bytes, name);
      return { ciphertext: out.ciphertext, key: out.key, nonce: out.nonce };
    },
    upload: async (_conversation, ciphertext) => {
      uploads += 1;
      const id = "0000000" + uploads + "-1111-4222-8333-444455556666";
      stored.set(id, ciphertext);
      return id;
    },
    download: async (_conversation, id, expected, max) => {
      const bytes = stored.get(id);
      if (!bytes) throw new Error("missing");
      if (bytes.byteLength !== expected || bytes.byteLength > max) throw new Error("size mismatch");
      return bytes;
    },
    decrypt: decryptAesGcmBytes,
  };
  return { deps, stored, uploads: () => uploads };
}

describe("mini-apps over the inline limit", () => {
  it("sends small apps inline and never uploads them", async () => {
    const server = fakeServer();
    const app = BUILTIN_MINI_APPS[0]!;
    const plaintext = await miniAppChatPlaintext(server.deps, "c1", app);
    expect(parseMiniAppPayload(plaintext)).toEqual(app);
    expect(server.uploads()).toBe(0);
  });

  it("sends big apps as an encrypted attachment and opens them from the card", async () => {
    const server = fakeServer();
    const app = bigApp(20_000);
    expect(validateMiniAppDefinition(app).ok).toBe(true);
    expect(miniAppNeedsAttachment(app)).toBe(true);
    const plaintext = await miniAppChatPlaintext(server.deps, "c1", app);
    expect(plaintext.length).toBeLessThan(1_000);
    expect(plaintext).not.toContain("xxxx");
    const ref = parseMiniAppFileRef(plaintext);
    expect(ref).not.toBeNull();
    expect(ref!.name).toBe("Big app");
    // The server only ever sees ciphertext.
    const stored = [...server.stored.values()][0]!;
    expect(new TextDecoder().decode(stored)).not.toContain("render(state)");
    const opened = await loadMiniAppAttachment(server.deps, "c1", ref!);
    expect(opened).toEqual(validateMiniAppDefinition(app).ok ? (validateMiniAppDefinition(app) as { app: MiniAppDefinition }).app : null);
    expect(messagePreviewText(plaintext)).toContain("Big app");
    expect(miniAppFileName(app)).toBe("mini-app-big-app.txt");
  });

  it("rejects tampered cards, wrong keys and attachments for another app", async () => {
    const server = fakeServer();
    const plaintext = await miniAppChatPlaintext(server.deps, "c2", bigApp(15_000));
    const ref = parseMiniAppFileRef(plaintext)!;
    expect(parseMiniAppFileRef(plaintext.replace(ref.file.k, "short"))).toBeNull();
    expect(parseMiniAppFileRef("PM1APPF:{nope")).toBeNull();
    const otherKey = { ...ref, file: { ...ref.file, k: "A".repeat(43) + "=" } };
    await expect(loadMiniAppAttachment(server.deps, "c2", otherKey)).rejects.toBeTruthy();
    expect(miniAppFromAttachmentText(JSON.stringify(bigApp(100)), { id: "someone-else" }).ok).toBe(false);
    expect(miniAppFromAttachmentText("not json", { id: "big-app" }).ok).toBe(false);
  });

  it("still refuses code over the overall limit", () => {
    expect(validateMiniAppDefinition(bigApp(MINI_APP_LIMITS.source + 10)).ok).toBe(false);
  });
});

/** Walks a rendered screen and returns every event action a person could trigger. */
function events(node: unknown, out: { name: string; value?: UiJson }[] = []) {
  if (Array.isArray(node)) { node.forEach((n) => events(n, out)); return out; }
  if (!node || typeof node !== "object") return out;
  const obj = node as Record<string, unknown>;
  const action = obj.action as { type?: string; name?: string; value?: UiJson } | undefined;
  if (action && action.type === "event" && typeof action.name === "string") out.push({ name: action.name, value: action.value });
  for (const value of Object.values(obj)) if (value && typeof value === "object") events(value, out);
  return out;
}

describe("built-in mini-apps survive random play", () => {
  it("never errors when every visible button is pressed in random order", () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const inputs = [{}, { total: "", people: "0" }, { total: "abc", people: "-2" }, { total: "99.5", people: "4", question: "Q?", options: "A, B, C", habit: "Walk" }, { question: "", options: "", habit: "" }];
    for (const app of BUILTIN_MINI_APPS) {
      const session = new MiniAppSession(app, {}, { random: rand, now: () => 1_765_000_000_000 });
      for (let i = 0; i < 120; i += 1) {
        const out = session.render();
        expect(out.error, app.id + " render").toBeNull();
        const choices = events(out.screen);
        if (choices.length === 0) break;
        const pick = choices[Math.floor(rand() * choices.length)]!;
        const error = session.dispatch(pick.name, pick.value, inputs[i % inputs.length] as { [id: string]: string });
        expect(error, app.id + " " + pick.name).toBeNull();
      }
    }
  });
});
