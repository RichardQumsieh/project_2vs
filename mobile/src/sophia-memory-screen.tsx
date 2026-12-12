import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { api, type SophiaMemoryItem } from "./api";
import { C } from "./ui";
import { SophiaKnowsSection } from "./interview-screen";

export function SophiaMemoryScreen({ cookie }: { cookie: string }) {
  const [items, setItems] = useState<SophiaMemoryItem[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const result = await api.sophiaMemory(cookie);
    setItems(result.memories);
  }

  useEffect(() => {
    void load().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Sophia memory could not be loaded."));
  }, [cookie]);

  async function remove(id?: string) {
    setBusy(true);
    setError("");
    try {
      await api.deleteSophiaMemory(cookie, id);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sophia memory could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 18, gap: 12, paddingBottom: 32 }}>
      <SophiaKnowsSection cookie={cookie} />
      <Text style={{ color: C.ink, fontFamily: "Georgia", fontSize: 22, marginTop: 18 }}>Notes from your chats</Text>
      <Text style={{ color: C.muted, fontSize: 13, lineHeight: 19 }}>
        These notes come only from what you type to Sophia. They are stored for your account and encrypted at rest. Friend chats are not read. Deleting them removes them from her next reply.
      </Text>
      {items.length === 0 ? <Text style={{ color: C.muted }}>Sophia has not saved a note yet.</Text> : null}
      {items.map((item) => (
        <View key={item.id} style={{ flexDirection: "row", gap: 10, alignItems: "center", paddingVertical: 8 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.purple, fontSize: 11, fontWeight: "700", textTransform: "uppercase" }}>{item.kind}</Text>
            <Text style={{ color: C.ink, fontSize: 14, marginTop: 3 }}>{item.text}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${item.kind}`} disabled={busy} onPress={() => void remove(item.id)}>
            <Ionicons name="trash-outline" size={18} color={C.red} />
          </Pressable>
        </View>
      ))}
      {items.length > 0 ? (
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void remove()} style={{ marginTop: 8 }}>
          <Text style={{ color: C.red, fontWeight: "700" }}>Delete everything Sophia remembers</Text>
        </Pressable>
      ) : null}
      {error ? <Text style={{ color: C.red }}>{error}</Text> : null}
    </ScrollView>
  );
}
