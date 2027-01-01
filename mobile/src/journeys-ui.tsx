/**
 * Journeys: trips and outings shared as a living timeline.
 *
 * One full-screen host (opened from the Inbox card or the You page) with two panes, the list and a
 * journey's timeline, that slide with timing curves only (no springs, so nothing wiggles), mirrored
 * for right-to-left. Sheets inside the host are drawn in the same Modal so they always sit on top.
 */
import { checkLibraryPickPermission } from "./gallery-permissions";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Switch as RNSwitch, Text, TextInput, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { cacheDirectory, downloadAsync } from "expo-file-system/legacy";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, {
  Easing, Extrapolation, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withRepeat, withTiming, cancelAnimation, type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { API_URL, api, authHeaders, type Conversation, type SessionUser } from "./api";
import { withExternalActivity } from "./app-lock";
import { GlowComposer, type GlowComposerPrefill } from "./glow-composer";
import { paletteFromImage, preparePhoto } from "./glow-palette";
import { buildJourneyGlowTextLayers, coverToGlowBackground, type GlowShareTarget } from "./glow-share-prefill";
import { localFileSize } from "./glows-upload";
import { appLocale, dirIcon, isRTL, t, type CopyKey } from "./i18n";
import { currentPosition, ensureLocationPermission, isSharingLive, startLiveRunner, stopLiveRunner, subscribeLiveRunners } from "./journey-location";
import {
  COVER_IDS, KEEP_DAYS, LENGTH_CHOICES, LIVE_DURATIONS, MOODS, START_CHOICES, aiErrorKind, coverGradient, coverPhotoId, durationParts, formatClock, formatDay,
  formatRange, glowColor, groupByDay, journeyDates, journeyDays, momentTime, pastJourneyDates, minutesLeft, moodEmoji, personName, planFromItinerary, projectPoints, smoothPath,
  type Itinerary, type JourneyDetail, type JourneyMood, type JourneyPerson, type JourneyStop, type JourneySummary, type LengthChoice, type LocationPrecision, type StartChoice,
} from "./journey-model";
import { journeysApi } from "./journeys-api";
import { JourneyPhotoViewer, journeyPhotos } from "./journey-photo-viewer";
import { JourneyMapCard, JourneyMapScreen, MapPicker, MapSnapshotHost, MiniMapPreview, runOverlayBack, useLiveTrails } from "./journey-map";
import { CalendarPicker, MemoriesEntry, MemoriesOverlay, OnThisDayCard } from "./memories-ui";
import { PressableScale, useReduceMotion } from "./motion";
import { PersonBadge } from "./person-badge";
import { useColors, type Palette } from "./theme";

const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const EASE_IN = Easing.bezier(0.4, 0, 1, 1);
const GUTTER = 58;
const LINE_X = 27;
/** Where the timeline body starts in the scroll content: cover height minus the body's overlap. */
const TIMELINE_TOP = 280 - 22;

// ---------- Opening the host from anywhere ----------

type HostRequest = { open: boolean; journeyId: string | null; seq: number; memories?: boolean };
let hostRequest: HostRequest = { open: false, journeyId: null, seq: 0 };
const hostListeners = new Set<() => void>();
let changeSeq = 0;
const changeListeners = new Set<() => void>();

/** Opens Journeys, optionally straight on one journey's timeline. */
export function openJourneys(journeyId?: string, options?: { memories?: boolean }) {
  hostRequest = { open: true, journeyId: journeyId ?? null, seq: hostRequest.seq + 1, memories: Boolean(options?.memories) };
  for (const listener of hostListeners) listener();
}
/** Opens Journeys on the memories reel. */
export function openMemories() {
  openJourneys(undefined, { memories: true });
}
function closeJourneys() {
  hostRequest = { ...hostRequest, open: false, seq: hostRequest.seq + 1 };
  for (const listener of hostListeners) listener();
}
function journeysChanged() {
  changeSeq += 1;
  for (const listener of changeListeners) listener();
}
export function useJourneysChanged() {
  const [seq, setSeq] = useState(changeSeq);
  useEffect(() => { const listener = () => setSeq(changeSeq); changeListeners.add(listener); return () => { changeListeners.delete(listener); }; }, []);
  return seq;
}

function errorText(error: unknown) {
  const code = (error as { code?: string })?.code;
  const kind = aiErrorKind(code);
  if (kind === "consent") return t("journeys.aiConsent");
  if (kind === "limit") return t("journeys.aiLimit");
  if (kind === "unavailable") return t("journeys.aiUnavailable");
  if ((error as { status?: number })?.status === 0) return t("journeys.offline");
  const message = error instanceof Error ? error.message : "";
  return appLocale() === "en" && message ? message : t("journeys.somethingWrong");
}

// ---------- Inbox entry ----------

/** A small card at the top of Inbox: friends on the move, or an invitation to start a journey. */
export function JourneysEntryCard() {
  const colors = useColors();
  const changed = useJourneysChanged();
  const [data, setData] = useState<{ friends: JourneySummary[]; mine: JourneySummary[]; people: Record<string, JourneyPerson> } | null>(null);
  useEffect(() => {
    let live = true;
    journeysApi.list().then((reply) => { if (live) setData(reply); }).catch(() => undefined);
    return () => { live = false; };
  }, [changed]);
  const moving = (data?.friends ?? []).filter((journey) => journey.status === "active");
  const mineActive = (data?.mine ?? []).find((journey) => journey.status === "active");
  const faces = moving.slice(0, 3).map((journey) => data?.people[journey.ownerId]).filter(Boolean) as JourneyPerson[];
  const subtitle = moving.length
    ? t(moving.length === 1 ? "journeys.oneFriendMoving" : "journeys.friendsMoving", { count: moving.length })
    : mineActive ? t("journeys.continueJourney", { title: mineActive.title }) : t("journeys.entrySubtitle");
  return <PressableScale accessibilityRole="button" accessibilityLabel={t("journeys.title")} pressedScale={0.98} haptic onPress={() => openJourneys()}
    style={[entry.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
    <View style={entry.art}>
      <Svg width={44} height={44} viewBox="0 0 44 44">
        <Defs><LinearGradient id="jg" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#FF2D95" /><Stop offset="0.5" stopColor="#A855F7" /><Stop offset="1" stopColor="#00E5FF" /></LinearGradient></Defs>
        <Rect x={0} y={0} width={44} height={44} rx={15} fill={colors.lilac} />
        <Path d="M22 7 C 30 14, 14 22, 22 29 S 22 37, 22 37" stroke="url(#jg)" strokeWidth={3} fill="none" strokeLinecap="round" />
        <Circle cx={22} cy={7.5} r={3.2} fill="#FF2D95" /><Circle cx={22} cy={29} r={3.2} fill="#A855F7" /><Circle cx={22} cy={37} r={3.2} fill="#00E5FF" />
      </Svg>
      {moving.length ? <PulseDot color="#22C55E" size={10} style={{ position: "absolute", top: 1, end: 1 }} /> : null}
    </View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={[entry.title, { color: colors.ink }]}>{t("journeys.title")}</Text>
      <Text numberOfLines={1} style={[entry.subtitle, { color: colors.muted }]}>{subtitle}</Text>
    </View>
    {faces.length ? <View style={entry.faces}>{faces.map((person, index) => <View key={person.id} style={[entry.face, { marginStart: index ? -10 : 0, borderColor: colors.paper }]}><PersonBadge person={person} size={26} title={personName(person, "")} /></View>)}</View> : null}
    <Ionicons name={dirIcon("chevron-forward")} size={17} color={colors.faint} />
  </PressableScale>;
}

const entry = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 20, borderWidth: 1, marginBottom: 14 },
  art: { width: 44, height: 44 },
  title: { fontSize: 14, fontWeight: "700", textAlign: "left" },
  subtitle: { fontSize: 11, marginTop: 3, textAlign: "left" },
  faces: { flexDirection: "row" },
  face: { borderWidth: 2, borderRadius: 15 },
});

// ---------- Shared bits ----------

function PulseDot({ color, size, style }: { color: string; size: number; style?: object }) {
  const reduce = useReduceMotion();
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (reduce) return;
    pulse.value = withRepeat(withTiming(1, { duration: 1600, easing: Easing.out(Easing.quad) }), -1, false);
    return () => cancelAnimation(pulse);
  }, [pulse, reduce]);
  const ring = useAnimatedStyle(() => ({ opacity: 0.55 * (1 - pulse.value), transform: [{ scale: 1 + pulse.value * 1.6 }] }));
  return <View pointerEvents="none" style={[{ width: size, height: size, alignItems: "center", justifyContent: "center" }, style]}>
    <Animated.View style={[{ position: "absolute", width: size, height: size, borderRadius: size / 2, backgroundColor: color }, ring]} />
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
  </View>;
}

function CoverArt({ cover, journeyId, cookie, style, radius = 0 }: { cover: string | null; journeyId: string; cookie: string; style?: object; radius?: number }) {
  const photo = coverPhotoId(cover);
  const [a, b, c] = coverGradient(cover);
  const id = "cg" + journeyId.replace(/[^a-zA-Z0-9]/g, "");
  return <View style={[{ overflow: "hidden", borderRadius: radius }, style]}>
    <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 100 100">
      <Defs><LinearGradient id={id} x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor={a} /><Stop offset="0.55" stopColor={b} /><Stop offset="1" stopColor={c} /></LinearGradient></Defs>
      <Rect x={0} y={0} width={100} height={100} fill={"url(#" + id + ")"} />
      <Circle cx={82} cy={18} r={22} fill="#FFFFFF" opacity={0.12} />
      <Circle cx={12} cy={88} r={30} fill="#FFFFFF" opacity={0.08} />
    </Svg>
    {photo ? <Image source={{ uri: API_URL + journeysApi.photoPath(journeyId, photo), headers: authHeaders(cookie) }} style={StyleSheet.absoluteFill} contentFit="cover" transition={260} /> : null}
  </View>;
}

function Chip({ label, active, onPress, icon, colors }: { label: string; active?: boolean; onPress: () => void; icon?: keyof typeof Ionicons.glyphMap; colors: Palette }) {
  return <PressableScale accessibilityRole="button" accessibilityState={{ selected: Boolean(active) }} pressedScale={0.95} onPress={onPress}
    style={[ui.chip, { borderColor: active ? colors.purple : colors.line, backgroundColor: active ? colors.lilac : colors.paper }]}>
    {icon ? <Ionicons name={icon} size={14} color={active ? colors.purple : colors.muted} /> : null}
    <Text style={[ui.chipText, { color: active ? colors.purple : colors.muted }]}>{label}</Text>
  </PressableScale>;
}

function Field({ value, onChangeText, placeholder, colors, multiline, maxLength, autoFocus }: { value: string; onChangeText: (value: string) => void; placeholder: string; colors: Palette; multiline?: boolean; maxLength: number; autoFocus?: boolean }) {
  return <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.faint} multiline={multiline} maxLength={maxLength} autoFocus={autoFocus}
    style={[ui.field, multiline && { minHeight: 84, textAlignVertical: "top" }, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper, textAlign: isRTL() ? "right" : "left" }]} />;
}

function Primary({ label, onPress, busy, disabled, icon, colors, tone }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean; icon?: keyof typeof Ionicons.glyphMap; colors: Palette; tone?: "sophia" }) {
  return <PressableScale accessibilityRole="button" disabled={disabled || busy} pressedScale={0.97} haptic onPress={onPress}
    style={[ui.primary, { backgroundColor: tone === "sophia" ? colors.purpleDark : colors.purple, opacity: disabled ? 0.5 : 1 }]}>
    {busy ? <ActivityIndicator color="white" size="small" /> : icon ? <Ionicons name={icon} size={17} color="white" /> : null}
    <Text style={ui.primaryText}>{label}</Text>
  </PressableScale>;
}

function SectionLabel({ children, colors }: { children: string; colors: Palette }) {
  return <Text style={[ui.sectionLabel, { color: colors.muted }]}>{children}</Text>;
}

/** A bottom sheet inside the host Modal: fades the scrim, eases the panel up (timing only). */
/** Above every Journeys overlay (see Sheet). Exported for the stacking test. */
export const SHEET_Z = 90;

