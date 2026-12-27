import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { GlassOrbs, chatGlassTokens } from "./chat-glass";
import { isRTL, t } from "./i18n";
import { sophiaRoutinesApi, type RoutineLimits, type RoutinePendingAction, type SophiaRoutineItem } from "./sophia-docs-routines-api";
import { withAlpha } from "./color";
import { useColors } from "./theme";

const FADE_EASE = Easing.out(Easing.cubic);

function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function SophiaRoutinesScreen({
  cookie,
  conversationId,
  onClose,
}: {
  cookie: string;
  conversationId?: string | null;
  onClose?: () => void;
}) {
  const colors = useColors();
  const glass = chatGlassTokens(colors.scheme === "dark" ? "dark" : "light");
  const [routines, setRoutines] = useState<SophiaRoutineItem[]>([]);
  const [pendingActions, setPendingActions] = useState<RoutinePendingAction[]>([]);
  const [limits, setLimits] = useState<RoutineLimits | null>(null);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
    const res = await sophiaRoutinesApi.list(cookie);
    setRoutines(res.routines);
    setPendingActions(res.pendingActions ?? []);
    setLimits(res.limits);
  }

  async function resolvePending(id: string, decision: "approve" | "decline") {
    setBusy(true);
    setError("");
    try {
      if (decision === "approve") await sophiaRoutinesApi.approvePendingAction(cookie, id);
      else await sophiaRoutinesApi.declinePendingAction(cookie, id);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("routines.loadFailed"));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void load()
      .catch((cause: unknown) => {
        if (alive) setError(cause instanceof Error ? cause.message : t("routines.loadFailed"));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [cookie]);

  async function createRoutine(inputText?: string) {
    const text = (inputText ?? draft).trim();
    if (!text) return;
    setBusy(true);
    setError("");
    try {
      await sophiaRoutinesApi.create(cookie, {
        text,
        timeZone: deviceTimeZone(),
        conversationId: conversationId ?? undefined,
      });
      setDraft("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("routines.createFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function togglePause(item: SophiaRoutineItem) {
    setBusy(true);
    setError("");
    try {
      await sophiaRoutinesApi.update(cookie, item.id, {
        status: item.status === "paused" ? "active" : "paused",
      });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("routines.loadFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(id: string) {
    if (!editText.trim()) return;
    setBusy(true);
    setError("");
    try {
      await sophiaRoutinesApi.update(cookie, id, { text: editText.trim(), timeZone: deviceTimeZone() });
      setEditingId(null);
      setEditText("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("routines.createFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError("");
    try {
      await sophiaRoutinesApi.remove(cookie, id);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("routines.loadFailed"));
    } finally {
      setBusy(false);
    }
  }

  const examples = [
    t("routines.exampleWeek"),
    t("routines.exampleEmail"),
    t("routines.exampleMeeting"),
    t("routines.exampleBank"),
    t("routines.exampleFlight"),
  ];

  return (
    <View style={styles.root}>
      <GlassOrbs variant={1} />
      <BlurView pointerEvents="none" intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: glass.tint }]} />

      <Animated.View style={[styles.inner, revealStyle]}>
        <View style={[styles.header, { borderBottomColor: glass.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: colors.ink }]}>{t("routines.title")}</Text>
            <Text style={[styles.subtitle, { color: colors.muted }]}>{t("routines.subtitle")}</Text>
          </View>
          {limits ? (
            <View style={[styles.capPill, { backgroundColor: withAlpha(colors.purple, 0.14), borderColor: withAlpha(colors.purple, 0.32) }]}>
              <Text style={[styles.capText, { color: colors.purple }]}>
                {t("routines.usageCap", { count: limits.count, max: limits.maxRoutines })}
              </Text>
            </View>
          ) : null}
          {onClose ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} onPress={onClose} style={[styles.closeBtn, { borderColor: glass.border }]}>
              <Ionicons name="close" size={18} color={colors.ink} />
            </Pressable>
          ) : null}
        </View>

        <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={[styles.createBox, { borderColor: glass.border, backgroundColor: withAlpha(colors.ink, 0.04) }]}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={t("routines.inputPlaceholder")}
              placeholderTextColor={colors.muted}
              multiline
              style={[styles.input, inputDirStyle, { color: colors.ink }]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("routines.create")}
              disabled={busy || !draft.trim()}
              onPress={() => void createRoutine()}
              style={[
                styles.createBtn,
                { backgroundColor: colors.purple, opacity: busy || !draft.trim() ? 0.45 : 1 },
              ]}
            >
              <Ionicons name="add" size={16} color="#FFFFFF" />
              <Text style={styles.createBtnText}>{busy ? t("routines.creating") : t("routines.create")}</Text>
            </Pressable>
          </View>

          <Text style={[styles.sectionLabel, { color: colors.muted }]}>{t("routines.examplesLabel")}</Text>
          <View style={styles.examplesWrap}>
            {examples.map((ex) => (
              <Pressable
                key={ex}
                accessibilityRole="button"
                accessibilityLabel={ex}
                onPress={() => setDraft(ex)}
                style={[styles.exampleChip, { borderColor: glass.border, backgroundColor: withAlpha(colors.purple, 0.08) }]}
              >
                <Text style={[styles.exampleText, { color: colors.ink }]}>{ex}</Text>
              </Pressable>
            ))}
          </View>

          {error ? <Text style={[styles.errorText, { color: colors.muted }]}>{error}</Text> : null}

          {pendingActions.length > 0 ? (
            <View style={{ gap: 8 }}>
              <Text style={[styles.sectionLabel, { color: colors.purple }]}>{t("routines.pendingTitle")}</Text>
              {pendingActions.map((act) => (
                <View key={act.id} style={[styles.card, { borderColor: withAlpha(colors.purple, 0.45), backgroundColor: withAlpha(colors.purple, 0.08) }]}>
                  <Text style={[styles.cardTitle, { color: colors.ink }]}>{act.title}</Text>
                  <Text style={[styles.lastResult, { color: colors.muted }]} numberOfLines={3}>{act.summary}</Text>
                  <Text style={[styles.metaLine, { color: colors.faint }]}>
                    {t("routines.pendingExpires", { time: act.expiresAt.slice(0, 16).replace("T", " ") })}
                  </Text>
                  <View style={styles.actionRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("routines.approve")}
                      disabled={busy}
                      onPress={() => void resolvePending(act.id, "approve")}
                      style={[styles.actionBtn, { borderColor: colors.purple, backgroundColor: withAlpha(colors.purple, 0.16) }]}
                    >
                      <Ionicons name="checkmark-outline" size={14} color={colors.purple} />
                      <Text style={[styles.actionText, { color: colors.purple }]}>{t("routines.approve")}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("routines.decline")}
                      disabled={busy}
                      onPress={() => void resolvePending(act.id, "decline")}
                      style={[styles.actionBtn, { borderColor: glass.border }]}
                    >
                      <Ionicons name="close-outline" size={14} color={colors.muted} />
                      <Text style={[styles.actionText, { color: colors.muted }]}>{t("routines.decline")}</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          {loading ? (
            <View style={[styles.emptyCard, { borderColor: glass.border }]} accessibilityLabel={t("loading")}>
              <ActivityIndicator size="small" color={colors.purple} />
            </View>
          ) : routines.length === 0 ? (
            <View style={[styles.emptyCard, { borderColor: glass.border }]}>
              <Ionicons name="repeat-outline" size={22} color={colors.purple} />
              <Text style={[styles.emptyText, { color: colors.muted }]}>{t("routines.empty")}</Text>
            </View>
          ) : null}

          {routines.map((item) => {
            const isEditing = editingId === item.id;
            return (
              <View key={item.id} style={[styles.card, { borderColor: glass.border, backgroundColor: withAlpha(colors.ink, 0.04) }]}>
                <View style={styles.cardHeader}>
                  <View style={[styles.badge, { backgroundColor: withAlpha(colors.purple, 0.14) }]}>
                    <Ionicons name={item.kind === "watch" ? "eye-outline" : "time-outline"} size={12} color={colors.purple} />
                    <Text style={[styles.badgeText, { color: colors.purple }]}>
                      {item.kind === "watch" ? t("routines.watch") : item.kind === "event" ? t("routines.event") : t("routines.schedule")}
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: withAlpha(item.status === "active" ? colors.green : colors.muted, 0.16) }]}>
                    <Text style={[styles.badgeText, { color: item.status === "active" ? colors.green : colors.muted }]}>
                      {item.status === "active" ? t("routines.active") : t("routines.paused")}
                    </Text>
                  </View>
                </View>

                <Text style={[styles.cardTitle, { color: colors.ink }]}>{item.title}</Text>
                <Text style={[styles.cardSchedule, { color: colors.muted }]}>{item.scheduleText} · {item.timeZone}</Text>
                <Text style={[styles.cardNext, { color: colors.faint }]}>
                  {t("routines.nextRun", { time: new Date(item.nextRunAt).toLocaleString() })}
                </Text>

                {item.lastResult ? (
                  <Text numberOfLines={3} style={[styles.lastResult, { color: colors.muted, borderColor: glass.border }]}>
                    {item.lastResult}
                  </Text>
                ) : null}

                {isEditing ? (
                  <View style={styles.editRow}>
                    <TextInput
                      value={editText}
                      onChangeText={setEditText}
                      style={[styles.editInput, inputDirStyle, { color: colors.ink, borderColor: glass.border }]}
                      multiline
                    />
                    <View style={styles.actionRow}>
                      <Pressable accessibilityRole="button" accessibilityLabel={t("routines.saveEdit")} onPress={() => void saveEdit(item.id)} style={[styles.actionBtn, { borderColor: colors.purple }]}>
                        <Text style={[styles.actionText, { color: colors.purple }]}>{t("routines.saveEdit")}</Text>
                      </Pressable>
                      <Pressable accessibilityRole="button" accessibilityLabel={t("app.cancel")} onPress={() => setEditingId(null)} style={[styles.actionBtn, { borderColor: glass.border }]}>
                        <Text style={[styles.actionText, { color: colors.muted }]}>{t("app.cancel")}</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <View style={styles.actionRow}>
                    <Pressable accessibilityRole="button" accessibilityLabel={item.status === "paused" ? t("routines.resume") : t("routines.pause")} disabled={busy} onPress={() => void togglePause(item)} style={[styles.actionBtn, { borderColor: glass.border }]}>
                      <Ionicons name={item.status === "paused" ? "play-outline" : "pause-outline"} size={14} color={colors.ink} />
                      <Text style={[styles.actionText, { color: colors.ink }]}>
                        {item.status === "paused" ? t("routines.resume") : t("routines.pause")}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("routines.edit")}
                      disabled={busy}
                      onPress={() => { setEditingId(item.id); setEditText(item.prompt); }}
                      style={[styles.actionBtn, { borderColor: glass.border }]}
                    >
                      <Ionicons name="create-outline" size={14} color={colors.ink} />
                      <Text style={[styles.actionText, { color: colors.ink }]}>{t("routines.edit")}</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={t("routines.delete")} disabled={busy} onPress={() => void remove(item.id)} style={[styles.actionBtn, { borderColor: glass.border }]}>
                      <Ionicons name="trash-outline" size={14} color={colors.muted} />
                      <Text style={[styles.actionText, { color: colors.muted }]}>{t("routines.delete")}</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            );
          })}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

export function SophiaRoutinesModal({
  visible,
  cookie,
  conversationId,
  onClose,
}: {
  visible: boolean;
  cookie: string;
  conversationId?: string | null;
  onClose: () => void;
}) {
  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalSheet}>
          <SophiaRoutinesScreen cookie={cookie} conversationId={conversationId} onClose={onClose} />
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
  capPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  capText: { fontSize: 11, fontWeight: "700" },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
  },
  list: { padding: 18, gap: 12, paddingBottom: 40 },
  createBox: {
    padding: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  input: { fontSize: 14, minHeight: 44, lineHeight: 20 },
  createBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
  },
  createBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  sectionLabel: { fontSize: 11, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.4 },
  examplesWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  exampleChip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  exampleText: { fontSize: 12 },
  emptyCard: { padding: 20, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", gap: 8 },
  emptyText: { fontSize: 13, textAlign: "center", lineHeight: 19 },
  card: { padding: 14, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, gap: 6 },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 6 },
  badge: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 10, fontWeight: "700", textTransform: "uppercase" },
  cardTitle: { fontSize: 15, fontWeight: "700", marginTop: 2 },
  cardSchedule: { fontSize: 12 },
  cardNext: { fontSize: 11 },
  metaLine: { fontSize: 12, lineHeight: 16 },
  lastResult: { fontSize: 12, lineHeight: 17, padding: 8, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, marginTop: 4 },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6 },
  actionBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  actionText: { fontSize: 12, fontWeight: "600" },
  editRow: { gap: 8, marginTop: 4 },
  editInput: { fontSize: 13, padding: 8, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, minHeight: 40 },
  errorText: { fontSize: 12 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(6, 8, 16, 0.56)", justifyContent: "flex-end", paddingTop: 56 },
  modalSheet: { flex: 1, borderTopLeftRadius: 26, borderTopRightRadius: 26, overflow: "hidden" },
});
