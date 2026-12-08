import { b64ToBytes, bytesToB64, asBufferSource } from "./crypto/bytes";

/**
 * "Stay unlocked": after the one-time key setup the vault key is kept on the device so the app
 * never asks for the password again on open, resume, chat open or Sophia actions.
 *
 * Native keeps the raw 256-bit AES key in the platform keystore (Android Keystore-backed
 * expo-secure-store / iOS Keychain, this-device-only). It is wiped on sign-out. This module is
 * the storage-agnostic part so it can be unit-tested without a phone.
 */
export type KeyBlobStore = {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  remove(name: string): Promise<void>;
};

const PREFIX = "sophia_vault_key_v1";
const INDEX = `${PREFIX}.index`;

function entryName(userId: string) {
  return `${PREFIX}.${userId.replace(/[^A-Za-z0-9._-]/g, "_")}`;
}

export function createRememberedVaultKeyStore(
  store: KeyBlobStore,
  options: {
    /**
     * Native must be able to export the key again (turning App lock off re-saves the in-memory
     * key). The key only ever exists in this process's memory, never on disk, in that form.
     */
    extractable?: boolean;
    subtle?: SubtleCrypto;
  } = {},
) {
  const subtle = options.subtle ?? crypto.subtle;
  const extractable = options.extractable ?? false;
  async function readIndex(): Promise<string[]> {
    try {
      const parsed: unknown = JSON.parse((await store.get(INDEX)) ?? "[]");
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
    } catch {
      return [];
    }
  }

  return {
    async save(userId: string, key: CryptoKey) {
      const raw = new Uint8Array(await subtle.exportKey("raw", key));
      if (raw.length !== 32) throw new Error("Unexpected vault key size.");
      await store.set(entryName(userId), bytesToB64(raw));
      const index = await readIndex();
      if (!index.includes(userId)) await store.set(INDEX, JSON.stringify([...index, userId]));
    },

    /** Non-extractable by default, so app code can use the key but never read it out again. */
    async load(userId: string): Promise<CryptoKey | undefined> {
      const encoded = await store.get(entryName(userId));
      if (!encoded) return undefined;
      try {
        const raw = b64ToBytes(encoded);
        if (raw.length !== 32) throw new Error("bad length");
        return await subtle.importKey("raw", asBufferSource(raw), "AES-GCM", extractable, ["encrypt", "decrypt"]);
      } catch {
        await store.remove(entryName(userId));
        return undefined;
      }
    },

    async remove(userId: string) {
      await store.remove(entryName(userId));
      const index = await readIndex();
      if (index.includes(userId)) {
        await store.set(INDEX, JSON.stringify(index.filter((id) => id !== userId)));
      }
    },

    /** Sign-out and revoked-session path: nothing may survive for any account. */
    async removeAll() {
      for (const userId of await readIndex()) await store.remove(entryName(userId));
      await store.remove(INDEX);
    },
  };
}