function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const reduce = useReduceMotion();
  const [mounted, setMounted] = useState(open);
  const shown = useSharedValue(0);
  useEffect(() => {
    if (open) {
      setMounted(true);
      shown.value = withTiming(1, { duration: reduce ? 120 : 320, easing: EASE_OUT });
    } else if (mounted) {
      shown.value = withTiming(0, { duration: reduce ? 90 : 220, easing: EASE_IN }, (done) => { if (done) scheduleOnRN(setMounted, false); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const scrim = useAnimatedStyle(() => ({ opacity: shown.value }));
  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: interpolate(shown.value, [0, 1], [reduce ? 24 : 560, 0]) }], opacity: reduce ? shown.value : 1 }));
  if (!mounted) return null;
  // Sheets stack above the full-screen overlays drawn in the same host (Memories 40, map 50/60,
  // photos 70). Without a zIndex the "Add memory" sheet rendered behind the Memories page.
  return <View style={[StyleSheet.absoluteFill, { zIndex: SHEET_Z }]} pointerEvents={open ? "auto" : "none"}>
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrim]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} style={StyleSheet.absoluteFill} onPress={onClose} />
    </Animated.View>
    <KeyboardAvoidingView behavior="padding" style={ui.sheetHost} pointerEvents="box-none">
      <Animated.View accessibilityViewIsModal style={[ui.sheet, { backgroundColor: colors.bg, paddingBottom: insets.bottom + 16 }, panel]}>
        <View style={[ui.grabber, { backgroundColor: colors.line }]} />
        <View style={ui.sheetHeader}>
          <Text accessibilityRole="header" style={[ui.sheetTitle, { color: colors.ink }]}>{title}</Text>
          <PressableScale accessibilityRole="button" accessibilityLabel={t("app.close")} pressedScale={0.9} onPress={onClose} style={[ui.round, { backgroundColor: colors.paper, borderColor: colors.line }]}>
            <Ionicons name="close" size={18} color={colors.ink} />
          </PressableScale>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingBottom: 8 }}>{children}</ScrollView>
      </Animated.View>
    </KeyboardAvoidingView>
  </View>;
}

/** A quiet message strip at the bottom of the host; disappears by itself. */
function useToast() {
  const [message, setMessage] = useState<{ text: string; tone: "error" | "info"; id: number } | null>(null);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), message.tone === "error" ? 4200 : 2600);
    return () => clearTimeout(timer);
  }, [message]);
  const show = useCallback((text: string, tone: "error" | "info" = "error") => setMessage({ text, tone, id: Date.now() }), []);
  return { message, show, clear: () => setMessage(null) };
}

function Toast({ message, onClose }: { message: { text: string; tone: "error" | "info"; id: number } | null; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  if (!message) return null;
  return <View key={message.id} style={[ui.toast, { bottom: insets.bottom + 18, backgroundColor: message.tone === "error" ? colors.redWash : colors.ink }]}>
    <Text style={[ui.toastText, { color: message.tone === "error" ? colors.red : colors.bg }]}>{message.text}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} hitSlop={10} onPress={onClose}><Ionicons name="close" size={16} color={message.tone === "error" ? colors.red : colors.bg} /></Pressable>
  </View>;
}

// ---------- Host ----------

export function JourneysHost({ cookie, profile }: { cookie: string; profile: SessionUser }) {
  const [request, setRequest] = useState(hostRequest);
  useEffect(() => { const listener = () => setRequest(hostRequest); hostListeners.add(listener); return () => { hostListeners.delete(listener); }; }, []);
  const [visible, setVisible] = useState(false);
  const reduce = useReduceMotion();
  const colors = useColors();
  const progress = useSharedValue(0);
  const { width } = useWindowDimensions();
  const pane = useSharedValue(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [listMounted, setListMounted] = useState(true);
  const [glowShareTarget, setGlowShareTarget] = useState<GlowShareTarget | null>(null);
  const [glowPrefill, setGlowPrefill] = useState<GlowComposerPrefill | null>(null);
  const toast = useToast();
  const dir = isRTL() ? -1 : 1;

  useEffect(() => {
    if (request.open) {
      setVisible(true);
      if (request.journeyId) { setOpenId(request.journeyId); pane.value = 1; setListMounted(false); } else { pane.value = 0; setListMounted(true); }
      progress.value = withTiming(1, { duration: reduce ? 120 : 340, easing: EASE_OUT });
    } else if (visible) {
      progress.value = withTiming(0, { duration: reduce ? 90 : 230, easing: EASE_IN }, (done) => { if (done) scheduleOnRN(setVisible, false); });
      journeysChanged();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.seq]);

  const showJourney = useCallback((id: string) => {
    setOpenId(id);
    pane.value = withTiming(1, { duration: reduce ? 140 : 380, easing: EASE_OUT }, (done) => { if (done) scheduleOnRN(setListMounted, false); });
  }, [pane, reduce]);
  const back = useCallback(() => {
    setListMounted(true);
    pane.value = withTiming(0, { duration: reduce ? 120 : 320, easing: EASE_OUT }, (done) => { if (done) scheduleOnRN(setOpenId, null); });
  }, [pane, reduce]);

  const layer = useAnimatedStyle(() => ({ opacity: progress.value, transform: [{ translateY: interpolate(progress.value, [0, 1], [reduce ? 0 : 28, 0]) }] }));
  const listStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -pane.value * width * 0.28 * dir }], opacity: interpolate(pane.value, [0, 1], [1, 0.4]) }));
  const detailStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (1 - pane.value) * width * dir }] }));

  if (!visible) return null;
  return <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => { if (runOverlayBack()) return; if (openId) back(); else closeJourneys(); }}>
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, layer]}>
      {listMounted ? <Animated.View style={[StyleSheet.absoluteFill, listStyle]}>
        <JourneyList cookie={cookie} profile={profile} onOpen={showJourney} onToast={toast.show} onShareGlow={setGlowShareTarget} memoriesSeq={request.memories ? request.seq : 0} />
      </Animated.View> : null}
      {openId ? <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, detailStyle]}>
        <JourneyTimeline key={openId} journeyId={openId} cookie={cookie} profile={profile} onBack={back} onToast={toast.show} onShareGlow={setGlowShareTarget} />
      </Animated.View> : null}
      <ShareAsGlowSheet
        target={glowShareTarget}
        cookie={cookie}
        onClose={() => setGlowShareTarget(null)}
        onReady={(prefill) => { setGlowShareTarget(null); setGlowPrefill(prefill); }}
        onToast={toast.show}
      />
      <GlowComposer visible={Boolean(glowPrefill)} prefill={glowPrefill} cookie={cookie} onClose={() => setGlowPrefill(null)} />
      <Toast message={toast.message} onClose={toast.clear} />
    </Animated.View>
  </Modal>;
}

// ---------- List ----------

