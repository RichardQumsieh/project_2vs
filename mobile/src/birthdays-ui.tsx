/**
 * Birthdays: friends' upcoming birthdays in Moments (with a gentle celebration and one-tap wishes sent
 * through the normal end-to-end encrypted chat), and your own birthday and who sees it in your profile.
 * Whereabouts appear only for journeys a friend already shares with you; no new location access.
 */
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { encryptOutgoing, isUnlocked, storeSentMessage } from "../../frontend/lib/session";
import { api, request, type Conversation } from "./api";
import { birthdayCells, clampDay, formatBirthday, monthName, parseYear, stepMonth, weekdayInitials, whenLabel } from "./birthday-model";
import { birthdaysApi, type BirthdayVisibility, type MyBirthday, type UpcomingBirthday } from "./birthdays-api";
import { appLocale, dirIcon, isRTL, t } from "./i18n";
import { localToday, personName, type JourneyPerson } from "./journey-model";
import { openJourneys } from "./journeys-ui";
import { PressableScale, useReduceMotion } from "./motion";
import { PersonBadge } from "./person-badge";
import { useColors, type Palette } from "./theme";

const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const EASE_IN = Easing.bezier(0.4, 0, 1, 1);

/** Sends a wish into the direct chat with the person, end-to-end encrypted like any message. */
async function sendWish(cookie: string, person: JourneyPerson, text: string) {
  if (!isUnlocked()) throw new Error("locked");
  const conversation = await api.createDirect(cookie, person.username);
  const payload = await encryptOutgoing(conversation.id, text.trim());
  const result = await api.sendMessage(conversation.id, payload);
  await storeSentMessage({ id: result.logicalMessageId, conversationId: conversation.id, plaintext: text.trim(), createdAt: result.createdAt });
}

// ---------- Moments card ----------

export function BirthdaysCard({ cookie, refreshKey }: { cookie: string; refreshKey?: number }) {
  const colors = useColors();
  const reduce = useReduceMotion();
  const [data, setData] = useState<{ birthdays: UpcomingBirthday[]; people: Record<string, JourneyPerson> } | null>(null);
  const [wish, setWish] = useState<JourneyPerson | null>(null);
  const [sentTo, setSentTo] = useState<string[]>([]);
  const fade = useSharedValue(0);
  useEffect(() => {
    let live = true;
    birthdaysApi.upcoming(localToday(new Date()).date, 30).then((reply) => { if (live) setData(reply); }).catch(() => undefined);
    return () => { live = false; };
  }, [refreshKey]);
  useEffect(() => { if (data?.birthdays.length) fade.value = withTiming(1, { duration: reduce ? 0 : 420, easing: EASE_OUT }); }, [data, fade, reduce]);
  const style = useAnimatedStyle(() => ({ opacity: fade.value, transform: [{ translateY: interpolate(fade.value, [0, 1], [10, 0]) }] }));
  if (!data?.birthdays.length) return null;
  const rows = data.birthdays.slice(0, 5);
  const celebrating = rows.some((row) => row.inDays === 0);
  return <Animated.View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.paper }, style]}>
    {celebrating ? <Confetti /> : null}
    <View style={styles.cardHead}>
      <Text style={{ fontSize: 18 }}>🎂</Text>
      <Text accessibilityRole="header" style={[styles.cardTitle, { color: colors.ink }]}>{t("bday.title")}</Text>
    </View>
    {rows.map((row) => {
      const person = data.people[row.userId];
      if (!person) return null;
      const when = whenLabel(row.inDays);
      const whereabouts = row.whereabouts;
      return <View key={row.userId} style={[styles.row, row.inDays === 0 && { backgroundColor: colors.lilac }]}>
        <PersonBadge person={person} size={40} title={personName(person, "")} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={[styles.name, { color: colors.ink }]}>{personName(person, "")}</Text>
          <Text numberOfLines={1} style={[styles.meta, { color: row.inDays === 0 ? colors.purple : colors.muted }]}>
            {t(when.key, when.count !== undefined ? { count: when.count } : undefined)} · {formatBirthday(row.month, row.day, appLocale())}{row.turning ? " · " + t("bday.turning", { age: row.turning }) : ""}
          </Text>
          {whereabouts ? <Pressable accessibilityRole="button" onPress={() => openJourneys(whereabouts.journeyId)} style={styles.where}>
            <Ionicons name={whereabouts.live ? "radio" : "trail-sign-outline"} size={12} color={whereabouts.live ? colors.green : colors.purple} />
            <Text numberOfLines={1} style={[styles.whereText, { color: whereabouts.live ? colors.green : colors.purple }]}>
              {t("bday.onJourney", { title: whereabouts.title })}{whereabouts.lastPlace ? " · " + t("bday.atPlace", { place: whereabouts.lastPlace }) : ""}{whereabouts.live ? " · " + t("bday.liveNow") : ""}
            </Text>
          </Pressable> : null}
        </View>
        <PressableScale accessibilityRole="button" accessibilityLabel={t("bday.sendWishes")} pressedScale={0.94} haptic onPress={() => setWish(person)}
          style={[styles.wishBtn, { backgroundColor: sentTo.includes(person.id) ? colors.greenWash : colors.purple }]}>
          <Ionicons name={sentTo.includes(person.id) ? "checkmark" : "gift-outline"} size={15} color={sentTo.includes(person.id) ? colors.green : "#fff"} />
          {!sentTo.includes(person.id) ? <Text style={styles.wishText} numberOfLines={1}>{t("bday.sendWishes")}</Text> : null}
        </PressableScale>
      </View>;
    })}
    <WishesSheet person={wish} cookie={cookie} onClose={() => setWish(null)} onSent={(id) => { setSentTo((list) => [...list, id]); setWish(null); }} />
  </Animated.View>;
}

