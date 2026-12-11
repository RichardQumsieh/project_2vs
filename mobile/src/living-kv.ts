import { getDb } from "../../frontend/lib/idb.native";
import type { LivingKv } from "./living-store";

/** Living library storage in the encrypted (SQLCipher) chat database's meta table. */
export const nativeLivingKv: LivingKv = {
  async get(key) {
    const db = await getDb();
    const row = await db.getFirstAsync<{ value: string }>("SELECT value FROM meta WHERE key = ?", key);
    return row?.value ?? null;
  },
  async set(key, value) {
    const db = await getDb();
    await db.runAsync("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);
  },
  async remove(key) {
    const db = await getDb();
    await db.runAsync("DELETE FROM meta WHERE key = ?", key);
  },
};