function JourneyList({ cookie, profile, onOpen, onToast, onShareGlow, memoriesSeq }: { cookie: string; profile: SessionUser; onOpen: (id: string) => void; onToast: (text: string, tone?: "error" | "info") => void; onShareGlow: (target: GlowShareTarget) => void; memoriesSeq: number }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const changed = useJourneysChanged();
  const [data, setData] = useState<{ mine: JourneySummary[]; friends: JourneySummary[]; people: Record<string, JourneyPerson> } | null>(null);
  const [failed, setFailed] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [planning, setPlanning] = useState(false);
  const [itinerary, setItinerary] = useState<Itinerary | null>(null);
  const [composer, setComposer] = useState<{ open: boolean; itinerary: Itinerary | null; past?: boolean }>({ open: false, itinerary: null });
  const [memories, setMemories] = useState(false);
  useEffect(() => { if (memoriesSeq) setMemories(true); }, [memoriesSeq]);
  const load = useCallback(async () => {
    try { setData(await journeysApi.list()); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load, changed]);

  const plan = async () => {
    if (prompt.trim().length < 3 || planning) return;
    setPlanning(true);
    try {
      const reply = await journeysApi.itinerary(prompt.trim(), appLocale());
      setItinerary(reply.itinerary);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (error) {
      onToast(errorText(error));
    } finally {
      setPlanning(false);
    }
  };

  const moving = (data?.friends ?? []).filter((j) => j.status === "active");
  const others = (data?.friends ?? []).filter((j) => j.status !== "active");
  return <View style={{ flex: 1 }}>
    <View style={[ui.topBar, { paddingTop: insets.top + 8, borderBottomColor: colors.line }]}>
      <PressableScale accessibilityRole="button" accessibilityLabel={t("app.close")} pressedScale={0.9} onPress={closeJourneys} style={[ui.round, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        <Ionicons name="chevron-down" size={20} color={colors.ink} />
      </PressableScale>
      <Text style={[ui.topTitle, { color: colors.ink }]}>{t("journeys.title")}</Text>
      <PressableScale accessibilityRole="button" accessibilityLabel={t("journeys.newJourney")} pressedScale={0.9} haptic onPress={() => setComposer({ open: true, itinerary: null })} style={[ui.round, { backgroundColor: colors.purple, borderColor: colors.purple }]}>
        <Ionicons name="add" size={21} color="white" />
      </PressableScale>
    </View>
    <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: insets.bottom + 40, gap: 16 }} keyboardShouldPersistTaps="handled">
      <View style={[ui.sophiaCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Ionicons name="sparkles" size={16} color={colors.purple} />
          <Text style={[ui.cardTitle, { color: colors.ink }]}>{t("journeys.planWithSophia")}</Text>
        </View>
        <Text style={[ui.cardCopy, { color: colors.muted }]}>{t("journeys.planHint")}</Text>
        <Field value={prompt} onChangeText={setPrompt} placeholder={t("journeys.planPlaceholder")} colors={colors} maxLength={400} />
        <Primary label={planning ? t("journeys.planning") : t("journeys.planIt")} icon="sparkles-outline" busy={planning} disabled={prompt.trim().length < 3} onPress={() => void plan()} colors={colors} tone="sophia" />
      </View>

      <OnThisDayCard cookie={cookie} refreshKey={changed} onOpenJourney={onOpen} />
      <MemoriesEntry onPress={() => setMemories(true)} />
      {!data && !failed ? <ActivityIndicator color={colors.purple} style={{ marginTop: 30 }} /> : null}
      {failed ? <Pressable onPress={() => void load()} style={[ui.notice, { backgroundColor: colors.paper, borderColor: colors.line }]}><Text style={{ color: colors.muted, textAlign: "center" }}>{t("journeys.loadFailed")}</Text></Pressable> : null}

      {moving.length ? <><SectionLabel colors={colors}>{t("journeys.onTheMove")}</SectionLabel>
        {moving.map((journey) => <JourneyRow key={journey.id} journey={journey} owner={data?.people[journey.ownerId]} cookie={cookie} onPress={() => onOpen(journey.id)} />)}</> : null}
      {data?.mine.length ? <><SectionLabel colors={colors}>{t("journeys.yourJourneys")}</SectionLabel>
        {data.mine.map((journey) => <JourneyRow key={journey.id} journey={journey} owner={journey.ownerId === profile.id ? undefined : data.people[journey.ownerId]} cookie={cookie} onPress={() => onOpen(journey.id)} />)}</> : null}
      {others.length ? <><SectionLabel colors={colors}>{t("journeys.friendsJourneys")}</SectionLabel>
        {others.map((journey) => <JourneyRow key={journey.id} journey={journey} owner={data?.people[journey.ownerId]} cookie={cookie} onPress={() => onOpen(journey.id)} />)}</> : null}
      {data && !data.mine.length && !data.friends.length ? <View style={[ui.empty, { borderColor: colors.line }]}>
        <Ionicons name="trail-sign-outline" size={30} color={colors.purple} />
        <Text style={[ui.cardTitle, { color: colors.ink, textAlign: "center" }]}>{t("journeys.emptyTitle")}</Text>
        <Text style={[ui.cardCopy, { color: colors.muted, textAlign: "center" }]}>{t("journeys.emptyCopy")}</Text>
      </View> : null}
      <View style={ui.privacyNote}><Ionicons name="lock-closed-outline" size={13} color={colors.faint} /><Text style={[ui.privacyText, { color: colors.faint }]}>{t("journeys.privacyNote")}</Text></View>
    </ScrollView>

    <MemoriesOverlay open={memories} cookie={cookie} viewerId={profile.id} onClose={() => setMemories(false)} onOpenJourney={(id) => onOpen(id)} onAddPast={() => setComposer({ open: true, itinerary: null, past: true })} onShareGlow={onShareGlow} />
    <Sheet open={Boolean(itinerary)} onClose={() => setItinerary(null)} title={itinerary?.title ?? ""}>
      {itinerary ? <ItineraryPreview itinerary={itinerary} colors={colors} /> : null}
      <Primary label={t("journeys.useThisPlan")} icon="checkmark" onPress={() => { const plan = itinerary; setItinerary(null); setTimeout(() => setComposer({ open: true, itinerary: plan }), 260); }} colors={colors} />
    </Sheet>
    <ComposerSheet open={composer.open} itinerary={composer.itinerary} past={Boolean(composer.past)} cookie={cookie} profile={profile} onClose={() => setComposer({ open: false, itinerary: null })}
      onCreated={(id) => { setComposer({ open: false, itinerary: null }); setPrompt(""); journeysChanged(); setTimeout(() => onOpen(id), 240); }} onToast={onToast} />
  </View>;
}

export function JourneyRow({ journey, owner, cookie, onPress }: { journey: JourneySummary; owner?: JourneyPerson; cookie: string; onPress: () => void }) {
  const colors = useColors();
  const glow = glowColor(journey.cover);
  const statusLabel = journey.status === "active" ? t("journeys.statusActive") : journey.status === "upcoming" ? t("journeys.statusUpcoming") : t("journeys.statusEnded");
  return <PressableScale accessibilityRole="button" accessibilityLabel={journey.title} pressedScale={0.98} onPress={onPress} style={[ui.row, { backgroundColor: colors.paper, borderColor: colors.line }]}>
    <View style={[ui.rowArt, { shadowColor: glow }]}>
      <CoverArt cover={journey.cover} journeyId={journey.id} cookie={cookie} radius={16} style={StyleSheet.absoluteFill} />
      {journey.liveCount > 0 ? <PulseDot color="#22C55E" size={9} style={{ position: "absolute", bottom: 5, end: 5 }} /> : null}
    </View>
    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
      <Text numberOfLines={1} style={[ui.rowTitle, { color: colors.ink }]}>{journey.title}</Text>
      <Text numberOfLines={1} style={[ui.rowMeta, { color: colors.muted }]}>
        {owner ? personName(owner, "") + " · " : ""}{formatRange(journey.startsAt, journey.endsAt, appLocale())}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={[ui.status, { backgroundColor: journey.status === "active" ? colors.greenWash : colors.lilac }]}><Text style={[ui.statusText, { color: journey.status === "active" ? colors.green : colors.purple }]}>{statusLabel}</Text></View>
        {journey.lastPlace ? <Text numberOfLines={1} style={[ui.rowMeta, { color: colors.muted, flexShrink: 1 }]}>📍 {journey.lastPlace}</Text> : null}
      </View>
    </View>
    <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.faint} />
  </PressableScale>;
}

function ItineraryPreview({ itinerary, colors }: { itinerary: Itinerary; colors: Palette }) {
  const days = [...new Set(itinerary.stops.map((stop) => stop.day))];
  return <View style={{ gap: 12 }}>
    {itinerary.summary ? <Text style={[ui.cardCopy, { color: colors.muted }]}>{itinerary.summary}</Text> : null}
    {days.map((day) => <View key={day} style={{ gap: 8 }}>
      <Text style={[ui.dayLabel, { color: colors.purple }]}>{t("journeys.dayN", { day })}</Text>
      {itinerary.stops.filter((stop) => stop.day === day).map((stop, index) => <View key={day + "-" + index} style={{ flexDirection: "row", gap: 10 }}>
        <View style={{ alignItems: "center", width: 14 }}><View style={[ui.miniNode, { borderColor: colors.purple }]} /><View style={{ flex: 1, width: 2, backgroundColor: colors.lilac2 }} /></View>
        <View style={{ flex: 1, paddingBottom: 6 }}>
          <Text style={{ color: colors.ink, fontWeight: "700", fontSize: 13, textAlign: "left" }}>{stop.time ? stop.time + " · " : ""}{stop.place} {moodEmoji(stop.mood) ?? ""}</Text>
          {stop.note ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2, lineHeight: 17, textAlign: "left" }}>{stop.note}</Text> : null}
        </View>
      </View>)}
    </View>)}
  </View>;
}

// ---------- Composer ----------

function ComposerSheet({ open, itinerary, past: startPast, cookie, profile, onClose, onCreated, onToast }: { open: boolean; itinerary: Itinerary | null; past: boolean; cookie: string; profile: SessionUser; onClose: () => void; onCreated: (id: string) => void; onToast: (text: string) => void }) {
  const colors = useColors();
  const [title, setTitle] = useState("");
  const [cover, setCover] = useState("gradient:dusk");
  const [start, setStart] = useState<StartChoice>("now");
  const [length, setLength] = useState<LengthChoice>("open");
  const [audience, setAudience] = useState<"contacts" | "group" | "me">("contacts");
  const [past, setPast] = useState(false);
  const [pastFrom, setPastFrom] = useState(() => new Date(Date.now() - 7 * 86_400_000));
  const [pastTo, setPastTo] = useState(() => new Date(Date.now() - 5 * 86_400_000));
  const [editing, setEditing] = useState<"from" | "to">("from");
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [travellers, setTravellers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setTitle(itinerary?.title ?? "");
    setPast(startPast && !itinerary);
    if (startPast) setAudience("me");
    if (itinerary) setLength(itinerary.stops.some((s) => s.day > 1) ? (Math.max(...itinerary.stops.map((s) => s.day)) > 3 ? "week" : "weekend") : "day");
    api.conversations(cookie).then((reply) => setConversations(reply.conversations)).catch(() => setConversations([]));
  }, [open, itinerary, cookie, startPast]);

  const contacts = useMemo(() => {
    const seen = new Map<string, JourneyPerson>();
    for (const row of conversations ?? []) {
      if (row.type === "DIRECT" && row.peer && row.peer.id !== profile.id) seen.set(row.peer.id, { id: row.peer.id, username: row.peer.username, displayName: row.peer.displayName, avatarUrl: row.peer.avatarUrl });
    }
    return [...seen.values()];
  }, [conversations, profile.id]);
  const groups = (conversations ?? []).filter((row) => row.type === "GROUP");
  const group = groups.find((row) => row.id === groupId);
  const travellerChoices: JourneyPerson[] = audience === "me" ? [] : audience === "contacts"
    ? contacts.filter((person) => picked.includes(person.id))
    : (group?.members ?? []).filter((m) => m.userId !== profile.id).map((m) => ({ id: m.userId, username: m.username, displayName: m.displayName, avatarUrl: m.avatarUrl ?? null }));
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((value) => value !== id) : [...list, id]);
  const canCreate = title.trim().length > 0 && (audience === "me" ? true : audience === "contacts" ? picked.length > 0 : Boolean(groupId));

  const create = async () => {
    if (!canCreate || busy) return;
    setBusy(true);
    try {
      const { startsAt, endsAt } = past ? pastJourneyDates(pastFrom, pastTo) : journeyDates(start, length, new Date());
      const reply = await journeysApi.create({
        title: title.trim(), cover, startsAt: startsAt.toISOString(), endsAt: endsAt ? endsAt.toISOString() : null,
        audience: audience === "me" ? { kind: "contacts", userIds: [] } : audience === "contacts" ? { kind: "contacts", userIds: picked } : { kind: "group", groupId: groupId! },
        participantIds: travellers.filter((id) => travellerChoices.some((person) => person.id === id)),
        ...(itinerary && !past ? { plan: planFromItinerary(itinerary, startsAt) } : {}),
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setPicked([]); setTravellers([]); setGroupId(null); setTitle("");
      onCreated(reply.journey.id);
    } catch (error) {
      onToast(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return <Sheet open={open} onClose={onClose} title={itinerary ? t("journeys.startFromPlan") : t("journeys.newJourney")}>
    <Field value={title} onChangeText={setTitle} placeholder={t("journeys.titlePlaceholder")} colors={colors} maxLength={80} />
    <SectionLabel colors={colors}>{t("journeys.cover")}</SectionLabel>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
      {COVER_IDS.map((id) => <PressableScale key={id} accessibilityRole="button" accessibilityLabel={id} accessibilityState={{ selected: cover === "gradient:" + id }} pressedScale={0.92} onPress={() => setCover("gradient:" + id)}
        style={[ui.swatch, { borderColor: cover === "gradient:" + id ? colors.ink : "transparent" }]}>
        <CoverArt cover={"gradient:" + id} journeyId={"swatch-" + id + "-0000"} cookie={cookie} radius={12} style={StyleSheet.absoluteFill} />
      </PressableScale>)}
    </ScrollView>
    <SectionLabel colors={colors}>{t("journeys.when")}</SectionLabel>
    <View style={ui.chips}>
      {START_CHOICES.map((choice) => <Chip key={choice} colors={colors} active={!past && start === choice} onPress={() => { setPast(false); setStart(choice); }} label={t(("journeys.start." + choice) as CopyKey)} />)}
      <Chip colors={colors} icon="time-outline" active={past} onPress={() => setPast(true)} label={t("past.when")} />
    </View>
    {past ? <>
      <Text style={[ui.cardCopy, { color: colors.muted, marginTop: -6 }]}>{t("past.earlierHint")}</Text>
      <View style={ui.chips}>
        <Chip colors={colors} active={editing === "from"} onPress={() => setEditing("from")} label={t("past.from") + " · " + formatRange(pastFrom.toISOString(), null, appLocale())} />
        <Chip colors={colors} active={editing === "to"} onPress={() => setEditing("to")} label={t("past.to") + " · " + formatRange(pastTo.toISOString(), null, appLocale())} />
      </View>
      <CalendarPicker colors={colors} value={editing === "from" ? pastFrom : pastTo} max={new Date()} min={editing === "to" ? pastFrom : undefined}
        onChange={(date) => { if (editing === "from") { setPastFrom(date); if (date.getTime() > pastTo.getTime()) setPastTo(date); setEditing("to"); } else setPastTo(date); }} />
    </> : <View style={ui.chips}>{LENGTH_CHOICES.map((choice) => <Chip key={choice} colors={colors} active={length === choice} onPress={() => setLength(choice)} label={t(("journeys.length." + choice) as CopyKey)} />)}</View>}
    <SectionLabel colors={colors}>{t("journeys.whoCanSee")}</SectionLabel>
    <View style={ui.chips}>
      <Chip colors={colors} icon="people-outline" active={audience === "contacts"} onPress={() => { setAudience("contacts"); setTravellers([]); }} label={t("journeys.chosenContacts")} />
      <Chip colors={colors} icon="chatbubbles-outline" active={audience === "group"} onPress={() => { setAudience("group"); setTravellers([]); }} label={t("journeys.aGroup")} />
      <Chip colors={colors} icon="lock-closed-outline" active={audience === "me"} onPress={() => { setAudience("me"); setTravellers([]); }} label={t("past.justMe")} />
    </View>
    {audience === "me" ? <Text style={[ui.cardCopy, { color: colors.muted }]}>{t("past.justMeHint")}</Text> : conversations === null ? <ActivityIndicator color={colors.purple} /> : audience === "contacts"
      ? contacts.length ? <View style={ui.people}>{contacts.map((person) => <PersonPick key={person.id} person={person} active={picked.includes(person.id)} onPress={() => setPicked((list) => toggle(list, person.id))} colors={colors} />)}</View>
        : <Text style={[ui.cardCopy, { color: colors.muted }]}>{t("journeys.noContacts")}</Text>
      : groups.length ? <View style={ui.chips}>{groups.map((row) => <Chip key={row.id} colors={colors} icon="people" active={groupId === row.id} onPress={() => { setGroupId(row.id); setTravellers([]); }} label={row.title || t("journeys.untitledGroup")} />)}</View>
        : <Text style={[ui.cardCopy, { color: colors.muted }]}>{t("journeys.noGroups")}</Text>}
    {travellerChoices.length ? <>
      <SectionLabel colors={colors}>{t("journeys.travellingWith")}</SectionLabel>
      <Text style={[ui.cardCopy, { color: colors.muted, marginTop: -8 }]}>{t("journeys.travellingWithHint")}</Text>
      <View style={ui.people}>{travellerChoices.map((person) => <PersonPick key={person.id} person={person} active={travellers.includes(person.id)} onPress={() => setTravellers((list) => toggle(list, person.id))} colors={colors} />)}</View>
    </> : null}
    {itinerary ? <Text style={[ui.cardCopy, { color: colors.purple }]}>{t("journeys.planAttached", { count: itinerary.stops.length })}</Text> : null}
    <Primary label={t("journeys.create")} icon="trail-sign-outline" busy={busy} disabled={!canCreate} onPress={() => void create()} colors={colors} />
  </Sheet>;
}

function PersonPick({ person, active, onPress, colors }: { person: JourneyPerson; active: boolean; onPress: () => void; colors: Palette }) {
  return <PressableScale accessibilityRole="checkbox" accessibilityState={{ checked: active }} pressedScale={0.94} onPress={onPress} style={[ui.person, { borderColor: active ? colors.purple : colors.line, backgroundColor: active ? colors.lilac : colors.paper }]}>
    <PersonBadge person={person} size={28} title={personName(person, "")} />
    <Text numberOfLines={1} style={[ui.personName, { color: active ? colors.purple : colors.ink }]}>{personName(person, "")}</Text>
    {active ? <Ionicons name="checkmark-circle" size={16} color={colors.purple} /> : null}
  </PressableScale>;
}

// ---------- Timeline ----------

type Detail = { journey: JourneyDetail; people: Record<string, JourneyPerson> };

function JourneyTimeline({ journeyId, cookie, profile, onBack, onToast, onShareGlow }: { journeyId: string; cookie: string; profile: SessionUser; onBack: () => void; onToast: (text: string, tone?: "error" | "info") => void; onShareGlow: (target: GlowShareTarget) => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { height: screenH } = useWindowDimensions();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [missing, setMissing] = useState(false);
  const [sheet, setSheet] = useState<"none" | "moment" | "live" | "recap" | "settings">("none");
  const [prefill, setPrefill] = useState<{ place: string; note: string; mood: JourneyMood | null; planned?: boolean } | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [map, setMap] = useState<{ open: boolean; focusId: string | null }>({ open: false, focusId: null });
  const [viewer, setViewer] = useState<{ open: boolean; index: number }>({ open: false, index: 0 });
  const [, bump] = useState(0);
  const scrollY = useSharedValue(0);
  const coverH = 280;

  const load = useCallback(async () => {
    try { setDetail(await journeysApi.get(journeyId)); } catch (error) { if ((error as { status?: number }).status === 404) setMissing(true); }
  }, [journeyId]);
  useEffect(() => {
    void load();
    // Faster refresh while the full map is open, so live markers glide along.
    const timer = setInterval(() => void load(), map.open ? 8_000 : 20_000);
    return () => clearInterval(timer);
  }, [load, map.open]);
  useEffect(() => subscribeLiveRunners(() => bump((v) => v + 1)), []);
  // Resume this device's live sharing if the server still has it on (app restarted while sharing).
  useEffect(() => {
    const mine = detail?.journey.myLive;
    if (mine && !isSharingLive(journeyId)) void startLiveRunner(journeyId, mine.precision, mine.expiresAt).catch(() => undefined);
    if (detail && !mine && isSharingLive(journeyId)) stopLiveRunner(journeyId);
  }, [detail, journeyId]);

  const onScroll = useAnimatedScrollHandler((event) => { scrollY.value = event.contentOffset.y; });
  const coverStyle = useAnimatedStyle(() => {
    const y = scrollY.value;
    return { transform: [{ translateY: y < 0 ? y / 2 : y * 0.45 }, { scale: y < 0 ? 1 + -y / coverH : 1 }] };
  });
  const barStyle = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.value, [coverH - insets.top - 110, coverH - insets.top - 50], [0, 1], Extrapolation.CLAMP) }));

  const journey = detail?.journey;
  const trails = useLiveTrails(journey?.live);
  const openMap = useCallback((focusId: string | null) => setMap({ open: true, focusId }), []);
  const photos = useMemo(() => journeyPhotos(journey?.stops.filter((stop) => !stop.planned) ?? []), [journey?.stops]);
  const openPhoto = useCallback((photoId: string) => setViewer({ open: true, index: Math.max(0, photos.findIndex((p) => p.photoId === photoId)) }), [photos]);
  const canAdd = journey ? journey.role === "owner" || journey.role === "participant" : false;
  const owner = journey ? detail?.people[journey.ownerId] : undefined;
  const locale = appLocale();

  const suggest = async () => {
    if (!journey || suggesting) return;
    setSuggesting(true);
    try {
      const reply = await journeysApi.suggestNext(journey.id, locale);
      setPrefill({ place: reply.suggestion.place, note: [reply.suggestion.note, reply.suggestion.why].filter(Boolean).join(" "), mood: reply.suggestion.mood, planned: true });
      setSheet("moment");
    } catch (error) { onToast(errorText(error)); } finally { setSuggesting(false); }
  };

  if (missing) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 14, padding: 30 }}>
    <Ionicons name="eye-off-outline" size={32} color={colors.muted} />
    <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", textAlign: "center" }}>{t("journeys.notFound")}</Text>
    <Primary label={t("journeys.back")} onPress={onBack} colors={colors} />
  </View>;

  return <MapSnapshotHost accent={journey ? glowColor(journey.cover) : "#A855F7"}><View style={{ flex: 1 }}>
    <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: insets.bottom + (canAdd ? 120 : 50) }}>
      <Animated.View style={[{ height: coverH }, coverStyle]}>
        {journey ? <CoverArt cover={journey.cover} journeyId={journey.id} cookie={cookie} style={StyleSheet.absoluteFill} /> : <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.lilac }]} />}
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(10,8,20,0.28)" }]} />
        {journey ? <View style={[ui.coverText, { paddingTop: insets.top + 60 }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {journey.status === "active" ? <PulseDot color="#4ADE80" size={8} /> : null}
            <Text style={ui.coverEyebrow}>{journey.status === "active" ? t("journeys.statusActive") : journey.status === "upcoming" ? t("journeys.statusUpcoming") : t("journeys.statusEnded")} · {formatRange(journey.startsAt, journey.endsAt, locale)}</Text>
          </View>
          <Text style={ui.coverTitle} numberOfLines={2}>{journey.title}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 }}>
            {[journey.ownerId, ...journey.members.filter((m) => m.role === "participant").map((m) => m.userId)].slice(0, 5).map((id, index) => <View key={id} style={{ marginStart: index ? -10 : 0, borderWidth: 2, borderColor: "rgba(255,255,255,0.85)", borderRadius: 16 }}><PersonBadge person={detail?.people[id]} size={28} title={personName(detail?.people[id], "?")} /></View>)}
            <Text style={ui.coverMeta} numberOfLines={1}>{journey.role === "owner" ? t("journeys.byYou") : t("journeys.byName", { name: personName(owner, "") })}</Text>
          </View>
        </View> : null}
      </Animated.View>

      <View style={[ui.body, { backgroundColor: colors.bg }]}>
        {!journey ? <ActivityIndicator color={colors.purple} style={{ marginTop: 40 }} /> : <>
          {canAdd && journey.status !== "ended" ? <View style={ui.actions}>
            <ActionPill icon="sparkles-outline" label={suggesting ? t("journeys.thinking") : t("journeys.suggestNext")} busy={suggesting} onPress={() => void suggest()} colors={colors} />
            <ActionPill icon={isSharingLive(journey.id) ? "radio" : "radio-outline"} label={isSharingLive(journey.id) ? t("journeys.liveOn") : t("journeys.shareLive")} active={isSharingLive(journey.id)} onPress={() => setSheet("live")} colors={colors} />
            {journey.role === "owner" ? <ActionPill icon="sparkles" label={t("glows.shareAsGlow")} onPress={() => onShareGlow({
              sourceKind: "journey",
              journeyId: journey.id,
              title: journey.title,
              subtitle: formatRange(journey.startsAt, journey.endsAt, locale),
              place: journey.lastPlace ?? journey.stops.find((s) => !s.planned && s.place)?.place ?? null,
              cover: journey.cover,
              photoId: coverPhotoId(journey.cover) ?? photos[0]?.photoId ?? null,
            })} colors={colors} /> : null}
            {journey.role === "owner" ? <ActionPill icon="options-outline" label={t("journeys.manage")} onPress={() => setSheet("settings")} colors={colors} /> : null}
          </View> : journey.role === "owner" ? <View style={ui.actions}>
            <ActionPill icon="sparkles" label={t("glows.shareAsGlow")} onPress={() => onShareGlow({
              sourceKind: "journey",
              journeyId: journey.id,
              title: journey.title,
              subtitle: formatRange(journey.startsAt, journey.endsAt, locale),
              place: journey.lastPlace ?? journey.stops.find((s) => !s.planned && s.place)?.place ?? null,
              cover: journey.cover,
              photoId: coverPhotoId(journey.cover) ?? photos[0]?.photoId ?? null,
            })} colors={colors} />
            <ActionPill icon="options-outline" label={t("journeys.manage")} onPress={() => setSheet("settings")} colors={colors} />
          </View> : null}

          {journey.live.length ? <LiveStrip journey={journey} people={detail!.people} viewerId={profile.id} colors={colors} /> : null}
          <JourneyMapCard journey={journey} people={detail!.people} accent={glowColor(journey.cover)} trails={trails} onOpen={() => openMap(null)}
            fallback={<MiniMap journey={journey} people={detail!.people} colors={colors} />} />
          {journey.recap || (canAdd && journey.stops.some((s) => !s.planned)) ? <RecapCard journey={journey} canWrite={canAdd} onOpen={() => setSheet("recap")} colors={colors} /> : null}

          {journey.stops.length ? <Timeline journey={journey} detail={detail!} cookie={cookie} viewerId={profile.id} scrollY={scrollY} screenH={screenH} colors={colors} onChanged={load} onToast={onToast} onOpenMap={openMap} onOpenPhoto={openPhoto} />
            : <View style={[ui.empty, { borderColor: colors.line }]}>
              <Ionicons name="footsteps-outline" size={28} color={colors.purple} />
              <Text style={[ui.cardTitle, { color: colors.ink, textAlign: "center" }]}>{t("journeys.noStopsTitle")}</Text>
              <Text style={[ui.cardCopy, { color: colors.muted, textAlign: "center" }]}>{canAdd ? t("journeys.noStopsCopy") : t("journeys.noStopsViewer")}</Text>
            </View>}
        </>}
      </View>
    </Animated.ScrollView>

    <Animated.View pointerEvents="none" style={[ui.fadeBar, { height: insets.top + 56, backgroundColor: colors.bg, borderBottomColor: colors.line }, barStyle]}>
      <Text numberOfLines={1} style={[ui.fadeTitle, { color: colors.ink, marginTop: insets.top }]}>{journey?.title ?? ""}</Text>
    </Animated.View>
    <PressableScale accessibilityRole="button" accessibilityLabel={t("journeys.back")} pressedScale={0.9} haptic onPress={onBack} style={[ui.floatBack, { top: insets.top + 8 }]}>
      <Ionicons name={dirIcon("chevron-back")} size={21} color="white" />
    </PressableScale>
    {canAdd && journey ? <View style={[ui.fabWrap, { bottom: insets.bottom + 22 }]} pointerEvents="box-none">
      <PressableScale accessibilityRole="button" pressedScale={0.95} haptic onPress={() => { setPrefill(null); setSheet("moment"); }} style={[ui.fab, { backgroundColor: colors.purple, shadowColor: glowColor(journey.cover) }]}>
        <Ionicons name="add-circle-outline" size={20} color="white" /><Text style={ui.fabText}>{journey.status === "ended" ? t("past.addMemory") : t("journeys.addMoment")}</Text>
      </PressableScale>
    </View> : null}

    {journey ? <>
      <MomentSheet open={sheet === "moment"} journey={journey} prefill={prefill} onClose={() => setSheet("none")} onSaved={() => { setSheet("none"); void load(); journeysChanged(); }} onToast={onToast} />
      <LiveSheet open={sheet === "live"} journey={journey} people={detail!.people} viewerId={profile.id} onClose={() => setSheet("none")} onChanged={() => void load()} onToast={onToast} />
      <RecapSheet open={sheet === "recap"} journey={journey} canWrite={canAdd} onClose={() => setSheet("none")} onChanged={() => void load()} onToast={onToast} />
      {journey.role === "owner" ? <SettingsSheet open={sheet === "settings"} journey={journey} onClose={() => setSheet("none")} onChanged={() => void load()} onDeleted={() => { setSheet("none"); journeysChanged(); onBack(); }} onToast={onToast} /> : null}
      <JourneyPhotoViewer open={viewer.open} journeyId={journey.id} photos={photos} startIndex={viewer.index} people={detail!.people} cookie={cookie} onClose={() => setViewer((v) => ({ ...v, open: false }))} />
      <JourneyMapScreen open={map.open} journey={journey} people={detail!.people} accent={glowColor(journey.cover)} viewerId={profile.id} trails={trails} focusId={map.focusId} onClose={() => setMap((m) => ({ ...m, open: false }))} />
    </> : null}
  </View></MapSnapshotHost>;
}