function Confetti() {
  const dots = useMemo(() => Array.from({ length: 18 }, (_, i) => ({ x: (i * 53) % 100, y: (i * 37) % 100, r: 1.2 + (i % 3) * 0.7, c: ["#FF2D95", "#FBBF24", "#22D3EE", "#A855F7", "#22C55E"][i % 5]! })), []);
  return <Svg pointerEvents="none" style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 100 100">
    <Defs><LinearGradient id="bdayglow" x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor="#FF2D95" stopOpacity={0.12} /><Stop offset="1" stopColor="#22D3EE" stopOpacity={0.08} /></LinearGradient></Defs>
    <Rect x={0} y={0} width={100} height={100} fill="url(#bdayglow)" />
    {dots.map((dot, i) => <Circle key={i} cx={dot.x} cy={dot.y} r={dot.r} fill={dot.c} opacity={0.5} />)}
  </Svg>;
}

/** A bottom sheet in its own Modal (Moments is not inside another Modal). */
function ModalSheet({ open, onClose, title, children, inline = false }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; inline?: boolean }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const reduce = useReduceMotion();
  const [mounted, setMounted] = useState(open);
  const shown = useSharedValue(0);
  useEffect(() => {
    if (open) { setMounted(true); shown.value = withTiming(1, { duration: reduce ? 120 : 320, easing: EASE_OUT }); }
    else if (mounted) shown.value = withTiming(0, { duration: reduce ? 90 : 220, easing: EASE_IN }, (done) => { if (done) scheduleOnRN(setMounted, false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const scrim = useAnimatedStyle(() => ({ opacity: shown.value }));
  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: interpolate(shown.value, [0, 1], [reduce ? 20 : 520, 0]) }] }));
  if (!mounted) return null;
  // Inside another full-screen Modal (the profile), a second Modal window is laid out against a
  // different frame than the one Android hit-tests, so taps landed on the wrong day or month.
  // There the sheet is drawn in the host instead.
  const Host = inline ? InlineHost : ModalHost;
  return <Host onClose={onClose}>
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrim]}><Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel={t("app.close")} /></Animated.View>
    <View style={styles.sheetHost} pointerEvents="box-none">
      <Animated.View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: insets.bottom + 16 }, panel]}>
        <View style={[styles.grabber, { backgroundColor: colors.line }]} />
        <View style={styles.sheetHead}>
          <Text accessibilityRole="header" style={[styles.sheetTitle, { color: colors.ink }]} numberOfLines={1}>{title}</Text>
          <PressableScale accessibilityRole="button" accessibilityLabel={t("app.close")} pressedScale={0.9} onPress={onClose} style={[styles.round, { backgroundColor: colors.paper, borderColor: colors.line }]}><Ionicons name="close" size={18} color={colors.ink} /></PressableScale>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 6 }}>{children}</ScrollView>
      </Animated.View>
    </View>
  </Host>;
}

