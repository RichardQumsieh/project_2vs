import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { GlassOrbs, chatGlassTokens } from "./chat-glass";
import { withAlpha } from "./color";
import { isRTL, t } from "./i18n";
import { finishRoutinePhoneSteps } from "./routine-phone-steps";
import { MathText } from "./math-text-view";
import {
  sophiaRoutinesApi,
  type RoutineLimits,
  type RoutinePendingAction,
  type RoutineRunHistoryItem,
  type SophiaRoutineItem,
} from "./sophia-docs-routines-api";
import { useColors } from "./theme";

const FADE_EASE = Easing.out(Easing.cubic);

function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function formatLocalTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function runStatusMeta(status: string | null | undefined, colors: ReturnType<typeof useColors>): { label: string; color: string; icon: keyof typeof Ionicons.glyphMap } {
  switch (status) {
    case "ok":
      return { label: t("routines.statusOk"), color: colors.green, icon: "checkmark-circle-outline" };
    case "error":
      return { label: t("routines.statusError"), color: colors.red, icon: "alert-circle-outline" };
    case "awaiting_approval":
      return { label: t("routines.statusAwaiting"), color: colors.purple, icon: "hand-left-outline" };
    case "skipped":
      return { label: t("routines.statusSkipped"), color: colors.muted, icon: "play-skip-forward-outline" };
    case "needs_phone":
      return { label: t("routines.statusNeedsPhone"), color: colors.purple, icon: "phone-portrait-outline" };
    case "needs_connection":
      return { label: t("routines.statusNeedsConnection"), color: colors.red, icon: "calendar-outline" };
    default:
      return { label: status ?? "", color: colors.muted, icon: "ellipse-outline" };
  }
}

function triggerLabel(triggerKind: string): string {
  switch (triggerKind) {
    case "manual":
      return t("routines.triggerManual");
    case "watch":
      return t("routines.triggerWatch");
    case "event":
      return t("routines.triggerEvent");
    default:
      return t("routines.triggerSchedule");
  }
}

type ResultSheetItem = {
  routineTitle: string;
  run: RoutineRunHistoryItem;
};

function needsCalendarConnect(status: string | null | undefined): boolean {
  return status === "needs_phone" || status === "needs_connection";
}