function ActionPill({ icon, label, onPress, colors, active, busy }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; colors: Palette; active?: boolean; busy?: boolean }) {
  return <PressableScale accessibilityRole="button" pressedScale={0.95} haptic onPress={onPress} disabled={busy}
    style={[ui.pill, { backgroundColor: active ? colors.greenWash : colors.paper, borderColor: active ? colors.green : colors.line }]}>
    {busy ? <ActivityIndicator size="small" color={colors.purple} /> : <Ionicons name={icon} size={15} color={active ? colors.green : colors.purple} />}
    <Text numberOfLines={1} style={[ui.pillText, { color: active ? colors.green : colors.ink }]}>{label}</Text>
  </PressableScale>;
}

/** The glowing line with its nodes. Rows reveal as they scroll into view; the lit part of the line grows to "now". */
function Timeline({ journey, detail, cookie, viewerId, scrollY, screenH, colors, onChanged, onToast, onOpenMap, onOpenPhoto }: { journey: JourneyDetail; detail: Detail; cookie: string; viewerId: string; scrollY: SharedValue<number>; screenH: number; colors: Palette; onChanged: () => void; onToast: (text: string, tone?: "error" | "info") => void; onOpenMap: (focusId: string | null) => void; onOpenPhoto: (photoId: string) => void }) {
  const [height, setHeight] = useState(0);
  const [containerY, setContainerY] = useState(0);
  const [currentY, setCurrentY] = useState(0);
  const lit = useSharedValue(0);
  const reduce = useReduceMotion();
  const sections = useMemo(() => groupByDay(journey.stops), [journey.stops]);
  const glow = glowColor(journey.cover);
  const [a, , c] = coverGradient(journey.cover);
  useEffect(() => {
    lit.value = withTiming(journey.currentIndex >= 0 ? currentY + 22 : 0, { duration: reduce ? 0 : 900, easing: EASE_OUT });
  }, [currentY, journey.currentIndex, lit, reduce]);
  const litStyle = useAnimatedStyle(() => ({ height: lit.value }));
  return <View onLayout={(e: LayoutChangeEvent) => { setHeight(e.nativeEvent.layout.height); setContainerY(e.nativeEvent.layout.y); }} style={{ marginTop: 8 }}>
    <View pointerEvents="none" style={[ui.lineTrack, { height, backgroundColor: colors.line }]} />
    <Animated.View pointerEvents="none" style={[ui.lineLit, litStyle]}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: glow, opacity: 0.22, borderRadius: 6, transform: [{ scaleX: 3.2 }] }]} />
      <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 4 100">
        <Defs><LinearGradient id="lit" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor={a} /><Stop offset="1" stopColor={c} /></LinearGradient></Defs>
        <Rect x={0} y={0} width={4} height={100} rx={2} fill="url(#lit)" />
      </Svg>
    </Animated.View>
    {sections.map((section) => <React.Fragment key={section.key}>
      <View style={ui.dayRow}>
        <View style={ui.gutter}><View style={[ui.dayDiamond, { backgroundColor: colors.bg, borderColor: glow }]} /></View>
        <Text style={[ui.dayLabel, { color: colors.purple }]}>{formatDay(section.date, appLocale())}</Text>
      </View>
      {section.items.map(({ stop, index }) => <Reveal key={stop.id} scrollY={scrollY} screenH={screenH} offsetY={TIMELINE_TOP + containerY}
        onY={index === journey.currentIndex ? setCurrentY : undefined}>
        <StopRow stop={stop} journey={journey} detail={detail} cookie={cookie} viewerId={viewerId} current={index === journey.currentIndex} colors={colors} onChanged={onChanged} onToast={onToast} onOpenMap={onOpenMap} onOpenPhoto={onOpenPhoto} />
      </Reveal>)}
    </React.Fragment>)}
  </View>;
}

