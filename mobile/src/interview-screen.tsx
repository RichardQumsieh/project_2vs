import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, AppState, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeInUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, getApiCookie } from "./api";
import { AvatarStage } from "./avatar-stage";
import type { AvatarAction } from "./avatar-director";
import {
  CATEGORY_LABELS, PRIVACY_NOTE, groupFacts, personaHints, progressLabel, pushExchange,
  type Exchange, type InterviewProgress, type InterviewQuestion, type InterviewStateView, type PersonaHints, type ProfileFactView,
} from "./interview-model";
import { PressableScale } from "./motion";
import { loadVoiceMuted, SOPHIA_RATE, speechEngine, stopSophiaVoice } from "./sophia-voice";
import { useColors } from "./theme";
import { appLocale, t } from "./i18n";

const ACCENT = "#8B5CF6";
type Person = React.ComponentProps<typeof AvatarStage>["person"];
type Line = { from: "sophia" | "you"; text: string; id: number };

/** Sophia leads: she asks, you answer, skip, or say later. Full-screen, conversational, with progress. */
export function InterviewSheet({ visible, cookie, person, firstRun = false, onClose }: { visible: boolean; cookie: string; person?: Person; firstRun?: boolean; onClose: (state: InterviewStateView | null) => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [question, setQuestion] = useState<InterviewQuestion | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<InterviewProgress | null>(null);
  const [state, setState] = useState<InterviewStateView | null>(null);
  const [done, setDone] = useState(false);
  const [speech, setSpeech] = useState<{ text: string; at: number } | null>(null);
  const [action, setAction] = useState<AvatarAction>("idle");
  const recent = useRef<Exchange[]>([]);
  const seq = useRef(0);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const say = useCallback((text: string) => {
    setLines((prev) => [...prev, { from: "sophia", text, id: ++seq.current }]);
    setSpeech({ text, at: Date.now() });
    setAction("talking");
    void loadVoiceMuted().then((muted) => {
      if (muted) { setTimeout(() => setAction("idle"), 1800); return; }
      speechEngine().speak({ text, rate: SOPHIA_RATE, onDone: () => setAction("idle"), onStopped: () => setAction("idle"), onError: () => setAction("idle") });
    }).catch(() => undefined);
  }, []);

  const ask = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const result = await api.interviewNext(cookie, { recent: recent.current, locale: appLocale() });
      setState(result.state);
      setProgress(result.state.progress);
      setQuestion(result.question);
      if (result.question) say(result.question.text);
      else { setDone(true); say("That's everything I wanted to ask for now. I'll check in now and then. Thank you!"); }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("interviewScreen.sophiaCouldnTThink"));
    } finally {
      setBusy(false);
    }
  }, [cookie, say]);

  useEffect(() => {
    if (!visible) { stopSophiaVoice(); return; }
    recent.current = [];
    setLines([]);
    setDone(false);
    setAnswer("");
    if (firstRun) say("Hi! I'm Sophia. To negotiate and make deals for you, I need to know you a little. Mind if I ask a few questions? You can skip any of them.");
    void ask();
  }, [visible]);

  useEffect(() => { setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 60); }, [lines.length]);

  async function send() {
    const text = answer.trim();
    if (!text || !question || busy) return;
    setAnswer("");
    setLines((prev) => [...prev, { from: "you", text, id: ++seq.current }]);
    setBusy(true);
    setError("");
    try {
      const result = await api.interviewAnswer(cookie, { question: { key: question.key, category: question.category, text: question.text }, answer: text });
      recent.current = pushExchange(recent.current, question.text, text);
      setState(result.state);
      setProgress(result.state.progress);
      say(result.ack);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("interviewScreen.thatAnswerDidnT"));
      setBusy(false);
      return;
    }
    await ask();
  }

  async function skip() {
    if (!question || busy) return;
    setLines((prev) => [...prev, { from: "you", text: t("interviewScreen.skip"), id: ++seq.current }]);
    await api.interviewSkip(cookie, { key: question.key }).catch(() => undefined);
    recent.current = pushExchange(recent.current, question.text, "(skipped)");
    await ask();
  }

  async function later() {
    stopSophiaVoice();
    const result = await api.interviewSkip(cookie, { later: true }).catch(() => null);
    onClose(result?.state ?? state);
  }

  async function close() {
    stopSophiaVoice();
    const result = await api.interviewDismiss(cookie).catch(() => null);
    onClose(result?.state ?? state);
  }

  const dark = colors.scheme === "dark";
  const percent = progress?.percent ?? 0;
  return <Modal visible={visible} animationType="slide" onRequestClose={() => void close()} statusBarTranslucent>
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={[styles.fill, { backgroundColor: dark ? "#070914" : colors.bg, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}>
      <View style={styles.topRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.eyebrow, { color: ACCENT }]}>{t("interviewScreen.gettingToKnowYou")}</Text>
          <Text style={[styles.meta, { color: colors.muted }]}>{progressLabel(progress)}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t("interviewScreen.closeContinueLaterFrom")} onPress={() => void close()} hitSlop={12}><Ionicons name="close" size={24} color={colors.ink} /></Pressable>
      </View>
      <View style={[styles.bar, { backgroundColor: dark ? "#1E2340" : "#ECE8F7" }]} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: percent }}>
        <Animated.View style={[styles.barFill, { width: Math.max(4, percent) + "%" as `${number}%` }]} />
      </View>
      <View style={styles.stage}>
        <AvatarStage person={person} size={168} action={action} speechText={speech?.text ?? ""} speechStartedAt={speech?.at ?? null} active={visible} />
      </View>
      <ScrollView ref={scroll} style={styles.fill} contentContainerStyle={styles.lines} keyboardShouldPersistTaps="handled">
        {lines.map((line) => <Animated.View key={line.id} entering={(line.from === "sophia" ? FadeInUp : FadeInDown).duration(220)} style={[styles.bubble, line.from === "sophia" ? [styles.sophia, { backgroundColor: dark ? "#161B33" : "#F3EFFE" }] : styles.you]}>
          <Text style={[styles.bubbleText, { color: line.from === "you" ? "#FFFFFF" : colors.ink }]}>{line.text}</Text>
        </Animated.View>)}
        {question?.why ? <Text style={[styles.why, { color: colors.muted }]}>{t("interviewScreen.whyIAsk")}{" "}{question.why}</Text> : null}
        {busy ? <ActivityIndicator color={ACCENT} style={{ marginTop: 8, alignSelf: "flex-start" }} /> : null}
        {error ? <Pressable onPress={() => void ask()}><Text style={styles.error}>{error}{" "}{t("interviewScreen.tapToRetry")}</Text></Pressable> : null}
        {firstRun && lines.length <= 2 ? <Text style={[styles.privacy, { color: colors.muted }]}>{PRIVACY_NOTE}</Text> : null}
      </ScrollView>
      {done ? <PressableScale accessibilityRole="button" onPress={() => void close()} style={styles.primary}><Text style={styles.primaryText}>{t("dateTimePicker.done")}</Text></PressableScale> : <>
        <View style={[styles.inputRow, { borderColor: colors.line }]}>
          <TextInput value={answer} onChangeText={setAnswer} editable={Boolean(question)} placeholder={question ? t("interviewScreen.yourAnswer") : t("interviewScreen.sophiaIsThinking")} placeholderTextColor={colors.faint} multiline style={[styles.input, { color: colors.ink }]} accessibilityLabel={t("interviewScreen.yourAnswer")} onSubmitEditing={() => void send()} />
          <PressableScale accessibilityRole="button" accessibilityLabel={t("interviewScreen.sendAnswer")} disabled={!answer.trim() || busy} onPress={() => void send()} style={[styles.send, { opacity: answer.trim() && !busy ? 1 : 0.4 }]}><Ionicons name="arrow-up" size={20} color="#fff" /></PressableScale>
        </View>
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" onPress={() => void skip()} disabled={!question || busy}><Text style={[styles.link, { color: colors.muted }]}>{t("interviewScreen.skipThisOne")}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => void later()}><Text style={[styles.link, { color: colors.muted }]}>{t("appUpdateUi.later")}</Text></Pressable>
        </View>
      </>}
    </KeyboardAvoidingView>
  </Modal>;
}