function ModalHost({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>{children}</Modal>;
}

function InlineHost({ children }: { onClose: () => void; children: React.ReactNode }) {
  return <View style={[StyleSheet.absoluteFill, { zIndex: 120, elevation: 120 }]}>{children}</View>;
}

function WishesSheet({ person, cookie, onClose, onSent }: { person: JourneyPerson | null; cookie: string; onClose: () => void; onSent: (id: string) => void }) {
  const colors = useColors();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shown, setShown] = useState<JourneyPerson | null>(person);
  useEffect(() => { if (person) { setShown(person); setText(""); setError(""); } }, [person]);
  const name = shown ? (shown.displayName || shown.username).split(" ")[0]! : "";
  const presets = [t("bday.wish1", { name }), t("bday.wish2"), t("bday.wish3", { name })];
  const send = async (message: string) => {
    if (!shown || !message.trim() || busy) return;
    setBusy(true); setError("");
    try {
      await sendWish(cookie, shown, message);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onSent(shown.id);
    } catch { setError(t("bday.sendFailed")); } finally { setBusy(false); }
  };
  return <ModalSheet open={Boolean(person)} onClose={onClose} title={t("bday.wishesTitle", { name })}>
    {presets.map((preset) => <PressableScale key={preset} accessibilityRole="button" pressedScale={0.98} disabled={busy} onPress={() => void send(preset)} style={[styles.preset, { borderColor: colors.line, backgroundColor: colors.paper }]}>
      <Text style={{ flex: 1, color: colors.ink, fontSize: 14, lineHeight: 20, textAlign: "left" }}>{preset}</Text>
      <Ionicons name={isRTL() ? "arrow-back" : "send"} size={16} color={colors.purple} />
    </PressableScale>)}
    <TextInput value={text} onChangeText={setText} placeholder={t("bday.placeholder")} placeholderTextColor={colors.faint} multiline maxLength={500}
      style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper, textAlign: isRTL() ? "right" : "left" }]} />
    {error ? <Text style={{ color: colors.red, fontSize: 12.5, textAlign: "left" }}>{error}</Text> : null}
    <PressableScale accessibilityRole="button" pressedScale={0.97} haptic disabled={!text.trim() || busy} onPress={() => void send(text)} style={[styles.primary, { backgroundColor: colors.purple, opacity: text.trim() ? 1 : 0.5 }]}>
      {busy ? <ActivityIndicator color="#fff" /> : <><Ionicons name="gift-outline" size={17} color="#fff" /><Text style={styles.primaryText}>{t("bday.send")}</Text></>}
    </PressableScale>
  </ModalSheet>;
}

// ---------- Your birthday (profile) ----------

/** Your birthday from the server (undefined while loading, null when not set). */
export function useMyBirthday(enabled = true) {
  const [mine, setMine] = useState<MyBirthday | null | undefined>(undefined);
  useEffect(() => { if (enabled) birthdaysApi.me().then((reply) => setMine(reply.birthday)).catch(() => setMine(null)); }, [enabled]);
  return [mine, setMine] as const;
}