/** Fades and lifts a row in as it enters the viewport (scroll-linked, runs on the UI thread). */
function Reveal({ children, scrollY, screenH, offsetY, onY }: { children: React.ReactNode; scrollY: SharedValue<number>; screenH: number; offsetY: number; onY?: (y: number) => void }) {
  const reduce = useReduceMotion();
  const y = useSharedValue(0);
  const style = useAnimatedStyle(() => {
    if (reduce || y.value === 0) return { opacity: 1, transform: [{ translateY: 0 }] };
    const visible = scrollY.value + screenH - (offsetY + y.value);
    const p = interpolate(visible, [-40, 110], [0, 1], Extrapolation.CLAMP);
    return { opacity: 0.25 + 0.75 * p, transform: [{ translateY: (1 - p) * 22 }] };
  });
  return <Animated.View style={style} onLayout={(e: LayoutChangeEvent) => {
    const top = e.nativeEvent.layout.y;
    y.value = top;
    onY?.(top);
  }}>{children}</Animated.View>;
}

function StopRow({ stop, journey, detail, cookie, viewerId, current, colors, onChanged, onToast, onOpenMap, onOpenPhoto }: { stop: JourneyStop; journey: JourneyDetail; detail: Detail; cookie: string; viewerId: string; current: boolean; colors: Palette; onChanged: () => void; onToast: (text: string, tone?: "error" | "info") => void; onOpenMap: (focusId: string | null) => void; onOpenPhoto: (photoId: string) => void }) {
  const glow = glowColor(journey.cover);
  const author = detail.people[stop.authorId];
  const canEdit = journey.role === "owner" || (journey.role === "participant" && stop.authorId === viewerId);
  const [busy, setBusy] = useState<"caption" | "checkin" | "delete" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => { if (!confirmDelete) return; const timer = setTimeout(() => setConfirmDelete(false), 3500); return () => clearTimeout(timer); }, [confirmDelete]);
  const run = async (kind: "caption" | "checkin" | "delete") => {
    setBusy(kind);
    try {
      if (kind === "caption") await journeysApi.caption(journey.id, stop.id, appLocale());
      if (kind === "checkin") await journeysApi.updateStop(journey.id, stop.id, { planned: false });
      if (kind === "delete") await journeysApi.removeStop(journey.id, stop.id);
      void Haptics.selectionAsync().catch(() => undefined);
      onChanged();
    } catch (error) { onToast(errorText(error)); } finally { setBusy(null); setConfirmDelete(false); }
  };
  const emoji = moodEmoji(stop.mood);
  return <View style={ui.stopRow}>
    <View style={ui.gutter}>
      {current ? <PulseDot color={glow} size={16} style={{ marginTop: 16 }} /> : <View style={[ui.node, stop.planned
        ? { borderStyle: "dashed", borderColor: colors.faint, backgroundColor: colors.bg }
        : { borderColor: glow, backgroundColor: colors.bg, shadowColor: glow }]}>
        {!stop.planned ? <View style={[ui.nodeCore, { backgroundColor: glow }]} /> : null}
      </View>}
    </View>
    <View style={[ui.stopCard, { backgroundColor: colors.paper, borderColor: current ? glow : colors.line, opacity: stop.planned ? 0.82 : 1 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={[ui.stopTime, { color: colors.muted }]}>{formatClock(stop.at, appLocale())}</Text>
        {stop.planned ? <View style={[ui.status, { backgroundColor: colors.lilac }]}><Text style={[ui.statusText, { color: colors.purple }]}>{t("journeys.planned")}</Text></View> : null}
        {current ? <View style={[ui.status, { backgroundColor: colors.greenWash }]}><Text style={[ui.statusText, { color: colors.green }]}>{t("journeys.youAreHere")}</Text></View> : null}
        <View style={{ flex: 1 }} />
        {author && author.id !== journey.ownerId ? <PersonBadge person={author} size={18} title={personName(author, "")} /> : null}
      </View>
      <Text style={[ui.stopPlace, { color: colors.ink }]}>{stop.place}{emoji ? "  " + emoji : ""}</Text>
      {stop.note ? <Text style={[ui.stopNote, { color: colors.ink }]}>{stop.note}</Text> : null}
      {stop.caption ? <View style={{ flexDirection: "row", gap: 6, marginTop: 8 }}><Ionicons name="sparkles" size={13} color={colors.purple} style={{ marginTop: 2 }} /><Text style={[ui.caption, { color: colors.purple }]}>{stop.caption}</Text></View> : null}
      {stop.photoIds.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }} contentContainerStyle={{ gap: 8 }}>
        {stop.photoIds.map((id) => <PressableScale key={id} accessibilityRole="imagebutton" accessibilityLabel={t("photos.open")} pressedScale={0.96} onPress={() => onOpenPhoto(id)}>
          <Image source={{ uri: API_URL + journeysApi.photoPath(journey.id, id), headers: authHeaders(cookie) }} style={[ui.photo, { backgroundColor: colors.lilac }]} contentFit="cover" transition={240} />
        </PressableScale>)}
      </ScrollView> : null}
      {stop.location ? <View style={[ui.locChip, { backgroundColor: colors.lilac }]}>
        <Ionicons name={stop.location.precision === "precise" ? "location" : "location-outline"} size={12} color={colors.purple} />
        <Text style={[ui.locText, { color: colors.purple }]}>{stop.location.precision === "precise" ? t("journeys.preciseSpot") : t("journeys.approxArea")} · {Date.parse(stop.location.expiresAt) - Date.now() > 5 * 365 * 86_400_000 ? t("jmap.pinnedPlace") : t("journeys.locationExpires", { date: formatRange(stop.location.expiresAt, null, appLocale()) })}</Text>
      </View> : null}
      {stop.location ? <MiniMapPreview lat={stop.location.lat} lng={stop.location.lng} precision={stop.location.precision} accent={glow} onPress={() => onOpenMap("stop:" + stop.id)} /> : null}
      {canEdit ? <View style={ui.stopActions}>
        {stop.planned ? <StopAction icon="checkmark-circle-outline" label={t("journeys.checkIn")} busy={busy === "checkin"} onPress={() => void run("checkin")} colors={colors} /> : null}
        {!stop.planned ? <StopAction icon="sparkles-outline" label={stop.caption ? t("journeys.recaption") : t("journeys.caption")} busy={busy === "caption"} onPress={() => void run("caption")} colors={colors} /> : null}
        <StopAction icon="trash-outline" label={confirmDelete ? t("journeys.tapToDelete") : t("journeys.delete")} danger={confirmDelete} busy={busy === "delete"} onPress={() => (confirmDelete ? void run("delete") : setConfirmDelete(true))} colors={colors} />
      </View> : null}
    </View>
  </View>;
}

function StopAction({ icon, label, onPress, busy, danger, colors }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; busy?: boolean; danger?: boolean; colors: Palette }) {
  return <Pressable accessibilityRole="button" disabled={busy} onPress={onPress} hitSlop={6} style={({ pressed }) => [ui.stopAction, pressed && { opacity: 0.6 }]}>
    {busy ? <ActivityIndicator size="small" color={colors.purple} /> : <Ionicons name={icon} size={14} color={danger ? colors.red : colors.purple} />}
    <Text style={[ui.stopActionText, { color: danger ? colors.red : colors.purple }]}>{label}</Text>
  </Pressable>;
}