export function SophiaRoutinesScreen({
  cookie,
  conversationId,
  onClose,
  onOpenConnectedApps,
}: {
  cookie: string;
  conversationId?: string | null;
  onClose?: () => void;
  onOpenConnectedApps?: () => void;
}) {
  const connectCalendarButton = (status: string | null | undefined) =>
    onOpenConnectedApps && needsCalendarConnect(status) ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("routines.connectCalendar")}
        onPress={() => { onClose?.(); onOpenConnectedApps(); }}
        style={[styles.miniBtn, { borderColor: colors.purple, backgroundColor: withAlpha(colors.purple, 0.1) }]}
      >
        <Ionicons name="calendar-outline" size={12} color={colors.purple} />
        <Text style={[styles.miniBtnText, { color: colors.purple }]}>{t("routines.connectCalendar")}</Text>
      </Pressable>
    ) : null;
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
  const [runningId, setRunningId] = useState<string | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [runsByRoutine, setRunsByRoutine] = useState<Record<string, RoutineRunHistoryItem[]>>({});
  const [loadingRunsId, setLoadingRunsId] = useState<string | null>(null);
  const [selectedResult, setSelectedResult] = useState<ResultSheetItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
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
    // Finish any routine step that was waiting for the phone calendar.
    await finishRoutinePhoneSteps(cookie).catch(() => undefined);
    const res = await sophiaRoutinesApi.list(cookie);
    setRoutines(res.routines);
    setPendingActions(res.pendingActions ?? []);
    setLimits(res.limits);
    setRunsByRoutine((prev) => {
      const next = { ...prev };
      for (const r of res.routines) {
        if (r.recentRuns && r.recentRuns.length > 0 && (!next[r.id] || next[r.id]!.length <= r.recentRuns.length)) {
          next[r.id] = r.recentRuns;
        }
      }
      return next;
    });
  }

  async function fetchRuns(routineId: string) {
    setLoadingRunsId(routineId);
    try {
      const res = await sophiaRoutinesApi.listRuns(cookie, routineId);
      setRunsByRoutine((prev) => ({ ...prev, [routineId]: res.runs }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("routines.loadFailed"));
    } finally {
      setLoadingRunsId((cur) => (cur === routineId ? null : cur));
    }
  }

  async function toggleHistory(routineId: string) {
    if (expandedHistoryId === routineId) {
      setExpandedHistoryId(null);
      return;
    }
    setExpandedHistoryId(routineId);
    await fetchRuns(routineId);
  }

  async function runNow(item: SophiaRoutineItem) {
    setRunningId(item.id);
    setError("");
    try {
      const res = await sophiaRoutinesApi.runNow(cookie, item.id);
      // The app is open, so a step that needs the phone calendar can finish right away.
      if (res.run?.status === "needs_phone") {
        await finishRoutinePhoneSteps(cookie).catch(() => undefined);
        const runs = await sophiaRoutinesApi.listRuns(cookie, item.id).catch(() => null);
        const fresh = runs?.runs.find((r) => r.id === res.run.id);
        if (fresh) res.run = fresh;
      }
      await load();
      await fetchRuns(item.id);
      setExpandedHistoryId(item.id);
      if (res.run) {
        setSelectedResult({ routineTitle: item.title, run: res.run });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("routines.runFailed"));
    } finally {
      setRunningId((cur) => (cur === item.id ? null : cur));
    }
  }

  async function copyText(id: string, text: string) {
    await Clipboard.setStringAsync(text);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 1500);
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
      if (expandedHistoryId === id) setExpandedHistoryId(null);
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

          {error ? <Text style={[styles.errorText, { color: colors.red }]}>{error}</Text> : null}

          {pendingActions.length > 0 ? (
            <View style={{ gap: 8 }}>
              <Text style={[styles.sectionLabel, { color: colors.purple }]}>{t("routines.pendingTitle")}</Text>
              {pendingActions.map((act) => (
                <View key={act.id} style={[styles.card, { borderColor: withAlpha(colors.purple, 0.45), backgroundColor: withAlpha(colors.purple, 0.08) }]}>
                  <Text style={[styles.cardTitle, { color: colors.ink }]}>{act.title}</Text>
                  <Text style={[styles.lastResult, { color: colors.muted, borderColor: glass.border }]} numberOfLines={4} selectable>
                    {act.summary}
                  </Text>
                  <Text style={[styles.metaLine, { color: colors.faint }]}>
                    {t("routines.pendingExpires", { time: formatLocalTime(act.expiresAt) })}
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
            const isRunning = runningId === item.id;
            const isHistoryOpen = expandedHistoryId === item.id;
            const historyRuns = runsByRoutine[item.id] ?? item.recentRuns ?? [];
            const lastMeta = item.lastStatus ? runStatusMeta(item.lastStatus, colors) : null;
            const kindIcon: keyof typeof Ionicons.glyphMap =
              item.kind === "watch" ? "eye-outline" : item.kind === "event" ? "flash-outline" : "time-outline";
            const latestRun: RoutineRunHistoryItem | null = historyRuns[0] ?? (
              item.lastResult && item.lastRunAt
                ? {
                    id: `latest-${item.id}`,
                    status: item.lastStatus ?? "ok",
                    triggerKind: item.kind,
                    summary: item.lastResult,
                    toolSteps: 0,
                    ranAt: item.lastRunAt,
                  }
                : null
            );

            return (
              <View key={item.id} style={[styles.card, { borderColor: glass.border, backgroundColor: withAlpha(colors.ink, 0.04) }]}>
                <View style={styles.cardHeader}>
                  <View style={[styles.badge, { backgroundColor: withAlpha(colors.purple, 0.14) }]}>
                    <Ionicons name={kindIcon} size={12} color={colors.purple} />
                    <Text style={[styles.badgeText, { color: colors.purple }]}>
                      {item.kind === "watch" ? t("routines.watch") : item.kind === "event" ? t("routines.event") : t("routines.schedule")}
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: withAlpha(item.status === "active" ? colors.green : colors.muted, 0.16) }]}>
                    <Text style={[styles.badgeText, { color: item.status === "active" ? colors.green : colors.muted }]}>
                      {item.status === "active" ? t("routines.active") : t("routines.paused")}
                    </Text>
                  </View>
                  {lastMeta ? (
                    <View style={[styles.badge, { backgroundColor: withAlpha(lastMeta.color, 0.14) }]}>
                      <Ionicons name={lastMeta.icon} size={11} color={lastMeta.color} />
                      <Text style={[styles.badgeText, { color: lastMeta.color }]}>{lastMeta.label}</Text>
                    </View>
                  ) : null}
                </View>

                <Text style={[styles.cardTitle, { color: colors.ink }]}>{item.title}</Text>
                <Text style={[styles.cardSchedule, { color: colors.muted }]}>{item.scheduleText} · {item.timeZone}</Text>
                <Text style={[styles.cardNext, { color: colors.faint }]}>
                  {t("routines.nextRun", { time: formatLocalTime(item.nextRunAt) })}
                  {item.lastRunAt ? ` · ${t("routines.lastRun", { time: formatLocalTime(item.lastRunAt) })}` : ""}
                </Text>

                {latestRun ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("routines.fullResult")}
                    onPress={() => setSelectedResult({ routineTitle: item.title, run: latestRun })}
                    style={[styles.lastResultBox, { borderColor: glass.border, backgroundColor: withAlpha(colors.ink, 0.03) }]}
                  >
                    <Text numberOfLines={4} style={[styles.lastResultText, { color: latestRun.status === "error" ? colors.red : colors.ink }]}>
                      {latestRun.summary}
                    </Text>
                    <View style={styles.resultFooter}>
                      <Text style={[styles.resultLink, { color: colors.purple }]}>{t("routines.fullResult")}</Text>
                      <Ionicons name="chevron-forward" size={13} color={colors.purple} />
                    </View>
                  </Pressable>
                ) : null}
                {latestRun && connectCalendarButton(latestRun.status) ? (
                  <View style={styles.runActions}>{connectCalendarButton(latestRun.status)}</View>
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
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("routines.runNow")}
                      disabled={busy || Boolean(runningId)}
                      onPress={() => void runNow(item)}
                      style={[
                        styles.actionBtn,
                        {
                          borderColor: withAlpha(colors.purple, 0.45),
                          backgroundColor: withAlpha(colors.purple, 0.14),
                          opacity: busy || (Boolean(runningId) && !isRunning) ? 0.5 : 1,
                        },
                      ]}
                    >
                      {isRunning ? (
                        <ActivityIndicator size="small" color={colors.purple} />
                      ) : (
                        <Ionicons name="flash-outline" size={14} color={colors.purple} />
                      )}
                      <Text style={[styles.actionText, { color: colors.purple }]}>
                        {isRunning ? t("routines.running") : t("routines.runNow")}
                      </Text>
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={isHistoryOpen ? t("routines.hideHistory") : t("routines.viewHistory")}
                      onPress={() => void toggleHistory(item.id)}
                      style={[
                        styles.actionBtn,
                        {
                          borderColor: isHistoryOpen ? withAlpha(colors.purple, 0.4) : glass.border,
                          backgroundColor: isHistoryOpen ? withAlpha(colors.purple, 0.1) : "transparent",
                        },
                      ]}
                    >
                      <Ionicons name="list-outline" size={14} color={isHistoryOpen ? colors.purple : colors.ink} />
                      <Text style={[styles.actionText, { color: isHistoryOpen ? colors.purple : colors.ink }]}>
                        {isHistoryOpen ? t("routines.hideHistory") : t("routines.viewHistory")}
                        {item.runCount > 0 ? ` (${item.runCount})` : ""}
                      </Text>
                    </Pressable>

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

                {isHistoryOpen ? (
                  <View style={[styles.historySection, { borderTopColor: glass.border }]}>
                    <Text style={[styles.sectionLabel, { color: colors.muted }]}>{t("routines.historyTitle")}</Text>
                    {loadingRunsId === item.id && historyRuns.length === 0 ? (
                      <ActivityIndicator size="small" color={colors.purple} style={{ alignSelf: "flex-start", marginVertical: 6 }} />
                    ) : historyRuns.length === 0 ? (
                      <Text style={[styles.metaLine, { color: colors.muted }]}>{t("routines.noRuns")}</Text>
                    ) : (
                      historyRuns.map((run) => {
                        const meta = runStatusMeta(run.status, colors);
                        return (
                          <View key={run.id} style={[styles.runRow, { borderColor: glass.border, backgroundColor: withAlpha(colors.ink, 0.03) }]}>
                            <View style={styles.runRowHeader}>
                              <View style={[styles.badge, { backgroundColor: withAlpha(meta.color, 0.14) }]}>
                                <Ionicons name={meta.icon} size={11} color={meta.color} />
                                <Text style={[styles.badgeText, { color: meta.color }]}>{meta.label}</Text>
                              </View>
                              <View style={[styles.badge, { backgroundColor: withAlpha(colors.ink, 0.06) }]}>
                                <Text style={[styles.badgeText, { color: colors.muted }]}>{triggerLabel(run.triggerKind)}</Text>
                              </View>
                              {run.toolSteps > 0 ? (
                                <Text style={[styles.runMeta, { color: colors.faint }]}>
                                  {t("routines.toolSteps", { count: run.toolSteps })}
                                </Text>
                              ) : null}
                            </View>
                            <Text style={[styles.runTime, { color: colors.faint }]}>{formatLocalTime(run.ranAt)}</Text>
                            <Pressable onPress={() => setSelectedResult({ routineTitle: item.title, run })}>
                              <Text
                                numberOfLines={4}
                                style={[styles.runSummary, { color: run.status === "error" ? colors.red : colors.ink }]}
                              >
                                {run.summary}
                              </Text>
                            </Pressable>
                            <View style={styles.runActions}>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t("routines.fullResult")}
                                onPress={() => setSelectedResult({ routineTitle: item.title, run })}
                                style={[styles.miniBtn, { borderColor: glass.border }]}
                              >
                                <Ionicons name="expand-outline" size={12} color={colors.purple} />
                                <Text style={[styles.miniBtnText, { color: colors.purple }]}>{t("routines.fullResult")}</Text>
                              </Pressable>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t("routines.copyResult")}
                                onPress={() => void copyText(run.id, run.summary)}
                                style={[styles.miniBtn, { borderColor: glass.border }]}
                              >
                                <Ionicons name={copiedId === run.id ? "checkmark-outline" : "copy-outline"} size={12} color={colors.ink} />
                                <Text style={[styles.miniBtnText, { color: colors.ink }]}>
                                  {copiedId === run.id ? t("routines.copied") : t("routines.copyResult")}
                                </Text>
                              </Pressable>
                              {connectCalendarButton(run.status)}
                            </View>
                          </View>
                        );
                      })
                    )}
                  </View>
                ) : null}
              </View>
            );
          })}
        </ScrollView>
      </Animated.View>

      <Modal
        visible={Boolean(selectedResult)}
        animationType="fade"
        transparent
        onRequestClose={() => setSelectedResult(null)}
      >
        {selectedResult ? (
          <View style={styles.modalBackdrop}>
            <View style={styles.modalSheet}>
              <View style={styles.root}>
                <GlassOrbs variant={0} />
                <BlurView pointerEvents="none" intensity={glass.intensity} tint={glass.dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
                <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: glass.tint }]} />
                <View style={[styles.header, { borderBottomColor: glass.border }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.title, { color: colors.ink }]} numberOfLines={1}>{selectedResult.routineTitle}</Text>
                    <Text style={[styles.subtitle, { color: colors.muted }]}>
                      {runStatusMeta(selectedResult.run.status, colors).label} · {triggerLabel(selectedResult.run.triggerKind)} · {formatLocalTime(selectedResult.run.ranAt)}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("routines.copyResult")}
                    onPress={() => void copyText(`sheet-${selectedResult.run.id}`, selectedResult.run.summary)}
                    style={[styles.closeBtn, { borderColor: glass.border }]}
                  >
                    <Ionicons
                      name={copiedId === `sheet-${selectedResult.run.id}` ? "checkmark-outline" : "copy-outline"}
                      size={17}
                      color={colors.ink}
                    />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("app.close")}
                    onPress={() => setSelectedResult(null)}
                    style={[styles.closeBtn, { borderColor: glass.border }]}
                  >
                    <Ionicons name="close" size={18} color={colors.ink} />
                  </Pressable>
                </View>
                <ScrollView contentContainerStyle={styles.resultScroll} showsVerticalScrollIndicator>
                  <MathText
                    text={selectedResult.run.summary}
                    selectable
                    toggleColor={colors.purple}
                    style={[
                      styles.fullResultText,
                      inputDirStyle,
                      { color: selectedResult.run.status === "error" ? colors.red : colors.ink },
                    ]}
                  />
                </ScrollView>
                {connectCalendarButton(selectedResult.run.status) ? (
                  <View style={[styles.runActions, { paddingHorizontal: 16, paddingBottom: 12 }]}>{connectCalendarButton(selectedResult.run.status)}</View>
                ) : null}
              </View>
            </View>
          </View>
        ) : null}
      </Modal>
    </View>
  );
}