/** The profile row. The settings sheet is rendered by the profile host (see BirthdaySettings inline). */
export function BirthdayRow({ mine, onPress }: { mine: MyBirthday | null | undefined; onPress: () => void }) {
  const colors = useColors();
  const locale = appLocale();
  const visibilityLabel = (v: BirthdayVisibility) => (v === "contacts" ? t("bday.contacts") : v === "chosen" ? t("bday.chosen") : t("bday.nobody"));
  return <>
    <PressableScale accessibilityRole="button" pressedScale={0.98} onPress={onPress} style={[styles.profileRow, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <Text style={{ fontSize: 17 }}>🎂</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: colors.ink, fontWeight: "700", fontSize: 14, textAlign: "left" }}>{mine ? t("bday.yours") : t("bday.add")}</Text>
        <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12, marginTop: 2, textAlign: "left" }}>{mine ? formatBirthday(mine.month, mine.day, locale) + " · " + visibilityLabel(mine.visibility) : mine === null ? t("bday.notSet") : ""}</Text>
      </View>
      <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.faint} />
    </PressableScale>
  </>;
}

export function BirthdaySettings({ open, initial, inline = false, onClose, onSaved }: { open: boolean; initial: MyBirthday | null; inline?: boolean; onClose: () => void; onSaved: (value: MyBirthday | null) => void }) {
  const colors = useColors();
  const [month, setMonth] = useState(1);
  const [day, setDay] = useState(1);
  const [yearText, setYearText] = useState("");
  const [showYear, setShowYear] = useState(false);
  const [visibility, setVisibility] = useState<BirthdayVisibility>("contacts");
  const [viewers, setViewers] = useState<string[]>([]);
  const [contacts, setContacts] = useState<JourneyPerson[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setMonth(initial?.month ?? 1); setDay(initial?.day ?? 1); setYearText(initial?.year ? String(initial.year) : ""); setShowYear(Boolean(initial?.showYear));
    setVisibility(initial?.visibility ?? "contacts"); setViewers(initial?.viewerIds ?? []); setError("");
  }, [open, initial]);
  const loadContacts = useCallback(() => {
    if (contacts) return;
    request<{ conversations: Conversation[] }>("/conversations").then((reply) => {
      const seen = new Map<string, JourneyPerson>();
      for (const row of reply.conversations as Conversation[]) if (row.type === "DIRECT" && row.peer) seen.set(row.peer.id, { id: row.peer.id, username: row.peer.username, displayName: row.peer.displayName, avatarUrl: row.peer.avatarUrl });
      setContacts([...seen.values()]);
    }).catch(() => setContacts([]));
  }, [contacts]);
  useEffect(() => { if (open && visibility === "chosen") loadContacts(); }, [open, visibility, loadContacts]);
  const locale = appLocale();
  const year = parseYear(yearText, new Date());
  const cells = birthdayCells(month, typeof year === "number" ? year : null);
  const weekdays = useMemo(() => weekdayInitials(locale), [locale]);
  const save = async () => {
    if (busy || year === "invalid") return;
    setBusy(true); setError("");
    try {
      const reply = await birthdaysApi.save({ month, day: clampDay(day, month, year), year, showYear: Boolean(year) && showYear, visibility, ...(visibility === "chosen" ? { viewerIds: viewers } : {}) });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onSaved(reply.birthday);
    } catch (e) { setError(e instanceof Error && locale === "en" ? e.message : t("bday.saveFailed")); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try { await birthdaysApi.remove(); onSaved(null); } catch { setError(t("bday.saveFailed")); } finally { setBusy(false); }
  };
  return <ModalSheet open={open} onClose={onClose} title={t("bday.yours")} inline={inline}>
    <Text style={[styles.label, { color: colors.muted }]}>{t("bday.year")}</Text>
    <TextInput value={yearText} onChangeText={setYearText} keyboardType="number-pad" maxLength={4} placeholder="1995" placeholderTextColor={colors.faint}
      style={[styles.input, { minHeight: 46, color: colors.ink, borderColor: year === "invalid" ? colors.red : colors.line, backgroundColor: colors.paper, textAlign: isRTL() ? "right" : "left" }]} />
    <View style={[styles.calendar, { borderColor: colors.line, backgroundColor: colors.paper }]}>
      <View style={styles.monthRow}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("bday.prevMonth")} hitSlop={8} onPress={() => { const m = stepMonth(month, -1); setMonth(m); setDay((d) => clampDay(d, m, typeof year === "number" ? year : null)); }} style={styles.monthNav}>
          <Ionicons name={dirIcon("chevron-back")} size={20} color={colors.ink} />
        </Pressable>
        <Text accessibilityRole="header" style={[styles.monthTitle, { color: colors.ink }]}>{monthName(month, locale)}{typeof year === "number" ? " " + year : ""}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("bday.nextMonth")} hitSlop={8} onPress={() => { const m = stepMonth(month, 1); setMonth(m); setDay((d) => clampDay(d, m, typeof year === "number" ? year : null)); }} style={styles.monthNav}>
          <Ionicons name={dirIcon("chevron-forward")} size={20} color={colors.ink} />
        </Pressable>
      </View>
      <View style={[styles.dayGrid, styles.ltrGrid]}>
        {weekdays.map((w, i) => <Text key={"w" + i} style={[styles.weekday, { color: colors.faint }]}>{w}</Text>)}
        {cells.map((d, i) => d === null ? <View key={"p" + i} style={styles.dayCell} /> : <Pressable key={d} accessibilityRole="button" accessibilityLabel={formatBirthday(month, d, locale)} accessibilityState={{ selected: day === d }} onPress={() => setDay(d)} style={styles.dayCell}>
          <View style={[styles.dayDot, { backgroundColor: day === d ? colors.purple : "transparent" }]}>
            <Text style={{ color: day === d ? "#fff" : colors.ink, fontWeight: day === d ? "800" : "500" }}>{d}</Text>
          </View>
        </Pressable>)}
      </View>
      <Text style={[styles.picked, { color: colors.muted }]}>{formatBirthday(month, Math.min(day, 31), locale)}{typeof year === "number" ? " " + year : ""}</Text>
    </View>
    {typeof year === "number" ? <Chip label={(showYear ? "✓ " : "") + t("bday.showAge")} active={showYear} onPress={() => setShowYear((v) => !v)} colors={colors} /> : null}
    <Text style={[styles.label, { color: colors.muted }]}>{t("bday.whoSees")}</Text>
    <View style={styles.chips}>
      {(["contacts", "chosen", "nobody"] as const).map((v) => <Chip key={v} label={v === "contacts" ? t("bday.contacts") : v === "chosen" ? t("bday.chosen") : t("bday.nobody")} active={visibility === v} onPress={() => setVisibility(v)} colors={colors} />)}
    </View>
    {visibility === "chosen" ? contacts === null ? <ActivityIndicator color={colors.purple} /> : <View style={styles.chips}>
      {contacts.map((person) => <PressableScale key={person.id} accessibilityRole="checkbox" accessibilityState={{ checked: viewers.includes(person.id) }} pressedScale={0.95} onPress={() => setViewers((list) => list.includes(person.id) ? list.filter((id) => id !== person.id) : [...list, person.id])}
        style={[styles.person, { borderColor: viewers.includes(person.id) ? colors.purple : colors.line, backgroundColor: viewers.includes(person.id) ? colors.lilac : colors.paper }]}>
        <PersonBadge person={person} size={24} title={personName(person, "")} />
        <Text numberOfLines={1} style={{ color: colors.ink, fontSize: 12.5, fontWeight: "600", maxWidth: 110 }}>{personName(person, "")}</Text>
      </PressableScale>)}
    </View> : null}
    <View style={styles.privacy}><Ionicons name="lock-closed-outline" size={13} color={colors.faint} /><Text style={{ flex: 1, color: colors.faint, fontSize: 11.5, lineHeight: 16, textAlign: "left" }}>{t("bday.privacy")}</Text></View>
    {error ? <Text style={{ color: colors.red, fontSize: 12.5, textAlign: "left" }}>{error}</Text> : null}
    <PressableScale accessibilityRole="button" pressedScale={0.97} haptic disabled={busy || year === "invalid" || (visibility === "chosen" && !viewers.length)} onPress={() => void save()}
      style={[styles.primary, { backgroundColor: colors.purple, opacity: busy || year === "invalid" || (visibility === "chosen" && !viewers.length) ? 0.5 : 1 }]}>
      {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{t("bday.save")}</Text>}
    </PressableScale>
    {initial ? <Pressable accessibilityRole="button" onPress={() => void remove()} style={{ alignSelf: "center", padding: 8 }}><Text style={{ color: colors.red, fontWeight: "700" }}>{t("bday.remove")}</Text></Pressable> : null}
  </ModalSheet>;
}