/** First-run tutorial after sign-in, then a gentle "can I ask you something?" now and then (server decides cadence). */
export function InterviewHost({ cookie, person, paused = false }: { cookie: string; person?: Person; paused?: boolean }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState<null | "first" | "checkin">(null);
  const [offer, setOffer] = useState(false);
  const checking = useRef(false);

  const check = useCallback(async () => {
    if (checking.current) return;
    checking.current = true;
    try {
      const state = await api.interviewState(cookie);
      if (state.due && state.firstRun) setOpen((current) => current ?? "first");
      else if (state.due) setOffer(true);
    } catch { /* older server or offline: no tutorial */ } finally { checking.current = false; }
  }, [cookie]);

  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => void check(), 2500);
    const sub = AppState.addEventListener("change", (next) => { if (next === "active") void check(); });
    return () => { clearTimeout(timer); sub.remove(); };
  }, [check, paused]);

  return <>
    {offer && !open ? <Animated.View entering={FadeIn.duration(260)} style={[styles.offer, { bottom: insets.bottom + 86, backgroundColor: colors.scheme === "dark" ? "#141933" : "#FFFFFF", borderColor: colors.line }]}>
      <Ionicons name="chatbubble-ellipses" size={20} color={ACCENT} />
      <Text style={[styles.offerText, { color: colors.ink }]}>{t("interviewScreen.canIAskYou")}</Text>
      <Pressable accessibilityRole="button" onPress={() => { setOffer(false); setOpen("checkin"); }}><Text style={[styles.link, { color: ACCENT }]}>{t("interviewScreen.sure")}</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={() => { setOffer(false); void api.interviewSkip(cookie, { later: true }).catch(() => undefined); }}><Text style={[styles.link, { color: colors.muted }]}>{t("contactQrUi.notNow")}</Text></Pressable>
    </Animated.View> : null}
    <InterviewSheet visible={open !== null} cookie={cookie} person={person} firstRun={open === "first"} onClose={() => setOpen(null)} />
  </>;
}