function LiveStrip({ journey, people, viewerId, colors }: { journey: JourneyDetail; people: Record<string, JourneyPerson>; viewerId: string; colors: Palette }) {
  const now = new Date();
  return <View style={[ui.liveCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><PulseDot color="#22C55E" size={8} /><Text style={[ui.cardTitle, { color: colors.ink }]}>{t("journeys.liveNow")}</Text></View>
    {journey.live.map((share) => {
      const person = people[share.userId];
      const left = durationParts(minutesLeft(share.expiresAt, now));
      const seen = share.position?.at ? Math.max(0, Math.round((now.getTime() - Date.parse(share.position.at)) / 60_000)) : null;
      return <View key={share.userId} style={ui.liveRow}>
        <PersonBadge person={person} size={30} title={personName(person, "?")} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: colors.ink, fontWeight: "700", fontSize: 13, textAlign: "left" }}>{share.userId === viewerId ? t("journeys.you") : personName(person, "")}</Text>
          <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11, marginTop: 2, textAlign: "left" }}>
            {(share.precision === "precise" ? t("journeys.precise") : t("journeys.approximate")) + " · " + (seen === null ? t("journeys.waitingForFix") : seen < 1 ? t("journeys.justNow") : t("journeys.minutesAgo", { count: seen })) + " · " + t("journeys.stopsIn", { hours: left.hours, minutes: left.minutes })}
          </Text>
        </View>
      </View>;
    })}
  </View>;
}

/** A small route sketch from stop locations and live points (no map tiles, nothing leaves the app). */
function MiniMap({ journey, people, colors }: { journey: JourneyDetail; people: Record<string, JourneyPerson>; colors: Palette }) {
  const [width, setWidth] = useState(0);
  const stops = journey.stops.filter((stop) => stop.location);
  const live = journey.live.filter((share) => share.position);
  const all = [...stops.map((stop) => stop.location!), ...live.map((share) => share.position!)];
  if (all.length === 0) return null;
  const height = 150;
  const points = width ? projectPoints(all, width, height) : [];
  const route = points.slice(0, stops.length);
  const glow = glowColor(journey.cover);
  return <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={[ui.mapCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
    {width ? <Svg width={width} height={height}>
      {[0.25, 0.5, 0.75].map((f) => <Rect key={"h" + f} x={0} y={height * f} width={width} height={StyleSheet.hairlineWidth} fill={colors.line} />)}
      {[0.2, 0.4, 0.6, 0.8].map((f) => <Rect key={"v" + f} x={width * f} y={0} width={StyleSheet.hairlineWidth} height={height} fill={colors.line} />)}
      {route.length > 1 ? <><Path d={smoothPath(route)} stroke={glow} strokeOpacity={0.22} strokeWidth={9} fill="none" strokeLinecap="round" /><Path d={smoothPath(route)} stroke={glow} strokeWidth={2.5} fill="none" strokeLinecap="round" /></> : null}
      {route.map((p, i) => <Circle key={"s" + i} cx={p.x} cy={p.y} r={4.5} fill={colors.paper} stroke={glow} strokeWidth={2.5} />)}
      {points.slice(stops.length).map((p, i) => <React.Fragment key={"l" + i}><Circle cx={p.x} cy={p.y} r={11} fill="#22C55E" opacity={0.2} /><Circle cx={p.x} cy={p.y} r={5} fill="#22C55E" stroke="white" strokeWidth={2} /></React.Fragment>)}
    </Svg> : <View style={{ height }} />}
    <View style={ui.mapLegend}>
      <Ionicons name="map-outline" size={12} color={colors.muted} />
      <Text style={[ui.mapLegendText, { color: colors.muted }]} numberOfLines={1}>{t("journeys.routeSketch")}{live.length ? " · " + live.map((share) => personName(people[share.userId], "")).join(", ") : ""}</Text>
    </View>
  </View>;
}

function RecapCard({ journey, canWrite, onOpen, colors }: { journey: JourneyDetail; canWrite: boolean; onOpen: () => void; colors: Palette }) {
  return <PressableScale accessibilityRole="button" pressedScale={0.98} onPress={onOpen} style={[ui.recapCard, { backgroundColor: colors.lilac, borderColor: colors.lilac2 }]}>
    <Ionicons name="book-outline" size={18} color={colors.purple} />
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={[ui.cardTitle, { color: colors.purple }]}>{journey.recap ? journey.recap.title : t("journeys.recapTitle")}</Text>
      <Text numberOfLines={2} style={[ui.cardCopy, { color: colors.purple, opacity: 0.85 }]}>{journey.recap ? journey.recap.story : canWrite ? t("journeys.recapHint") : ""}</Text>
    </View>
    <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.purple} />
  </PressableScale>;
}

// ---------- Sheets ----------

async function pickPhotos(limit: number) {
  const result = await withExternalActivity(async () => {
    const permission = await checkLibraryPickPermission(() => ImagePicker.requestMediaLibraryPermissionsAsync());
    if (!permission.granted) return null;
    return ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: limit, quality: 1, exif: false });
  });
  if (!result || result.canceled) return [];
  const prepared: { uri: string; base64: string }[] = [];
  for (const asset of result.assets.slice(0, limit)) {
    const longest = Math.max(asset.width || 1600, asset.height || 1600);
    const scale = Math.min(1, 1600 / longest);
    const out = await ImageManipulator.manipulateAsync(asset.uri, scale < 1 ? [{ resize: { width: Math.round((asset.width || 1600) * scale) } }] : [], { compress: 0.72, format: ImageManipulator.SaveFormat.JPEG, base64: true });
    if (out.base64) prepared.push({ uri: out.uri, base64: out.base64 });
  }
  return prepared;
}

function MomentSheet({ open, journey, prefill, onClose, onSaved, onToast }: { open: boolean; journey: JourneyDetail; prefill: { place: string; note: string; mood: JourneyMood | null; planned?: boolean } | null; onClose: () => void; onSaved: () => void; onToast: (text: string, tone?: "error" | "info") => void }) {
  const colors = useColors();
  const ended = journey.status === "ended";
  const [place, setPlace] = useState("");
  const [note, setNote] = useState("");
  const [mood, setMood] = useState<JourneyMood | null>(null);
  const [when, setWhen] = useState<"now" | "later" | "earlier">("now");
  const [photos, setPhotos] = useState<{ uri: string; base64: string }[]>([]);
  const [withLocation, setWithLocation] = useState(false);
  const [locMode, setLocMode] = useState<"here" | "map">("here");
  const [picked, setPicked] = useState<{ lat: number; lng: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [precision, setPrecision] = useState<LocationPrecision>("coarse");
  const [keepDays, setKeepDays] = useState<0 | 1 | 7 | 30>(7);
  const [day, setDay] = useState(() => new Date());
  const [minutes, setMinutes] = useState(12 * 60);
  const [busy, setBusy] = useState(false);
  const planned = when === "later";
  const earlier = when === "earlier";
  const days = useMemo(() => journeyDays(journey.startsAt, journey.endsAt, new Date()), [journey.startsAt, journey.endsAt]);
  const lastPin = useMemo(() => [...journey.stops].reverse().find((stop) => stop.location)?.location ?? null, [journey.stops]);
  useEffect(() => {
    if (!open) return;
    setPlace(prefill?.place ?? ""); setNote(prefill?.note ?? ""); setMood(prefill?.mood ?? null);
    setWhen(ended ? "earlier" : prefill?.planned ? "later" : "now");
    setPhotos([]); setWithLocation(false); setPicked(null);
    setLocMode(ended ? "map" : "here"); setKeepDays(ended ? 0 : 7);
    setDay(days[days.length - 1] ?? new Date()); setMinutes(12 * 60);
  }, [open, prefill, ended, days]);
  useEffect(() => { if (earlier) { setLocMode("map"); setKeepDays(0); } }, [earlier]);
  const at = earlier ? momentTime(day, minutes, journey, new Date()) : null;

  const save = async () => {
    if (!place.trim() || busy) return;
    setBusy(true);
    try {
      let location: { lat: number; lng: number; precision: LocationPrecision; keepDays: 0 | 1 | 7 | 30 } | null = null;
      if (withLocation && !planned) {
        if (locMode === "map") {
          if (!picked) { setPicking(true); setBusy(false); return; }
          location = { ...picked, precision, keepDays };
        } else {
          const position = await currentPosition(precision);
          if (!position) { onToast(t("journeys.locationDenied")); setBusy(false); return; }
          location = { lat: position.lat, lng: position.lng, precision, keepDays };
        }
      }
      const photoIds: string[] = [];
      for (const photo of photos) photoIds.push((await journeysApi.uploadPhoto(journey.id, photo.base64)).id);
      await journeysApi.addStop(journey.id, { place: place.trim(), ...(note.trim() ? { note: note.trim() } : {}), mood, planned, location, photoIds, ...(at ? { at: at.toISOString() } : {}) });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onSaved();
    } catch (error) { onToast(errorText(error)); } finally { setBusy(false); }
  };

  const locale = appLocale();
  const keepChoices: (0 | 1 | 7 | 30)[] = earlier ? [0, 30] : [0, ...KEEP_DAYS];
  return <>
    <Sheet open={open} onClose={onClose} title={prefill ? t("journeys.sophiaSuggests") : ended ? t("past.addMemory") : t("journeys.addMoment")}>
      <Field value={place} onChangeText={setPlace} placeholder={t("journeys.placePlaceholder")} colors={colors} maxLength={80} />
      <Field value={note} onChangeText={setNote} placeholder={t("journeys.notePlaceholder")} colors={colors} maxLength={600} multiline />
      <SectionLabel colors={colors}>{t("journeys.mood")}</SectionLabel>
      <View style={ui.chips}>{MOODS.map((entry) => <Chip key={entry.id} colors={colors} active={mood === entry.id} onPress={() => setMood(mood === entry.id ? null : entry.id)} label={entry.emoji + " " + t(("journeys.mood." + entry.id) as CopyKey)} />)}</View>
      {!ended ? <View style={ui.chips}>
        <Chip colors={colors} icon="flag-outline" active={when === "now"} onPress={() => setWhen("now")} label={t("journeys.happeningNow")} />
        <Chip colors={colors} icon="time-outline" active={planned} onPress={() => setWhen("later")} label={t("journeys.planForLater")} />
        <Chip colors={colors} icon="calendar-outline" active={earlier} onPress={() => setWhen("earlier")} label={t("past.when")} />
      </View> : null}
      {earlier ? <>
        <SectionLabel colors={colors}>{t("past.whenWasIt")}</SectionLabel>
        {days.length > 1 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {days.map((d) => <Chip key={d.toISOString()} colors={colors} active={d.toDateString() === day.toDateString()} onPress={() => setDay(d)} label={formatDay(d, locale)} />)}
        </ScrollView> : null}
        <View style={[ui.toggleRow, { borderColor: colors.line, backgroundColor: colors.paper }]}>
          <Ionicons name="time-outline" size={18} color={colors.purple} />
          <Text style={{ flex: 1, color: colors.ink, fontWeight: "700", fontSize: 14, textAlign: "left" }}>{at ? formatDay(at, locale) + " · " + formatClock(at.toISOString(), locale) : ""}</Text>
          <PressableScale accessibilityRole="button" accessibilityLabel="-30" pressedScale={0.9} onPress={() => setMinutes((m) => Math.max(0, m - 30))} style={[ui.round, { backgroundColor: colors.bg, borderColor: colors.line }]}><Ionicons name="remove" size={18} color={colors.ink} /></PressableScale>
          <PressableScale accessibilityRole="button" accessibilityLabel="+30" pressedScale={0.9} onPress={() => setMinutes((m) => Math.min(24 * 60 - 30, m + 30))} style={[ui.round, { backgroundColor: colors.bg, borderColor: colors.line }]}><Ionicons name="add" size={18} color={colors.ink} /></PressableScale>
        </View>
      </> : null}
      {!planned ? <>
        <SectionLabel colors={colors}>{t("journeys.photos")}</SectionLabel>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {photos.map((photo, index) => <Pressable key={photo.uri} accessibilityRole="button" accessibilityLabel={t("journeys.removePhoto")} onPress={() => setPhotos((list) => list.filter((_, i) => i !== index))}>
            <Image source={{ uri: photo.uri }} style={[ui.photo, { width: 76, height: 76 }]} contentFit="cover" />
            <View style={ui.photoRemove}><Ionicons name="close" size={12} color="white" /></View>
          </Pressable>)}
          {photos.length < 6 ? <PressableScale accessibilityRole="button" accessibilityLabel={t("journeys.addPhotos")} pressedScale={0.94} onPress={() => void pickPhotos(6 - photos.length).then((more) => setPhotos((list) => [...list, ...more].slice(0, 6))).catch(() => onToast(t("journeys.somethingWrong")))}
            style={[ui.addPhoto, { borderColor: colors.line, backgroundColor: colors.paper }]}><Ionicons name="images-outline" size={22} color={colors.purple} /></PressableScale> : null}
        </ScrollView>
        <Pressable accessibilityRole="switch" accessibilityState={{ checked: withLocation }} onPress={() => setWithLocation((v) => !v)} style={[ui.toggleRow, { borderColor: colors.line, backgroundColor: colors.paper }]}>
          <Ionicons name={withLocation ? "location" : "location-outline"} size={18} color={colors.purple} />
          <View style={{ flex: 1 }}><Text style={{ color: colors.ink, fontWeight: "700", fontSize: 13, textAlign: "left" }}>{t("journeys.addLocation")}</Text><Text style={{ color: colors.muted, fontSize: 11, marginTop: 2, textAlign: "left" }}>{t("journeys.addLocationHint")}</Text></View>
          <Switch on={withLocation} colors={colors} />
        </Pressable>
        {withLocation ? <>
          <View style={ui.chips}>
            {!earlier ? <Chip colors={colors} icon="navigate-outline" active={locMode === "here"} onPress={() => setLocMode("here")} label={t("past.useCurrent")} /> : null}
            <Chip colors={colors} icon="map-outline" active={locMode === "map"} onPress={() => { setLocMode("map"); setPicking(true); }} label={picked && locMode === "map" ? t("past.chosenPlace") + " ✓" : t("past.pickOnMap")} />
          </View>
          <View style={ui.chips}>
            <Chip colors={colors} active={precision === "coarse"} onPress={() => setPrecision("coarse")} label={t("journeys.approximate")} />
            <Chip colors={colors} active={precision === "precise"} onPress={() => setPrecision("precise")} label={t("journeys.precise")} />
          </View>
          <View style={ui.chips}>{keepChoices.map((days) => <Chip key={days} colors={colors} active={keepDays === days} onPress={() => setKeepDays(days)} label={days === 0 ? t("past.keepPin") : days === 1 ? t("journeys.keepOneDay") : t("journeys.keepDays", { count: days })} />)}</View>
        </> : null}
      </> : null}
      <Primary label={t("journeys.saveMoment")} icon="checkmark" busy={busy} disabled={!place.trim()} onPress={() => void save()} colors={colors} />
    </Sheet>
    <MapPicker open={picking} initial={picked ?? (lastPin ? { lat: lastPin.lat, lng: lastPin.lng } : null)} accent={glowColor(journey.cover)}
      onCancel={() => setPicking(false)} onPick={(point) => { setPicked(point); setLocMode("map"); setPicking(false); }}
      onLocateMe={async () => { const position = await currentPosition("precise").catch(() => null); return position ? { lat: position.lat, lng: position.lng } : null; }} />
  </>;
}

function Switch({ on, colors }: { on: boolean; colors: Palette }) {
  const p = useSharedValue(on ? 1 : 0);
  useEffect(() => { p.value = withTiming(on ? 1 : 0, { duration: 200, easing: EASE_OUT }); }, [on, p]);
  const dir = isRTL() ? -1 : 1;
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: p.value * 18 * dir }] }));
  return <View style={[ui.switch, { backgroundColor: on ? colors.green : colors.line }]}><Animated.View style={[ui.knob, knob]} /></View>;
}