export function SophiaRoutinesModal({
  visible,
  cookie,
  conversationId,
  onClose,
  onOpenConnectedApps,
}: {
  visible: boolean;
  cookie: string;
  conversationId?: string | null;
  onClose: () => void;
  onOpenConnectedApps?: () => void;
}) {
  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalSheet}>
          <SophiaRoutinesScreen cookie={cookie} conversationId={conversationId} onClose={onClose} onOpenConnectedApps={onOpenConnectedApps} />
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
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 19, fontWeight: "700", letterSpacing: -0.2 },
  subtitle: { fontSize: 12, marginTop: 2 },
  capPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  capText: { fontSize: 11, fontWeight: "700" },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  list: { padding: 16, gap: 12, paddingBottom: 32 },
  createBox: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 12, gap: 10 },
  input: { fontSize: 14, minHeight: 48, textAlignVertical: "top" },
  createBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 14,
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
  cardHeader: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  badge: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 10, fontWeight: "700", textTransform: "uppercase" },
  cardTitle: { fontSize: 15, fontWeight: "700", marginTop: 2 },
  cardSchedule: { fontSize: 12 },
  cardNext: { fontSize: 11 },
  metaLine: { fontSize: 12, lineHeight: 16 },
  lastResult: { fontSize: 12, lineHeight: 17, padding: 8, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, marginTop: 4 },
  lastResultBox: { padding: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, marginTop: 4, gap: 6 },
  lastResultText: { fontSize: 13, lineHeight: 19 },
  resultFooter: { flexDirection: "row", alignItems: "center", gap: 2 },
  resultLink: { fontSize: 12, fontWeight: "600" },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6 },
  actionBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  actionText: { fontSize: 12, fontWeight: "600" },
  editRow: { gap: 8, marginTop: 4 },
  editInput: { fontSize: 13, padding: 8, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, minHeight: 40 },
  errorText: { fontSize: 12 },
  historySection: { marginTop: 10, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
  runRow: { padding: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 5 },
  runRowHeader: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  runMeta: { fontSize: 11 },
  runTime: { fontSize: 11 },
  runSummary: { fontSize: 13, lineHeight: 19 },
  runActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  miniBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  miniBtnText: { fontSize: 11, fontWeight: "600" },
  resultScroll: { padding: 18, paddingBottom: 40 },
  fullResultText: { fontSize: 14, lineHeight: 22 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(6, 8, 16, 0.56)", justifyContent: "flex-end", paddingTop: 56 },
  modalSheet: { flex: 1, borderTopLeftRadius: 26, borderTopRightRadius: 26, overflow: "hidden" },
});
