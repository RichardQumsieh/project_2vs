import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { api, type SophiaMemoryItem } from "./api";
import { SophiaKnowsSection } from "./interview-screen";
import { t } from "./i18n";
import { useColors } from "./theme";

export function SophiaMemoryScreen({ cookie }: { cookie: string }) {
  const colors = useColors();
  const [items, setItems] = useState<SophiaMemoryItem[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const result = await api.sophiaMemory(cookie);
    setItems(result.memories);
  }

  useEffect(() => {
    void load().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t("sophiaMemoryScreen.sophiaMemoryCouldNot")));
  }, [cookie]);

  async function remove(id?: string) {
    setBusy(true);
    setError("");
    try {
      await api.deleteSophiaMemory(cookie, id);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("sophiaMemoryScreen.sophiaMemoryCouldNot2"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 18, gap: 12, paddingBottom: 32 }}>
      <Text style={{ color: colors.ink, fontFamily: "Georgia", fontSize: 26 }}>{t("memory.timelineTitle")}</Text>
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>{t("memory.timelineHint")}</Text>
      <SophiaKnowsSection cookie={cookie} />
      <Text style={{ color: colors.ink, fontFamily: "Georgia", fontSize: 22, marginTop: 18 }}>{t("sophiaMemoryScreen.notesFromYourChats")}</Text>
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>{t("sophiaMemoryScreen.theseNotesComeOnly")}</Text>
      {items.length === 0 ? <Text style={{ color: colors.muted }}>{t("memory.empty")}</Text> : null}
      {items.map((item) => (
        <View key={item.id} style={{ flexDirection: "row", gap: 10, alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.purple, fontSize: 11, fontWeight: "700", textTransform: "uppercase" }}>{item.kind}</Text>
            <Text style={{ color: colors.ink, fontSize: 14, marginTop: 3 }}>{item.text}</Text>
            <Text style={{ color: colors.faint, fontSize: 11, marginTop: 3 }}>{new Date(item.createdAt).toLocaleString()}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${item.kind}`} disabled={busy} onPress={() => void remove(item.id)}>
            <Ionicons name="trash-outline" size={18} color={colors.muted} />
          </Pressable>
        </View>
      ))}
      {items.length > 0 ? (
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void remove()} style={{ marginTop: 8 }}>
          <Text style={{ color: colors.muted, fontWeight: "700" }}>{t("sophiaMemoryScreen.deleteEverythingSophiaRemembers")}</Text>
        </Pressable>
      ) : null}
      {error ? <Text style={{ color: colors.muted }}>{error}</Text> : null}
    </ScrollView>
  );
}