/** "What Sophia knows about me": everything learned by asking. View, edit, choose who may use it, delete. */
export function SophiaKnowsSection({ cookie }: { cookie: string }) {
  const colors = useColors();
  const [facts, setFacts] = useState<ProfileFactView[]>([]);
  const [progress, setProgress] = useState<InterviewProgress | null>(null);
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [error, setError] = useState("");
  const [interview, setInterview] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api.sophiaProfile(cookie);
      setFacts(result.facts);
      setProgress(result.progress);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("interviewScreen.couldnTLoadWhat"));
    }
  }, [cookie]);
  useEffect(() => { void load(); }, [load]);

  async function run(work: () => Promise<unknown>) {
    try { await work(); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : t("interviewScreen.thatDidnTSave")); }
  }

  return <View style={{ gap: 10 }}>
    <Text style={{ color: colors.ink, fontFamily: "Georgia", fontSize: 26 }}>{t("app.whatSophiaKnowsAbout")}</Text>
    <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>{PRIVACY_NOTE}</Text>
    <View style={[styles.card, { borderColor: colors.line }]}>
      <Text style={{ color: colors.ink, fontWeight: "700" }}>{progressLabel(progress)}</Text>
      <View style={[styles.bar, { backgroundColor: colors.scheme === "dark" ? "#1E2340" : "#ECE8F7", marginHorizontal: 0 }]}><View style={[styles.barFill, { width: Math.max(4, progress?.percent ?? 0) + "%" as `${number}%` }]} /></View>
      <PressableScale accessibilityRole="button" onPress={() => setInterview(true)} style={styles.primary}><Text style={styles.primaryText}>{facts.length ? t("interviewScreen.letSophiaAskA") : t("interviewScreen.letSophiaGetTo")}</Text></PressableScale>
    </View>
    {groupFacts(facts).map((group) => {
      const allForDiscovery = group.facts.length > 0 && group.facts.every((item) => Boolean(item.shareForDiscovery));
      return <View key={group.category} style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={[styles.eyebrow, { color: ACCENT }]}>{group.label.toUpperCase()}</Text>
        <Pressable accessibilityRole="switch" accessibilityState={{ checked: allForDiscovery }} onPress={() => void run(() => api.updateSophiaCategoryDiscovery(cookie, group.category, !allForDiscovery))}>
          <Text style={{ color: allForDiscovery ? "#0EA5A4" : colors.muted, fontSize: 11, fontWeight: "700" }}>{allForDiscovery ? "Category used for suggestions" : "Use category for suggestions"}</Text>
        </Pressable>
      </View>
      {group.facts.map((fact) => <View key={fact.id} style={[styles.fact, { borderColor: colors.line }]}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{fact.label}</Text>
          {editing?.id === fact.id
            ? <TextInput value={editing.value} onChangeText={(value) => setEditing({ id: fact.id, value })} autoFocus style={[styles.editInput, { color: colors.ink, borderColor: colors.line }]} onSubmitEditing={() => { const value = editing.value.trim(); setEditing(null); if (value) void run(() => api.updateSophiaProfileFact(cookie, fact.id, { value })); }} accessibilityLabel={"Edit " + fact.label} />
            : <Text style={{ color: colors.ink, fontSize: 15 }}>{fact.value}</Text>}
          <Pressable accessibilityRole="switch" accessibilityState={{ checked: fact.share === "deals" }} onPress={() => void run(() => api.updateSophiaProfileFact(cookie, fact.id, { share: fact.share === "deals" ? "private" : "deals" }))}>
            <Text style={{ color: fact.share === "deals" ? "#0EA5A4" : colors.muted, fontSize: 12, fontWeight: "600" }}>{fact.share === "deals" ? t("interviewScreen.useInDealsAnd") : t("interviewScreen.privateToYourSophia")}</Text>
          </Pressable>
          <Pressable accessibilityRole="switch" accessibilityState={{ checked: Boolean(fact.shareForDiscovery) }} onPress={() => void run(() => api.updateSophiaProfileFact(cookie, fact.id, { shareForDiscovery: !fact.shareForDiscovery }))}>
            <Text style={{ color: fact.shareForDiscovery ? "#0EA5A4" : colors.muted, fontSize: 12, fontWeight: "600" }}>{fact.shareForDiscovery ? "Use for suggestions: On" : "Use for suggestions: Off (private)"}</Text>
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={"Edit " + fact.label} hitSlop={8} onPress={() => setEditing(editing?.id === fact.id ? null : { id: fact.id, value: fact.value })}><Ionicons name="create-outline" size={18} color={colors.muted} /></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={"Delete " + fact.label} hitSlop={8} onPress={() => void run(() => api.deleteSophiaProfile(cookie, fact.id))}><Ionicons name="trash-outline" size={18} color="#E5484D" /></Pressable>
      </View>)}
    </View>; })}
    {facts.length ? <Pressable accessibilityRole="button" onPress={() => Alert.alert(t("interviewScreen.forgetEverything"), t("interviewScreen.sophiaForgetsWhatShe"), [{ text: t("app.cancel"), style: "cancel" }, { text: t("interviewScreen.forget"), style: "destructive", onPress: () => void run(() => api.deleteSophiaProfile(cookie)) }])}>
      <Text style={{ color: "#E5484D", fontWeight: "700" }}>{t("interviewScreen.forgetEverythingSophiaLearned")}</Text>
    </Pressable> : null}
    {error ? <Text style={styles.error}>{error}</Text> : null}
    <InterviewSheet visible={interview} cookie={cookie} onClose={() => { setInterview(false); void load(); }} />
  </View>;
}

