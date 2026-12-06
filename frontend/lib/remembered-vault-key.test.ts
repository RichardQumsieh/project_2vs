import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { appLockEnabled, parseAppLockEnabled, setAppLockEnabled } from "./app-lock-policy";
import { deriveVaultKey } from "./crypto/kdf";
import { createRememberedVaultKeyStore, type KeyBlobStore } from "./remembered-vault-key";

const subtle = webcrypto.subtle as SubtleCrypto;

function memoryStore() {
  const data = new Map<string, string>();
  const store: KeyBlobStore = {
    get: async (name) => data.get(name) ?? null,
    set: async (name, value) => void data.set(name, value),
    remove: async (name) => void data.delete(name),
  };
  return { data, store };
}

async function encryptWith(key: CryptoKey) {
  const iv = new Uint8Array(new ArrayBuffer(12));
  return new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode("hi")));
}
async function decryptWith(key: CryptoKey, ct: Uint8Array<ArrayBuffer>) {
  const iv = new Uint8Array(new ArrayBuffer(12));
  return new TextDecoder().decode(await subtle.decrypt({ name: "AES-GCM", iv }, key, ct));
}

describe("stay unlocked key storage", () => {
  it("persists across a restart without the password and returns a non-extractable key", async () => {
    const { store } = memoryStore();
    const key = await deriveVaultKey("pw", new Uint8Array(16), true);
    await createRememberedVaultKeyStore(store).save("user-1", key);
    // "restart": a brand new store instance over the same persisted storage
    const restored = await createRememberedVaultKeyStore(store).load("user-1");
    expect(restored).toBeDefined();
    expect(restored!.extractable).toBe(false);
    expect(await decryptWith(restored!, await encryptWith(key))).toBe("hi");
  });

  it("wipes on sign-out for one user and for all users", async () => {
    const { store, data } = memoryStore();
    const keys = createRememberedVaultKeyStore(store);
    const key = await deriveVaultKey("pw", new Uint8Array(16), true);
    await keys.save("a", key);
    await keys.save("b", key);
    await keys.remove("a");
    expect(await keys.load("a")).toBeUndefined();
    expect(await keys.load("b")).toBeDefined();
    await keys.removeAll();
    expect(await keys.load("b")).toBeUndefined();
    expect([...data.keys()]).toEqual([]);
  });

  it("discards a corrupt stored key instead of prompting forever", async () => {
    const { store, data } = memoryStore();
    data.set("sophia_vault_key_v1.u", "AAAA");
    expect(await createRememberedVaultKeyStore(store).load("u")).toBeUndefined();
    expect(data.has("sophia_vault_key_v1.u")).toBe(false);
  });

  it("keeps the vault key non-extractable by default", async () => {
    const key = await deriveVaultKey("pw", new Uint8Array(16));
    expect(key.extractable).toBe(false);
  });
});

describe("app lock policy", () => {
  it("is off by default and for every legacy install", () => {
    expect(appLockEnabled()).toBe(false);
    expect(parseAppLockEnabled(null)).toBe(false);
    expect(parseAppLockEnabled("60000")).toBe(false);
    expect(parseAppLockEnabled("0")).toBe(false);
    expect(parseAppLockEnabled("1")).toBe(true);
    setAppLockEnabled(true);
    expect(appLockEnabled()).toBe(true);
    setAppLockEnabled(false);
  });
});