function LiveSheet({ open, journey, people, viewerId, onClose, onChanged, onToast }: { open: boolean; journey: JourneyDetail; people: Record<string, JourneyPerson>; viewerId: string; onClose: () => void; onChanged: () => void; onToast: (text: string, tone?: "error" | "info") => void }) {
  const colors = useColors();
  const sharing = isSharingLive(journey.id) || Boolean(journey.myLive);
  const [precision, setPrecision] = useState<LocationPrecision>(journey.myLive?.precision ?? "coarse");
  const [minutes, setMinutes] = useState<number>(60);
  const [everyone, setEveryone] = useState(true);
  const [viewers, setViewers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setPrecision(journey.myLive?.precision ?? "coarse");
    setEveryone(!journey.myLive?.viewerIds.length);
    setViewers(journey.myLive?.viewerIds ?? []);
  }, [open, journey.myLive]);
  const candidates = [journey.ownerId, ...journey.members.map((m) => m.userId)].filter((id, i, all) => id !== viewerId && all.indexOf(id) === i);

  const start = async () => {
    setBusy(true);
    try {
      if (!(await ensureLocationPermission())) { onToast(t("journeys.locationDenied")); return; }
      const reply = await journeysApi.startLive(journey.id, { precision, minutes, ...(everyone ? {} : { viewerIds: viewers }) });
      await startLiveRunner(journey.id, reply.live.precision, reply.live.expiresAt);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onToast(t("journeys.liveStarted"), "info");
      onChanged();
      onClose();
    } catch (error) { onToast(errorText(error)); } finally { setBusy(false); }
  };
  const stop = async () => {
    setBusy(true);
    stopLiveRunner(journey.id);
    try { await journeysApi.stopLive(journey.id); onToast(t("journeys.liveStopped"), "info"); onChanged(); onClose(); } catch (error) { onToast(errorText(error)); } finally { setBusy(false); }
  };
  const until = new Date(Date.now() + minutes * 60_000);
  return <Sheet open={open} onClose={onClose} title={t("journeys.liveTitle")}>
    <Text style={[ui.cardCopy, { color: colors.muted }]}>{t("journeys.liveExplain")}</Text>
    {sharing && journey.myLive ? <View style={[ui.liveOn, { backgroundColor: colors.greenWash }]}>
      <PulseDot color={colors.green} size={8} />
      <Text style={{ color: colors.green, fontWeight: "700", fontSize: 12, flex: 1, textAlign: "left" }}>{t("journeys.liveUntil", { time: formatClock(journey.myLive.expiresAt, appLocale()) })}</Text>
    </View> : null}
    <SectionLabel colors={colors}>{t("journeys.precision")}</SectionLabel>
    <View style={ui.chips}>
      <Chip colors={colors} icon="ellipse-outline" active={precision === "coarse"} onPress={() => setPrecision("coarse")} label={t("journeys.approximateKm")} />
      <Chip colors={colors} icon="locate-outline" active={precision === "precise"} onPress={() => setPrecision("precise")} label={t("journeys.precise")} />
    </View>
    <SectionLabel colors={colors}>{t("journeys.stopAutomatically")}</SectionLabel>
    <View style={ui.chips}>{LIVE_DURATIONS.map((value) => { const parts = durationParts(value); return <Chip key={value} colors={colors} active={minutes === value} onPress={() => setMinutes(value)} label={parts.hours ? t("journeys.hoursShort", { count: parts.hours }) : t("journeys.minutesShort", { count: parts.minutes })} />; })}</View>
    <Text style={[ui.cardCopy, { color: colors.muted, marginTop: -6 }]}>{t("journeys.untilTime", { time: formatClock(until.toISOString(), appLocale()) })}</Text>
    <SectionLabel colors={colors}>{t("journeys.whoSeesLive")}</SectionLabel>
    <View style={ui.chips}>
      <Chip colors={colors} active={everyone} onPress={() => setEveryone(true)} label={t("journeys.everyoneOnJourney")} />
      <Chip colors={colors} active={!everyone} onPress={() => setEveryone(false)} label={t("journeys.onlySome")} />
    </View>
    {!everyone ? <View style={ui.people}>{candidates.map((id) => people[id] ? <PersonPick key={id} person={people[id]!} active={viewers.includes(id)} onPress={() => setViewers((list) => (list.includes(id) ? list.filter((v) => v !== id) : [...list, id]))} colors={colors} /> : null)}</View> : null}
    <Primary label={sharing ? t("journeys.updateLive") : t("journeys.startLive")} icon="radio-outline" busy={busy} disabled={!everyone && viewers.length === 0} onPress={() => void start()} colors={colors} />
    {sharing ? <PressableScale accessibilityRole="button" pressedScale={0.97} onPress={() => void stop()} style={[ui.secondary, { borderColor: colors.red }]}><Ionicons name="stop-circle-outline" size={17} color={colors.red} /><Text style={{ color: colors.red, fontWeight: "700" }}>{t("journeys.stopLive")}</Text></PressableScale> : null}
    <View style={ui.privacyNote}><Ionicons name="shield-checkmark-outline" size={13} color={colors.faint} /><Text style={[ui.privacyText, { color: colors.faint }]}>{t("journeys.liveForeground")}</Text></View>
  </Sheet>;
}

function RecapSheet({ open, journey, canWrite, onClose, onChanged, onToast }: { open: boolean; journey: JourneyDetail; canWrite: boolean; onClose: () => void; onChanged: () => void; onToast: (text: string, tone?: "error" | "info") => void }) {
  const colors = useColors();
  const [busy, setBusy] = useState(false);
  const write = async () => {
    setBusy(true);
    try { await journeysApi.recap(journey.id, appLocale()); onChanged(); } catch (error) { onToast(errorText(error)); } finally { setBusy(false); }
  };
  return <Sheet open={open} onClose={onClose} title={journey.recap?.title ?? t("journeys.recapTitle")}>
    {journey.recap ? journey.recap.story.split(/\n{2,}/).map((paragraph, index) => <Text key={index} style={[ui.story, { color: colors.ink }]}>{paragraph}</Text>)
      : <Text style={[ui.cardCopy, { color: colors.muted }]}>{t("journeys.recapHint")}</Text>}
    {canWrite ? <Primary label={journey.recap ? t("journeys.rewriteRecap") : t("journeys.writeRecap")} icon="sparkles-outline" busy={busy} onPress={() => void write()} colors={colors} tone="sophia" /> : null}
  </Sheet>;
}

function SettingsSheet({ open, journey, onClose, onChanged, onDeleted, onToast }: { open: boolean; journey: JourneyDetail; onClose: () => void; onChanged: () => void; onDeleted: () => void; onToast: (text: string, tone?: "error" | "info") => void }) {
  const colors = useColors();
  const [busy, setBusy] = useState<"cover" | "end" | "delete" | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { if (!open) setConfirm(false); }, [open]);
  const act = async (kind: "cover" | "end" | "delete", work: () => Promise<unknown>) => {
    setBusy(kind);
    try { await work(); if (kind === "delete") onDeleted(); else { onChanged(); onClose(); } } catch (error) { onToast(errorText(error)); } finally { setBusy(null); }
  };
  return <Sheet open={open} onClose={onClose} title={t("journeys.manage")}>
    <SectionLabel colors={colors}>{t("journeys.cover")}</SectionLabel>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
      {COVER_IDS.map((id) => <PressableScale key={id} accessibilityRole="button" accessibilityLabel={id} pressedScale={0.92} onPress={() => void act("cover", () => journeysApi.update(journey.id, { cover: "gradient:" + id }))}
        style={[ui.swatch, { borderColor: journey.cover === "gradient:" + id ? colors.ink : "transparent" }]}>
        <View style={[StyleSheet.absoluteFill, { borderRadius: 12, overflow: "hidden" }]}><Svg style={StyleSheet.absoluteFill} viewBox="0 0 10 10" preserveAspectRatio="none"><Defs><LinearGradient id={"sw" + id} x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor={coverGradient("gradient:" + id)[0]} /><Stop offset="1" stopColor={coverGradient("gradient:" + id)[2]} /></LinearGradient></Defs><Rect x={0} y={0} width={10} height={10} fill={"url(#sw" + id + ")"} /></Svg></View>
      </PressableScale>)}
      <PressableScale accessibilityRole="button" accessibilityLabel={t("journeys.coverPhoto")} pressedScale={0.92} onPress={() => void act("cover", async () => {
        const [photo] = await pickPhotos(1);
        if (!photo) return;
        const uploaded = await journeysApi.uploadPhoto(journey.id, photo.base64);
        await journeysApi.update(journey.id, { cover: "photo:" + uploaded.id });
      })} style={[ui.swatch, { borderColor: colors.line, alignItems: "center", justifyContent: "center", backgroundColor: colors.paper }]}>
        {busy === "cover" ? <ActivityIndicator size="small" color={colors.purple} /> : <Ionicons name="image-outline" size={20} color={colors.purple} />}
      </PressableScale>
    </ScrollView>
    {journey.status !== "ended" ? <PressableScale accessibilityRole="button" pressedScale={0.97} onPress={() => void act("end", () => journeysApi.update(journey.id, { end: true }))} style={[ui.secondary, { borderColor: colors.line }]}>
      {busy === "end" ? <ActivityIndicator size="small" color={colors.purple} /> : <Ionicons name="flag-outline" size={17} color={colors.purple} />}<Text style={{ color: colors.purple, fontWeight: "700" }}>{t("journeys.endJourney")}</Text>
    </PressableScale> : null}
    <PressableScale accessibilityRole="button" pressedScale={0.97} onPress={() => (confirm ? void act("delete", () => journeysApi.remove(journey.id)) : setConfirm(true))} style={[ui.secondary, { borderColor: colors.red, backgroundColor: confirm ? colors.redWash : "transparent" }]}>
      {busy === "delete" ? <ActivityIndicator size="small" color={colors.red} /> : <Ionicons name="trash-outline" size={17} color={colors.red} />}<Text style={{ color: colors.red, fontWeight: "700" }}>{confirm ? t("journeys.confirmDeleteJourney") : t("journeys.deleteJourney")}</Text>
    </PressableScale>
    <Text style={[ui.cardCopy, { color: colors.muted }]}>{t("journeys.deleteExplain")}</Text>
  </Sheet>;
}

