import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn, SlideInDown, SlideOutDown } from "react-native-reanimated";
import { glowsApi } from "./glows-api";
import { CLIP_CHOICES_MS, clampClip, clipStartOptions, composerMusicChoices, ensureSharedTrackId, formatClipTime, glowMusicFromTrack } from "./glow-music";
import type { GlowAudience, GlowMusic, GlowPerson } from "./glows-model";
import { DEFAULT_GLOW_DESIGN } from "./glows-model";
import { notifyGlowsChanged } from "./glows-store";
import { isRTL, t } from "./i18n";
import type { PlayerTrack } from "./player/types";
import { useColors } from "./theme";

type Placement = "full" | "sticker";

/**
 * Share a song as a Glow: pick the song (when opened from the composer), choose a 15-30 s clip
 * and where it starts, choose who can see it, then post. In "attach" mode the sheet hands the
 * music back so a photo Glow can carry it as a sticker.
 */
export function GlowMusicShareSheet({ visible, track, placement = "full", attach = false, onAttach, onClose }: {
  visible: boolean;
  track?: PlayerTrack | null;
  placement?: Placement;
  attach?: boolean;
  onAttach?: (music: GlowMusic) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const [chosen, setChosen] = useState<PlayerTrack | null>(track ?? null);
  const [choices, setChoices] = useState<PlayerTrack[] | null>(null);
  const [clipMs, setClipMs] = useState<number>(15_000);
  const [startMs, setStartMs] = useState(0);
  const [audience, setAudience] = useState<GlowAudience>("contacts");
  const [contacts, setContacts] = useState<GlowPerson[]>([]);
  const [customIds, setCustomIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setChosen(track ?? null);
    setClipMs(15_000);
    setStartMs(0);
    setError("");
    setDone(false);
    setBusy(false);
    if (!track) void composerMusicChoices().then(setChoices).catch(() => setChoices([]));
    if (!attach) void glowsApi.audience().then((result) => setContacts(result.contacts)).catch(() => undefined);
  }, [attach, track, visible]);

  const duration = chosen?.durationMs;
  const starts = useMemo(() => clipStartOptions(duration, clipMs), [clipMs, duration]);
  const art = chosen?.artworkUrl || (chosen?.videoId ? "https://i.ytimg.com/vi/" + chosen.videoId + "/hqdefault.jpg" : undefined);

  async function submit() {
    if (!chosen || busy) return;
    if (audience === "custom" && customIds.length === 0 && !attach) { setError(t("glowMusic.pickPeople")); return; }
    setBusy(true);
    setError("");
    try {
      const clip = clampClip(startMs, clipMs, duration);
      const trackId = chosen.source === "youtube" ? undefined : await ensureSharedTrackId(chosen);
      const music = glowMusicFromTrack(chosen, clip, placement, trackId);
      if (attach) {
        onAttach?.(music);
        onClose();
        return;
      }
      await glowsApi.create({
        kind: "text",
        audience,
        customUserIds: audience === "custom" ? customIds : [],
        design: { ...DEFAULT_GLOW_DESIGN, music },
      });
      notifyGlowsChanged();
      setDone(true);
      setTimeout(onClose, 900);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("glows.failed"));
    } finally {
      setBusy(false);
    }
  }

  const chip = (label: string, on: boolean, onPress: () => void, key: string) => (
    <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress}
      style={[styles.chip, { borderColor: on ? colors.purple : colors.line, backgroundColor: on ? colors.purple : "transparent" }]}>
      <Text style={{ color: on ? "#FFFFFF" : colors.ink, fontWeight: "700", fontSize: 13 }}>{label}</Text>
    </Pressable>
  );

  return <Modal visible={visible} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
    <Animated.View entering={FadeIn.duration(180)} style={styles.scrim}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("cancel")} style={StyleSheet.absoluteFill} onPress={onClose} />
    </Animated.View>
    <Animated.View entering={SlideInDown.duration(300).easing(Easing.out(Easing.cubic))} exiting={SlideOutDown.duration(200).easing(Easing.in(Easing.cubic))}
      style={[styles.sheet, { backgroundColor: colors.paper }]}>
      <View style={[styles.grabber, { backgroundColor: colors.line }]} />
      <Text style={[styles.title, { color: colors.ink, textAlign: isRTL() ? "right" : "left" }]}>{placement === "sticker" ? t("glowMusic.stickerTitle") : t("glowMusic.shareTitle")}</Text>

      {!chosen ? <ScrollView style={{ maxHeight: 360 }}>
        {choices === null ? <ActivityIndicator color={colors.purple} style={{ marginVertical: 24 }} /> : choices.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>{t("glowMusic.noSongs")}</Text> : choices.map((item) => (
          <Pressable key={item.id} accessibilityRole="button" onPress={() => setChosen(item)} style={styles.songRow}>
            {item.artworkUrl || item.videoId ? <Image source={{ uri: item.artworkUrl || "https://i.ytimg.com/vi/" + item.videoId + "/hqdefault.jpg" }} style={styles.songArt} contentFit="cover" /> : <View style={[styles.songArt, { backgroundColor: colors.line, alignItems: "center", justifyContent: "center" }]}><Ionicons name="musical-notes" size={18} color={colors.purple} /></View>}
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: colors.ink, fontWeight: "700" }}>{item.title}</Text>
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{item.artist}</Text>
            </View>
            <Ionicons name="add-circle-outline" size={22} color={colors.purple} />
          </Pressable>
        ))}
      </ScrollView> : <>
        <View style={styles.hero}>
          {art ? <Image source={{ uri: art }} style={styles.heroArt} contentFit="cover" transition={240} /> : <View style={[styles.heroArt, { backgroundColor: colors.line, alignItems: "center", justifyContent: "center" }]}><Ionicons name="musical-notes" size={26} color={colors.purple} /></View>}
          <View style={{ flex: 1 }}>
            <Text numberOfLines={2} style={{ color: colors.ink, fontWeight: "800", fontSize: 16 }}>{chosen.title}</Text>
            <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 13 }}>{chosen.artist}</Text>
            <Text style={{ color: colors.purple, fontSize: 11, fontWeight: "700", marginTop: 3 }}>{chosen.source === "youtube" ? "YouTube" : t("musicShare.studioBadge")}</Text>
          </View>
          {!track ? <Pressable accessibilityRole="button" onPress={() => setChosen(null)} hitSlop={8}><Text style={{ color: colors.purple, fontWeight: "700" }}>{t("glowMusic.change")}</Text></Pressable> : null}
        </View>

        <Text style={[styles.label, { color: colors.muted }]}>{t("glowMusic.clipLength")}</Text>
        <View style={styles.row}>{CLIP_CHOICES_MS.map((ms) => chip(t("glowMusic.seconds", { n: ms / 1000 }), clipMs === ms, () => { setClipMs(ms); setStartMs(clampClip(startMs, ms, duration).clipStartMs); }, "c" + ms))}</View>

        <Text style={[styles.label, { color: colors.muted }]}>{t("glowMusic.clipStart")} · {formatClipTime(startMs)} – {formatClipTime(startMs + clipMs)}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {starts.map((ms) => chip(formatClipTime(ms), startMs === ms, () => setStartMs(ms), "s" + ms))}
        </ScrollView>

        {!attach ? <>
          <Text style={[styles.label, { color: colors.muted }]}>{t("glows.audience")}</Text>
          <View style={styles.row}>
            {chip(t("glows.audContacts"), audience === "contacts", () => setAudience("contacts"), "a1")}
            {chip(t("glows.audClose"), audience === "close", () => setAudience("close"), "a2")}
            {chip(t("glows.audCustom"), audience === "custom", () => setAudience("custom"), "a3")}
          </View>
          {audience === "custom" ? <ScrollView style={{ maxHeight: 150 }}>
            {contacts.map((person) => {
              const on = customIds.includes(person.id);
              return <Pressable key={person.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => setCustomIds((ids) => on ? ids.filter((id) => id !== person.id) : [...ids, person.id])} style={styles.personRow}>
                <Text style={{ color: colors.ink, flex: 1 }}>{person.displayName || person.username}</Text>
                <Ionicons name={on ? "checkmark-circle" : "ellipse-outline"} size={20} color={on ? colors.purple : colors.muted} />
              </Pressable>;
            })}
          </ScrollView> : null}
        </> : null}

        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void submit()} style={({ pressed }) => [styles.submit, { backgroundColor: colors.purple }, (pressed || busy) && { opacity: 0.8 }]}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <>
            <Ionicons name={done ? "checkmark" : "sparkles"} size={17} color="#FFFFFF" />
            <Text style={styles.submitText}>{done ? t("glowMusic.posted") : attach ? t("glowMusic.addSticker") : t("glowMusic.post")}</Text>
          </>}
        </Pressable>
      </>}
    </Animated.View>
  </Modal>;
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 28, gap: 4 },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 10 },
  title: { fontSize: 19, fontWeight: "800", marginBottom: 8 },
  empty: { textAlign: "center", marginVertical: 24 },
  songRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 9 },
  songArt: { width: 46, height: 46, borderRadius: 12 },
  hero: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 6 },
  heroArt: { width: 64, height: 64, borderRadius: 16 },
  label: { fontSize: 12, fontWeight: "700", marginTop: 12, marginBottom: 6, letterSpacing: 0.3 },
  row: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  chip: { paddingHorizontal: 13, height: 34, borderRadius: 17, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  personRow: { flexDirection: "row", alignItems: "center", paddingVertical: 8 },
  error: { color: "#F43F5E", marginTop: 8 },
  submit: { marginTop: 16, minHeight: 48, borderRadius: 24, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  submitText: { color: "#FFFFFF", fontWeight: "800", fontSize: 15 },
});