function Chip({ label, active, onPress, colors }: { label: string; active: boolean; onPress: () => void; colors: Palette }) {
  return <PressableScale accessibilityRole="button" accessibilityState={{ selected: active }} pressedScale={0.95} onPress={onPress}
    style={[styles.chip, { borderColor: active ? colors.purple : colors.line, backgroundColor: active ? colors.lilac : colors.paper }]}>
    <Text style={{ color: active ? colors.purple : colors.muted, fontWeight: "700", fontSize: 12.5 }}>{label}</Text>
  </PressableScale>;
}

const styles = StyleSheet.create({
  card: { borderRadius: 22, borderWidth: 1, padding: 12, gap: 6, overflow: "hidden" },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4, paddingBottom: 2 },
  cardTitle: { fontSize: 15, fontWeight: "800", textAlign: "left" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, padding: 8, borderRadius: 16 },
  name: { fontSize: 14, fontWeight: "700", textAlign: "left" },
  meta: { fontSize: 12, textAlign: "left" },
  where: { flexDirection: "row", alignItems: "center", gap: 5 },
  whereText: { fontSize: 11.5, fontWeight: "600", flexShrink: 1, textAlign: "left" },
  wishBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, height: 34, borderRadius: 17, maxWidth: 130 },
  wishText: { color: "#fff", fontWeight: "700", fontSize: 12 },
  sheetHost: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 18, paddingTop: 8, maxHeight: "88%" },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 8 },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10, gap: 10 },
  sheetTitle: { fontSize: 17, fontWeight: "800", flex: 1, textAlign: "left" },
  round: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  preset: { flexDirection: "row", alignItems: "center", gap: 10, padding: 14, borderRadius: 16, borderWidth: 1 },
  input: { borderWidth: 1, borderRadius: 16, padding: 12, minHeight: 84, fontSize: 14, textAlignVertical: "top" },
  primary: { height: 50, borderRadius: 17, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
  primaryText: { color: "#fff", fontWeight: "800", fontSize: 15 },
  profileRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 18, borderWidth: 1, alignSelf: "stretch", marginTop: 12 },
  label: { fontSize: 12, fontWeight: "800", textAlign: "left" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 16, borderWidth: 1, alignSelf: "flex-start" },
  dayGrid: { flexDirection: "row", flexWrap: "wrap" },
  ltrGrid: { direction: "ltr" },
  dayCell: { width: "14.2857%", height: 42, alignItems: "center", justifyContent: "center" },
  dayDot: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  weekday: { width: "14.2857%", textAlign: "center", fontSize: 11, fontWeight: "700", paddingVertical: 4 },
  calendar: { borderWidth: 1, borderRadius: 18, padding: 8 },
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 },
  monthNav: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  monthTitle: { fontSize: 15, fontWeight: "800" },
  picked: { textAlign: "center", fontSize: 12, marginTop: 4 },
  person: { flexDirection: "row", alignItems: "center", gap: 6, paddingStart: 4, paddingEnd: 10, paddingVertical: 4, borderRadius: 16, borderWidth: 1 },
  privacy: { flexDirection: "row", gap: 6, alignItems: "flex-start" },
});