/** On the negotiating agent screen: settings Sophia could adopt from your answers. You tap to apply. */
export function InterviewPersonaHints({ onApply }: { onApply: (hints: PersonaHints) => void }) {
  const colors = useColors();
  const [hints, setHints] = useState<PersonaHints | null>(null);
  useEffect(() => {
    void getApiCookie().then((cookie) => cookie ? api.sophiaProfile(cookie) : null).then((result) => { if (result) setHints(personaHints(result.facts)); }).catch(() => undefined);
  }, []);
  if (!hints || (!hints.tone && !hints.hours && !hints.spendLimit)) return null;
  const parts = [hints.tone ? "tone " + hints.tone : "", hints.hours ? "hours " + hints.hours.start + "–" + hints.hours.end : "", hints.spendLimit ? "limit " + hints.spendLimit.amount + " " + hints.spendLimit.currency : ""].filter(Boolean);
  return <View style={[styles.card, { borderColor: colors.line }]}>
    <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("interviewScreen.fromWhatYouTold")}</Text>
    <Text style={{ color: colors.muted, fontSize: 13 }}>{parts.join(" · ")}</Text>
    <Pressable accessibilityRole="button" onPress={() => onApply(hints)}><Text style={[styles.link, { color: ACCENT }]}>{t("interviewScreen.applyToMyAgent")}</Text></Pressable>
  </View>;
}

