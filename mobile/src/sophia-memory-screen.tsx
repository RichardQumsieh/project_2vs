import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { api, type SophiaMemoryItem } from "./api";
import { GlassOrbs, chatGlassTokens } from "./chat-glass";
import { isRTL, t } from "./i18n";
import { SophiaKnowsSection } from "./interview-screen";
import { withAlpha } from "./color";
import { useColors } from "./theme";

const FADE_EASE = Easing.out(Easing.cubic);

function kindLabel(kind: string): string {
  if (kind === "preference") return t("glassMemory.kindPreference");
  if (kind === "tone") return t("glassMemory.kindTone");
  if (kind === "interest") return t("glassMemory.kindInterest");
  return t("glassMemory.kindFact");
}

export function SophiaMemoryScreen({
  cookie,
  characterName = "Sophia",
  onClose,
}: {
  cookie: string;
  characterName?: string;
  onClose?: () => void;
}) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme === "dark" ? "dark" : "light");
  const [items, setItems] = useState<SophiaMemoryItem[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const rtl = isRTL();
  const inputDirStyle = { textAlign: rtl ? ("right" as const) : ("left" as const), writingDirection: rtl ? ("rtl" as const) : ("ltr" as const) };

  const reveal = useSharedValue(0);
  useEffect(() => {
    reveal.value = withTiming(1, { duration: 240, easing: FADE_EASE });
  }, [reveal]);
  const revealStyle = useAnimatedStyle(() => ({
    opacity: reveal.value,
    transform: [{ translateY: (1 - reveal.value) * 10 }],
  }));

  async function load() {
    const result = await api.sophiaMemory(cookie);
    setItems(result.memories);
  }

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void load()
      .catch((cause: unknown) => {
        if (alive) setError(cause instanceof Error ? cause.message : t("sophiaMemoryScreen.sophiaMemoryCouldNot"));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.text.toLowerCase().includes(q) || item.kind.toLowerCase().includes(q));
  }, [items, query]);

  return (
    <View style={styles.root}>
      <GlassOrbs variant={0} />
      <BlurView pointerEvents="none" intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: glass.tint }]} />

      <Animated.View style={[styles.inner, revealStyle]}>
        <View style={[styles.header, { borderBottomColor: glass.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: colors.ink }]}>{t("glassMemory.title")}</Text>
            <Text style={[styles.subtitle, { color: colors.muted }]}>{t("glassMemory.subtitle")}</Text>
          </View>
          <View style={[styles.countPill, { backgroundColor: withAlpha(colors.purple, 0.14), borderColor: withAlpha(colors.purple, 0.32) }]}>
            <Text style={[styles.countText, { color: colors.purple }]}>{t("glassMemory.count", { count: items.length })}</Text>
          </View>
          {onClose ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("app.close")}
              onPress={onClose}
              style={[styles.closeBtn, { borderColor: glass.border }]}
            >
              <Ionicons name="close" size={18} color={colors.ink} />
            </Pressable>
          ) : null}
        </View>

        <View style={[styles.searchRow, { borderColor: glass.border, backgroundColor: withAlpha(colors.ink, 0.05) }]}>
          <Ionicons name="search-outline" size={16} color={colors.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t("glassMemory.searchPlaceholder")}
            placeholderTextColor={colors.muted}
            style={[styles.searchInput, inputDirStyle, { color: colors.ink }]}
          />
          {query ? (
            <Pressable onPress={() => setQuery("")} accessibilityRole="button" accessibilityLabel={t("app.close")}>
              <Ionicons name="close-circle" size={16} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>

        <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
          <SophiaKnowsSection cookie={cookie} />

          {loading ? (
            <View style={[styles.emptyCard, { borderColor: glass.border }]} accessibilityLabel={t("loading")}>
              <ActivityIndicator size="small" color={colors.purple} />
            </View>
          ) : filtered.length === 0 ? (
            <View style={[styles.emptyCard, { borderColor: glass.border }]}>
              <Ionicons name="sparkles-outline" size={22} color={colors.purple} />
              <Text style={[styles.emptyText, { color: colors.muted }]}>{t("glassMemory.empty", { name: characterName })}</Text>
            </View>
          ) : null}

          {filtered.map((item) => (
            <View key={item.id} style={[styles.card, { borderColor: glass.border, backgroundColor: withAlpha(colors.ink, 0.04) }]}>
              <View style={{ flex: 1, gap: 4 }}>
                <View style={styles.cardMeta}>
                  <View style={[styles.kindBadge, { backgroundColor: withAlpha(colors.purple, 0.14) }]}>
                    <Text style={[styles.kindText, { color: colors.purple }]}>{kindLabel(item.kind)}</Text>
                  </View>
                  <Text style={[styles.dateText, { color: colors.faint }]}>{new Date(item.createdAt).toLocaleDateString()}</Text>
                </View>
                <Text style={[styles.noteText, { color: colors.ink }]}>{item.text}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t("delete")} ${kindLabel(item.kind)}`}
                disabled={busy}
                onPress={() => void remove(item.id)}
                style={styles.trashBtn}
              >
                <Ionicons name="trash-outline" size={18} color={colors.muted} />
              </Pressable>
            </View>
          ))}

          {items.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("glassMemory.clearAll")}
              disabled={busy}
              onPress={() => void remove()}
              style={[styles.clearAllBtn, { borderColor: glass.border }]}
            >
              <Ionicons name="trash-bin-outline" size={16} color={colors.muted} />
              <Text style={[styles.clearAllText, { color: colors.muted }]}>{t("glassMemory.clearAll")}</Text>
            </Pressable>
          ) : null}

          {error ? <Text style={[styles.errorText, { color: colors.muted }]}>{error}</Text> : null}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

export function SophiaMemoryModal({
  visible,
  cookie,
  characterName,
  onClose,
}: {
  visible: boolean;
  cookie: string;
  characterName?: string;
  onClose: () => void;
}) {
  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalSheet}>
          <SophiaMemoryScreen cookie={cookie} characterName={characterName} onClose={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: "hidden" },
  inner: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 20, fontWeight: "700" },
  subtitle: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  countPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  countText: { fontSize: 11, fontWeight: "700" },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 18,
    marginTop: 12,
    paddingHorizontal: 12,
    height: 40,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 0 },
  list: { padding: 18, gap: 10, paddingBottom: 36 },
  emptyCard: {
    padding: 20,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    gap: 8,
  },
  emptyText: { fontSize: 13, textAlign: "center", lineHeight: 19 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 13,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  cardMeta: { flexDirection: "row", alignItems: "center", gap: 8 },
  kindBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  kindText: { fontSize: 10, fontWeight: "700", textTransform: "uppercase" },
  dateText: { fontSize: 11 },
  noteText: { fontSize: 14, lineHeight: 20 },
  trashBtn: { padding: 6 },
  clearAllBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 6,
  },
  clearAllText: { fontSize: 13, fontWeight: "600" },
  errorText: { fontSize: 12, marginTop: 4 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(6, 8, 16, 0.56)",
    justifyContent: "flex-end",
    paddingTop: 56,
  },
  modalSheet: {
    flex: 1,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    overflow: "hidden",
  },
});