const ui = StyleSheet.create({
  topBar: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  topTitle: { flex: 1, fontFamily: "Georgia", fontSize: 22, textAlign: "center" },
  round: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  sophiaCard: { padding: 16, borderRadius: 22, borderWidth: 1, gap: 10 },
  cardTitle: { fontSize: 14, fontWeight: "700", textAlign: "left" },
  cardCopy: { fontSize: 12, lineHeight: 18, textAlign: "left" },
  field: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11, fontSize: 14 },
  primary: { minHeight: 48, borderRadius: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 16 },
  primaryText: { color: "white", fontSize: 14, fontWeight: "700" },
  secondary: { minHeight: 46, borderRadius: 16, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  sectionLabel: { fontSize: 11, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase", textAlign: "left" },
  notice: { padding: 16, borderRadius: 16, borderWidth: 1 },
  empty: { alignItems: "center", gap: 8, padding: 26, borderRadius: 22, borderWidth: 1, borderStyle: "dashed", marginTop: 12 },
  privacyNote: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 10 },
  privacyText: { fontSize: 10, lineHeight: 15, textAlign: "center", flexShrink: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 10, borderRadius: 20, borderWidth: 1 },
  rowArt: { width: 62, height: 62, borderRadius: 16, shadowOpacity: 0.45, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 4 },
  rowTitle: { fontSize: 14, fontWeight: "700", textAlign: "left" },
  rowMeta: { fontSize: 11, textAlign: "left" },
  status: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  statusText: { fontSize: 10, fontWeight: "700" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 34, paddingHorizontal: 12, borderRadius: 17, borderWidth: 1 },
  chipText: { fontSize: 12, fontWeight: "600" },
  swatch: { width: 54, height: 54, borderRadius: 14, borderWidth: 2, padding: 2 },
  people: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  person: { flexDirection: "row", alignItems: "center", gap: 7, paddingStart: 4, paddingEnd: 10, paddingVertical: 4, borderRadius: 20, borderWidth: 1, maxWidth: "100%" },
  personName: { fontSize: 12, fontWeight: "600", flexShrink: 1 },
  sheetHost: { flex: 1, justifyContent: "flex-end" },
  sheet: { maxHeight: "92%", paddingHorizontal: 20, paddingTop: 10, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  grabber: { width: 38, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 12 },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12, gap: 12 },
  sheetTitle: { flex: 1, fontFamily: "Georgia", fontSize: 21, textAlign: "left" },
  toast: { position: "absolute", start: 18, end: 18, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 16 },
  toastText: { flex: 1, fontSize: 12, fontWeight: "600", lineHeight: 17, textAlign: "left" },
  dayLabel: { fontSize: 12, fontWeight: "700", letterSpacing: 0.3, textAlign: "left" },
  miniNode: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, marginTop: 3 },
  coverText: { position: "absolute", start: 20, end: 20, bottom: 26 },
  coverEyebrow: { color: "rgba(255,255,255,0.9)", fontSize: 11, fontWeight: "700", letterSpacing: 0.4, textAlign: "left" },
  coverTitle: { color: "white", fontFamily: "Georgia", fontSize: 30, marginTop: 6, textAlign: "left" },
  coverMeta: { color: "rgba(255,255,255,0.92)", fontSize: 12, fontWeight: "600", flexShrink: 1 },
  body: { marginTop: -22, borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 16, paddingTop: 18, gap: 14, minHeight: 400 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, maxWidth: "100%" },
  pillText: { fontSize: 12, fontWeight: "700", flexShrink: 1 },
  fadeBar: { position: "absolute", top: 0, start: 0, end: 0, borderBottomWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center", paddingHorizontal: 60 },
  fadeTitle: { fontSize: 15, fontWeight: "700" },
  floatBack: { position: "absolute", start: 14, width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(0,0,0,0.32)", alignItems: "center", justifyContent: "center" },
  fabWrap: { position: "absolute", start: 0, end: 0, alignItems: "center" },
  fab: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 20, minHeight: 50, borderRadius: 25, shadowOpacity: 0.5, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 8 },
  fabText: { color: "white", fontSize: 14, fontWeight: "700" },
  lineTrack: { position: "absolute", top: 0, start: LINE_X, width: 3, borderRadius: 2, opacity: 0.9 },
  lineLit: { position: "absolute", top: 0, start: LINE_X - 0.5, width: 4, borderRadius: 2 },
  dayRow: { flexDirection: "row", alignItems: "center", minHeight: 40 },
  gutter: { width: GUTTER, alignItems: "center", paddingEnd: 2 },
  dayDiamond: { width: 11, height: 11, borderWidth: 2, transform: [{ rotate: "45deg" }], marginStart: -1 },
  stopRow: { flexDirection: "row", alignItems: "flex-start", paddingBottom: 14 },
  node: { width: 16, height: 16, borderRadius: 8, borderWidth: 2.5, marginTop: 16, alignItems: "center", justifyContent: "center", shadowOpacity: 0.8, shadowRadius: 6, shadowOffset: { width: 0, height: 0 }, elevation: 3 },
  nodeCore: { width: 6, height: 6, borderRadius: 3 },
  stopCard: { flex: 1, padding: 13, borderRadius: 18, borderWidth: 1 },
  stopTime: { fontSize: 11, fontWeight: "600" },
  stopPlace: { fontSize: 15, fontWeight: "700", marginTop: 4, textAlign: "left" },
  stopNote: { fontSize: 13, lineHeight: 19, marginTop: 5, textAlign: "left" },
  caption: { fontSize: 13, lineHeight: 19, fontStyle: "italic", flex: 1, textAlign: "left" },
  photo: { width: 132, height: 98, borderRadius: 12 },
  photoRemove: { position: "absolute", top: 4, end: 4, width: 20, height: 20, borderRadius: 10, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center" },
  addPhoto: { width: 76, height: 76, borderRadius: 12, borderWidth: 1, borderStyle: "dashed", alignItems: "center", justifyContent: "center" },
  locChip: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 9, marginTop: 9 },
  locText: { fontSize: 10, fontWeight: "600" },
  stopActions: { flexDirection: "row", flexWrap: "wrap", gap: 14, marginTop: 10 },
  stopAction: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 26 },
  stopActionText: { fontSize: 12, fontWeight: "700" },
  liveCard: { padding: 14, borderRadius: 20, borderWidth: 1, gap: 10 },
  liveRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  liveOn: { flexDirection: "row", alignItems: "center", gap: 8, padding: 11, borderRadius: 14 },
  mapCard: { borderRadius: 20, borderWidth: 1, overflow: "hidden" },
  mapLegend: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8 },
  mapLegendText: { fontSize: 10, flex: 1, textAlign: "left" },
  recapCard: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 20, borderWidth: 1 },
  story: { fontSize: 15, lineHeight: 24, fontFamily: "Georgia", textAlign: "left" },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 16, borderWidth: 1 },
  switch: { width: 42, height: 24, borderRadius: 12, padding: 3 },
  knob: { width: 18, height: 18, borderRadius: 9, backgroundColor: "white" },
});

/** Privacy-first confirmation sheet before opening GlowComposer from a Journey or Memory. */
function ShareAsGlowSheet({ target, cookie, onClose, onReady, onToast }: {
  target: GlowShareTarget | null;
  cookie: string;
  onClose: () => void;
  onReady: (prefill: GlowComposerPrefill) => void;
  onToast: (text: string, tone?: "error" | "info") => void;
}) {
  const colors = useColors();
  const [hidePlace, setHidePlace] = useState(true);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    if (target) {
      setHidePlace(true);
      setPreparing(false);
    }
  }, [target]);

  const openEditor = async () => {
    if (!target || preparing) return;
    setPreparing(true);
    try {
      let photo: GlowComposerPrefill["photo"] = null;
      if (target.photoId && cacheDirectory) {
        try {
          const url = API_URL + journeysApi.photoPath(target.journeyId, target.photoId);
          const dest = cacheDirectory + "glow-share-" + Date.now() + ".jpg";
          const res = await downloadAsync(url, dest, { headers: authHeaders(cookie) });
          if (res.status >= 200 && res.status < 300) {
            const prepared = await preparePhoto(res.uri, 0, 0);
            const size = localFileSize(prepared.uri);
            if (size > 0) {
              // Warm palette check is handled by GlowComposer when prefilled.
              void paletteFromImage(prepared.uri).catch(() => undefined);
              photo = { ...prepared, size };
            }
          }
        } catch {
          photo = null;
        }
      }
      const hasPhoto = Boolean(photo);
      const textLayers = buildJourneyGlowTextLayers({
        title: target.title,
        subtitle: target.subtitle,
        place: target.place,
        includePlace: !hidePlace,
        hasPhoto,
      });
      onReady({
        kind: hasPhoto ? "photo" : "text",
        photo,
        background: coverToGlowBackground(target.cover),
        textLayers,
      });
    } catch {
      onToast(t("glows.failed"));
    } finally {
      setPreparing(false);
    }
  };

  return <Sheet
    open={Boolean(target)}
    onClose={onClose}
    title={target?.sourceKind === "memory" ? t("glows.shareMemoryTitle") : t("glows.shareJourneyTitle")}
  >
    {target ? <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ width: 56, height: 56, borderRadius: 14, overflow: "hidden" }}>
          <CoverArt cover={target.photoId ? "photo:" + target.photoId : (target.cover ?? null)} journeyId={target.journeyId} cookie={cookie} radius={14} style={StyleSheet.absoluteFill} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>{target.title}</Text>
          {target.subtitle ? <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12.5 }}>{target.subtitle}</Text> : null}
          {!hidePlace && target.place ? <Text numberOfLines={1} style={{ color: colors.purple, fontSize: 12, fontWeight: "600" }}>📍 {target.place}</Text> : null}
        </View>
      </View>
      {target.place ? <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.paper, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: colors.ink, fontSize: 14, fontWeight: "700" }}>{t("glows.hidePlace")}</Text>
          <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 16 }}>{t("glows.hidePlaceHelp")}</Text>
        </View>
        <RNSwitch value={hidePlace} onValueChange={setHidePlace} trackColor={{ false: colors.line, true: colors.purple }} thumbColor="#FFFFFF" />
      </View> : null}
      <Primary label={t("glows.continueToGlow")} icon="sparkles" busy={preparing} onPress={() => void openEditor()} colors={colors} tone="sophia" />
    </View> : null}
  </Sheet>;
}
