import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import Animated, { Easing, FadeIn } from "react-native-reanimated";
import { t } from "./i18n";
import { PressableScale } from "./motion";
import { presenceApi, type TimeCapsule } from "./presence-api";
import { formatCountdown } from "./presence-model";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

function countdownLabel(ms: number) {
  const parts = formatCountdown(ms);
  if (parts.days > 0) return t("capsule.days", { count: parts.days }) + " " + t("capsule.hours", { count: parts.hours });
  if (parts.hours > 0) return t("capsule.hours", { count: parts.hours }) + " " + t("capsule.minutes", { count: parts.minutes });
  return t("capsule.minutes", { count: Math.max(1, parts.minutes) });
}

export function TimeCapsulesScreen() {
  const colors = useColors();
  const [items, setItems] = useState<TimeCapsule[] | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [hours, setHours] = useState("24");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState<TimeCapsule | null>(null);

  async function load() {
    const result = await presenceApi.listCapsules();
    setItems(result.capsules);
  }

  useEffect(() => { void load().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t("capsule.failed"))); }, []);

  async function seal() {
    const unlockAt = new Date(Date.now() + Math.max(1, Number(hours) || 0) * 3600_000).toISOString();
    if (!title.trim() || !body.trim()) return;
    setBusy(true);
    setError("");
    try {
      await presenceApi.createCapsule({ title: title.trim(), body: body.trim(), unlockAt });
      setTitle("");
      setBody("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("capsule.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function open(item: TimeCapsule) {
    try {
      const result = await presenceApi.openCapsule(item.id);
      setReveal(result.capsule);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("capsule.failed"));
    }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 18, gap: 12, paddingBottom: 40 }}>
      <Text style={{ color: colors.ink, fontSize: 26, fontWeight: "800" }}>{t("capsule.title")}</Text>
      <Text style={{ color: colors.muted, lineHeight: 20 }}>{t("capsule.subtitle")}</Text>
      <View style={{ borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper, borderRadius: 18, padding: 14, gap: 8 }}>
        <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("capsule.new")}</Text>
        <TextInput value={title} onChangeText={setTitle} placeholder={t("capsule.titlePlaceholder")} placeholderTextColor={colors.faint} style={{ color: colors.ink, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 10 }} />
        <TextInput value={body} onChangeText={setBody} placeholder={t("capsule.bodyPlaceholder")} placeholderTextColor={colors.faint} multiline style={{ color: colors.ink, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 10, minHeight: 80 }} />
        <TextInput value={hours} onChangeText={setHours} keyboardType="number-pad" placeholder={t("capsule.unlock")} placeholderTextColor={colors.faint} style={{ color: colors.ink, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 10 }} />
        <PressableScale onPress={() => void seal()} disabled={busy} style={{ backgroundColor: colors.purple, borderRadius: 14, minHeight: 44, alignItems: "center", justifyContent: "center" }}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontWeight: "800" }}>{t("capsule.seal")}</Text>}
        </PressableScale>
      </View>
      {error ? <Text style={{ color: colors.muted }}>{error}</Text> : null}
      {items === null ? <ActivityIndicator color={colors.purple} /> : items.length === 0 ? <Text style={{ color: colors.muted }}>{t("capsule.empty")}</Text> : items.map((item) => (
        <View key={item.id} style={{ borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper, borderRadius: 16, padding: 14, gap: 6 }}>
          <Text style={{ color: colors.ink, fontWeight: "800" }}>{item.title}</Text>
          <Text style={{ color: colors.muted }}>{item.locked ? t("capsule.countdown", { time: countdownLabel(item.countdownMs) }) : t("capsule.ready")}</Text>
          {!item.locked ? <Pressable onPress={() => void open(item)}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("capsule.open")}</Text></Pressable> : <Text style={{ color: colors.faint }}>{t("capsule.sealed")}</Text>}
          <Pressable onPress={() => void presenceApi.deleteCapsule(item.id).then(load)}><Text style={{ color: colors.muted }}>{t("capsule.delete")}</Text></Pressable>
        </View>
      ))}
      {reveal?.body ? (
        <Animated.View entering={FadeIn.duration(520).easing(EASE)} style={{ borderRadius: 20, padding: 18, backgroundColor: colors.lilac, gap: 8 }}>
          <Ionicons name="sparkles" size={20} color={colors.purple} />
          <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("capsule.reveal")}</Text>
          <Text style={{ color: colors.ink, fontSize: 18, lineHeight: 26 }}>{reveal.body}</Text>
        </Animated.View>
      ) : null}
    </ScrollView>
  );
}