export { CATEGORY_LABELS };

const styles = StyleSheet.create({
  fill: { flex: 1 },
  topRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 18, gap: 12 },
  eyebrow: { fontSize: 11, fontWeight: "800", letterSpacing: 1.2 },
  meta: { fontSize: 13, marginTop: 2 },
  bar: { height: 6, borderRadius: 3, marginHorizontal: 18, marginTop: 10, overflow: "hidden" },
  barFill: { height: 6, borderRadius: 3, backgroundColor: ACCENT },
  stage: { alignItems: "center", marginTop: 4 },
  lines: { paddingHorizontal: 18, paddingVertical: 8, gap: 8 },
  bubble: { maxWidth: "86%", borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  sophia: { alignSelf: "flex-start", borderBottomStartRadius: 6 },
  you: { alignSelf: "flex-end", backgroundColor: ACCENT, borderBottomEndRadius: 6 },
  bubbleText: { fontSize: 15, lineHeight: 21 },
  why: { fontSize: 12, fontStyle: "italic" },
  privacy: { fontSize: 11, lineHeight: 16, marginTop: 10 },
  error: { color: "#E5484D", fontSize: 13 },
  inputRow: { flexDirection: "row", alignItems: "flex-end", marginHorizontal: 14, borderWidth: 1, borderRadius: 22, paddingLeft: 14, paddingRight: 5, paddingVertical: 5, gap: 8 },
  input: { flex: 1, fontSize: 15, maxHeight: 110, paddingVertical: 6 },
  send: { width: 36, height: 36, borderRadius: 18, backgroundColor: ACCENT, alignItems: "center", justifyContent: "center" },
  actions: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 22, paddingTop: 10 },
  link: { fontSize: 14, fontWeight: "700" },
  primary: { backgroundColor: ACCENT, borderRadius: 16, paddingVertical: 13, alignItems: "center", marginHorizontal: 0, marginTop: 6 },
  primaryText: { color: "#fff", fontWeight: "800", fontSize: 15 },
  offer: { position: "absolute", left: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12, elevation: 6, shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  offerText: { flex: 1, fontSize: 14, fontWeight: "600" },
  card: { borderWidth: 1, borderRadius: 18, padding: 14, gap: 8 },
  fact: { flexDirection: "row", alignItems: "flex-start", gap: 12, borderWidth: 1, borderRadius: 14, padding: 12 },
  editInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, fontSize: 15 },
});
