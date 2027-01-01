/**
 * Exclusive Companion Relief UI:
 * - WelcomeBackHost: once-a-day warm greeting with a remembered detail + 1 gentle nearby nudge.
 * - CompanyModeModal: low-pressure "Sit with me" ambient co-presence with soft breathing orb & crisis safety.
 * - LittleWinsModal: streak-free, guilt-free small-wins log with kind Sophia reflections & crisis safety.
 *
 * Motion: smooth timing curves only (zero springs/bounce/wiggle). Theme: existing colors only.
 */
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  Easing,
  FadeIn,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { API_URL } from "./api";
import {
  companionApi,
  type CompanyActivity,
  type CrisisHelpline,
  type LittleWinEntry,
  type WelcomeBackResponse,
} from "./companion-api";
import {
  hasSeenWelcomeBackToday,
  loadLittleWins,
  markWelcomeBackSeenToday,
  saveLittleWins,
} from "./companion-store";
import { FadeInImage } from "./horizon-loading";
import { buildDirectionsTargets, resolveMediaUrl } from "./horizon-model";
import { appLocale, t } from "./i18n";
import { useReduceMotion } from "./motion";
import { useColors } from "./theme";
import { CrisisSupportCard, type CrisisCardData } from "./crisis-card";

function HelplineCards({ helplines, severity }: { helplines: CrisisHelpline[]; severity?: "concern" | "imminent" }) {
  const lang: "en" | "ar" = appLocale() === "ar" ? "ar" : "en";
  const imminent = severity === "imminent";
  const card: CrisisCardData = {
    detected: true,
    severity: imminent ? "imminent" : "concern",
    lang,
    title: lang === "ar" ? (imminent ? "سلامتك أهم شي هلق" : "أنا معك، ولست وحدك") : (imminent ? "Your safety matters most right now" : "I'm here with you, and you're not alone"),
    intro:
      lang === "ar"
        ? "هذه خطوط دعم مجانية وسرية. إذا كنت في خطر الآن، اتصل على 911 أو اطلب من شخص قريب أن يبقى معك."
        : "These free, confidential lines can help. If you are in danger right now, call 911 or ask someone nearby to stay with you.",
    helplines,
  };
  return <CrisisSupportCard card={card} lang={lang} />;
}


/** Calm ambient breathing indicator (smooth cubic timing only — no springs). */
function AmbientPresenceOrb({ active }: { active: boolean }) {
  const colors = useColors();
  const reduce = useReduceMotion();
  const pulse = useSharedValue(0);

  useEffect(() => {
    if (!active || reduce) {
      cancelAnimation(pulse);
      pulse.value = 0;
      return;
    }
    pulse.value = 0;
    pulse.value = withRepeat(
      withTiming(1, { duration: 4200, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
    return () => cancelAnimation(pulse);
  }, [active, reduce, pulse]);

  const haloStyle = useAnimatedStyle(() => ({
    opacity: 0.14 + pulse.value * 0.22,
    transform: [{ scale: 1 + pulse.value * 0.16 }],
  }));

  return (
    <View style={st.orbWrap}>
      <Animated.View style={[st.orbHalo, { backgroundColor: colors.purple }, haloStyle]} />
      <View style={[st.orbCore, { backgroundColor: colors.lilac, borderColor: colors.purple }]}>
        <Ionicons name="sparkles" size={24} color={colors.purple} />
      </View>
    </View>
  );
}

const ACTIVITIES: Array<{ id: CompanyActivity; labelEn: string; labelAr: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { id: "unwinding", labelEn: "Unwinding", labelAr: "استرخاء", icon: "moon-outline" },
  { id: "walking", labelEn: "Walking", labelAr: "مشي", icon: "walk-outline" },
  { id: "eating", labelEn: "Eating", labelAr: "طعام", icon: "cafe-outline" },
  { id: "working", labelEn: "Working", labelAr: "عمل", icon: "laptop-outline" },
];

const QUICK_PROMPTS_EN = [
  "Just sit quietly with me for a bit",
  "I feel a little lonely right now",
  "Help me take one small step",
];
const QUICK_PROMPTS_AR = [
  "اجلسي معي بهدوء قليلاً",
  "أشعر ببعض الوحدة الآن",
  "ساعديني آخذ خطوة صغيرة",
];

export function CompanyModeModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const lang: "en" | "ar" = appLocale() === "ar" ? "ar" : "en";
  const [activity, setActivity] = useState<CompanyActivity>("unwinding");
  const [seconds, setSeconds] = useState(0);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<Array<{ id: string; from: "sophia" | "me"; text: string; helplines?: CrisisHelpline[]; severity?: "concern" | "imminent" }>>([]);
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);

  useEffect(() => {
    if (!visible) {
      setSeconds(0);
      return;
    }
    if (messages.length === 0) {
      setMessages([
        {
          id: "welcome",
          from: "sophia",
          text:
            lang === "ar"
              ? "أنا هنا معك الآن. لا حاجة لملء الصمت — أخبرني بما تفعله، أو فقط دعني أرافقك بهدوء."
              : "I'm right here with you. No pressure to fill the silence — tell me what you're up to, or just let me keep you quiet company.",
        },
      ]);
    }
    const iv = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(iv);
  }, [visible, lang, messages.length]);

  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  const timerLabel = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

  async function sendText(text: string) {
    const clean = text.trim();
    if (!clean || sending) return;
    setInput("");
    setMessages((prev) => [...prev, { id: "m-" + Date.now(), from: "me", text: clean }]);
    setSending(true);
    try {
      const res = await companionApi.companyReply({ activity, message: clean, lang });
      setMessages((prev) => [
        ...prev,
        { id: "s-" + Date.now(), from: "sophia", text: res.reply, helplines: res.helplines, severity: res.severity },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: "s-" + Date.now(),
          from: "sophia",
          text:
            lang === "ar"
              ? "أنا ما زلت هنا معك. خذ نفساً هادئاً."
              : "I'm still right here with you. Take a slow breath — no rush.",
        },
      ]);
    } finally {
      setSending(false);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    }
  }

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={st.backdrop}
      >
        <View style={[st.sheet, { backgroundColor: colors.bg, borderColor: colors.line }]}>
          <View style={st.headerRow}>
            <View>
              <Text style={[st.title, { color: colors.ink }]}>
                {lang === "ar" ? "وضع الرفقة · اجلسي معي" : "Company Mode · Sit with me"}
              </Text>
              <Text style={[st.sub, { color: colors.muted }]}>
                {lang === "ar" ? `معاً منذ ${timerLabel}` : `Quietly together · ${timerLabel}`}
              </Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.close")} onPress={onClose} style={[st.closeBtn, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Ionicons name="close" size={18} color={colors.ink} />
            </Pressable>
          </View>

          <AmbientPresenceOrb active={visible} />

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.chipRow}>
            {ACTIVITIES.map((a) => {
              const active = activity === a.id;
              return (
                <Pressable
                  key={a.id}
                  onPress={() => setActivity(a.id)}
                  style={[
                    st.chip,
                    {
                      backgroundColor: active ? colors.purple : colors.paper,
                      borderColor: active ? colors.purple : colors.line,
                    },
                  ]}
                >
                  <Ionicons name={a.icon} size={14} color={active ? "#FFFFFF" : colors.ink} />
                  <Text style={[st.chipTxt, { color: active ? "#FFFFFF" : colors.ink }]}>
                    {lang === "ar" ? a.labelAr : a.labelEn}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <ScrollView ref={scrollRef} style={st.chatList} contentContainerStyle={{ gap: 10, paddingBottom: 8 }}>
            {messages.map((m) => (
              <View key={m.id} style={{ gap: 8 }}>
                <View
                  style={[
                    st.bubble,
                    m.from === "me"
                      ? { alignSelf: "flex-end", backgroundColor: colors.purple }
                      : { alignSelf: "flex-start", backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1 },
                  ]}
                >
                  <Text style={[st.bubbleTxt, { color: m.from === "me" ? "#FFFFFF" : colors.ink }]}>{m.text}</Text>
                </View>
                {m.helplines && m.helplines.length > 0 ? <HelplineCards helplines={m.helplines} severity={m.severity} /> : null}
              </View>
            ))}
            {sending ? <ActivityIndicator size="small" color={colors.purple} style={{ alignSelf: "flex-start", marginLeft: 8 }} /> : null}
          </ScrollView>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[st.chipRow, { paddingBottom: 8 }]}>
            {(lang === "ar" ? QUICK_PROMPTS_AR : QUICK_PROMPTS_EN).map((p) => (
              <Pressable
                key={p}
                onPress={() => { void sendText(p); }}
                style={[st.promptChip, { backgroundColor: colors.lilac, borderColor: colors.line }]}
              >
                <Text style={[st.promptTxt, { color: colors.ink }]}>{p}</Text>
              </Pressable>
            ))}
          </ScrollView>

          <View style={[st.inputRow, { backgroundColor: colors.paper, borderColor: colors.line }]}>
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder={lang === "ar" ? "اكتب ما في خاطرك…" : "Say anything, or nothing at all…"}
              placeholderTextColor={colors.muted}
              style={[st.input, { color: colors.ink }]}
              onSubmitEditing={() => { void sendText(input); }}
              returnKeyType="send"
            />
            <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.send")}
              onPress={() => { void sendText(input); }}
              disabled={sending || !input.trim()}
              style={[st.sendBtn, { backgroundColor: colors.purple, opacity: sending || !input.trim() ? 0.45 : 1 }]}
            >
              <Ionicons name="arrow-up" size={16} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const MOODS: Array<{ id: LittleWinEntry["mood"]; labelEn: string; labelAr: string }> = [
  { id: "calm", labelEn: "Calm", labelAr: "هادئ" },
  { id: "quiet", labelEn: "Quiet", labelAr: "ساكن" },
  { id: "hopeful", labelEn: "Hopeful", labelAr: "متفائل" },
  { id: "tired", labelEn: "Tired", labelAr: "متعب" },
  { id: "heavy", labelEn: "Heavy", labelAr: "ثقيل" },
];

export function LittleWinsModal({
  visible,
  userId,
  onClose,
}: {
  visible: boolean;
  userId: string;
  onClose: () => void;
}) {
  const colors = useColors();
  const lang: "en" | "ar" = appLocale() === "ar" ? "ar" : "en";
  const [wins, setWins] = useState<LittleWinEntry[]>([]);
  const [text, setText] = useState("");
  const [mood, setMood] = useState<LittleWinEntry["mood"]>("quiet");
  const [reflecting, setReflecting] = useState(false);
  const [reflection, setReflection] = useState<string | null>(null);
  const [helplines, setHelplines] = useState<CrisisHelpline[] | undefined>(undefined);
  const [severity, setSeverity] = useState<"concern" | "imminent" | undefined>(undefined);

  useEffect(() => {
    if (!visible) return;
    void loadLittleWins(userId).then(setWins);
  }, [visible, userId]);

  async function addWin() {
    const clean = text.trim();
    if (!clean) return;
    const entry: LittleWinEntry = {
      id: "w-" + Date.now(),
      text: clean,
      mood,
      date: new Date().toISOString().slice(0, 10),
    };
    const next = [entry, ...wins];
    setWins(next);
    setText("");
    await saveLittleWins(userId, next);
  }

  async function askSophiaToReflect() {
    if (reflecting) return;
    setReflecting(true);
    try {
      const res = await companionApi.reflectLittleWins({
        wins: wins.slice(0, 10).map((w) => ({ text: w.text, mood: w.mood, date: w.date })),
        lang,
      });
      setReflection(res.reflection);
      setHelplines(res.helplines);
      setSeverity(res.severity);
    } catch {
      setReflection(
        lang === "ar"
          ? "حتى الخطوات الصغيرة جداً التي تجاوزتها اليوم تستحق التقدير."
          : "Even the smallest ordinary steps you got through recently truly count.",
      );
    } finally {
      setReflecting(false);
    }
  }

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={st.backdrop}>
        <View style={[st.sheet, { backgroundColor: colors.bg, borderColor: colors.line }]}>
          <View style={st.headerRow}>
            <View>
              <Text style={[st.title, { color: colors.ink }]}>
                {lang === "ar" ? "إنجازات صغيرة · بلا ضغط" : "Little Wins · No streaks"}
              </Text>
              <Text style={[st.sub, { color: colors.muted }]}>
                {lang === "ar" ? "خطواتك الصغيرة تُحسب، حتى في الأيام الصعبة" : "Small steps count — zero guilt, zero streaks"}
              </Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.close")} onPress={onClose} style={[st.closeBtn, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Ionicons name="close" size={18} color={colors.ink} />
            </Pressable>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.chipRow}>
            {MOODS.map((m) => {
              const active = mood === m.id;
              return (
                <Pressable
                  key={m.id}
                  onPress={() => setMood(m.id)}
                  style={[
                    st.chip,
                    {
                      backgroundColor: active ? colors.purple : colors.paper,
                      borderColor: active ? colors.purple : colors.line,
                    },
                  ]}
                >
                  <Text style={[st.chipTxt, { color: active ? "#FFFFFF" : colors.ink }]}>
                    {lang === "ar" ? m.labelAr : m.labelEn}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={[st.inputRow, { backgroundColor: colors.paper, borderColor: colors.line, marginBottom: 10 }]}>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={lang === "ar" ? "شيء صغير أنجزته اليوم…" : "One small thing you got through today…"}
              placeholderTextColor={colors.muted}
              style={[st.input, { color: colors.ink }]}
              onSubmitEditing={() => { void addWin(); }}
            />
            <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.addWin")}
              onPress={() => { void addWin(); }}
              disabled={!text.trim()}
              style={[st.sendBtn, { backgroundColor: colors.purple, opacity: text.trim() ? 1 : 0.45 }]}
            >
              <Ionicons name="add" size={18} color="#FFFFFF" />
            </Pressable>
          </View>

          <Pressable
            onPress={() => { void askSophiaToReflect(); }}
            disabled={reflecting}
            style={[st.reflectBtn, { backgroundColor: colors.lilac, borderColor: colors.line }]}
          >
            <Ionicons name="sparkles-outline" size={16} color={colors.purple} />
            <Text style={[st.reflectBtnTxt, { color: colors.purple }]}>
              {reflecting
                ? lang === "ar" ? "صوفيا تتأمل…" : "Sophia is reflecting…"
                : lang === "ar" ? "اطلب تأملاً لطيفاً من صوفيا" : "Ask Sophia for a kind reflection"}
            </Text>
          </Pressable>

          {reflection ? (
            <View style={[st.reflectionCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Text style={[st.bubbleTxt, { color: colors.ink }]}>{reflection}</Text>
            </View>
          ) : null}
          {helplines && helplines.length > 0 ? <HelplineCards helplines={helplines} severity={severity} /> : null}

          <ScrollView style={{ maxHeight: 240, marginTop: 10 }} contentContainerStyle={{ gap: 8 }}>
            {wins.length === 0 ? (
              <Text style={[st.sub, { color: colors.muted, textAlign: "center", paddingVertical: 18 }]}>
                {lang === "ar"
                  ? "ابدأ بأي خطوة بسيطة: كوب ماء، مشي قصير، أو مجرد أخذ استراحة."
                  : "Start with anything small: drank water, stepped outside, or simply rested."}
              </Text>
            ) : (
              wins.map((w) => (
                <View key={w.id} style={[st.winRow, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[st.winText, { color: colors.ink }]}>{w.text}</Text>
                    <Text style={[st.winMeta, { color: colors.muted }]}>
                      {w.date} · {w.mood}
                    </Text>
                  </View>
                  <Ionicons name="checkmark-circle-outline" size={18} color={colors.purple} />
                </View>
              ))
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * First-open personalized Welcome Back moment (once per day).
 * Smooth fade-in (no springs), summarizes something kind Sophia remembered
 * plus one gentle, real, affordable nearby action.
 */
export function WelcomeBackHost({ userId, suppressed }: { userId: string; suppressed?: boolean }) {
  const colors = useColors();
  const reduce = useReduceMotion();
  const lang: "en" | "ar" = appLocale() === "ar" ? "ar" : "en";
  const [data, setData] = useState<WelcomeBackResponse | null>(null);
  const [visible, setVisible] = useState(false);
  const [companyOpen, setCompanyOpen] = useState(false);

  useEffect(() => {
    if (!userId || suppressed) return;
    let alive = true;
    void (async () => {
      const seen = await hasSeenWelcomeBackToday(userId);
      if (seen || !alive) return;
      try {
        const res = await companionApi.welcomeBack({ lang });
        if (!alive) return;
        setData(res);
        setVisible(true);
        await markWelcomeBackSeenToday(userId);
      } catch {
        // Silent — never block app launch
      }
    })();
    return () => { alive = false; };
  }, [userId, suppressed, lang]);

  function openNudgeDirections() {
    const nudge = data?.nudge;
    if (!nudge) return;
    if (typeof nudge.lat === "number" && typeof nudge.lng === "number") {
      const platform = Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "web";
      const targets = buildDirectionsTargets(nudge.lat, nudge.lng, nudge.title, platform, {
        address: nudge.neighborhood,
        googlePlaceId: nudge.googlePlaceId,
      });
      void Linking.openURL(targets.primary).catch(() => Linking.openURL(targets.fallback).catch(() => undefined));
      return;
    }
    if (nudge.mapsUrl) void Linking.openURL(nudge.mapsUrl).catch(() => undefined);
  }

  const nudgePhoto = resolveMediaUrl(data?.nudge?.photoUrl, API_URL);

  return (
    <>
      <Modal visible={visible && Boolean(data)} animationType="fade" transparent onRequestClose={() => setVisible(false)}>
        <View style={st.backdrop}>
          <Animated.View
            entering={FadeIn.duration(reduce ? 140 : 340).easing(Easing.out(Easing.cubic))}
            style={[st.welcomeCard, { backgroundColor: colors.bg, borderColor: colors.line }]}
          >
            <View style={st.headerRow}>
              <View style={[st.badge, { backgroundColor: colors.lilac }]}>
                <Ionicons name="sparkles" size={14} color={colors.purple} />
                <Text style={[st.badgeTxt, { color: colors.purple }]}>Sophia</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.close")} onPress={() => setVisible(false)} style={[st.closeBtn, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                <Ionicons name="close" size={16} color={colors.ink} />
              </Pressable>
            </View>

            <Text style={[st.welcomeTitle, { color: colors.ink }]}>{data?.greeting}</Text>
            <Text style={[st.welcomeNote, { color: colors.muted }]}>{data?.note}</Text>

            {data?.nudge ? (
              <View style={[st.nudgeCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                {nudgePhoto ? <FadeInImage uri={nudgePhoto} style={st.nudgeImg} /> : null}
                <View style={{ padding: 12, gap: 4 }}>
                  <Text style={[st.nudgeEyebrow, { color: colors.purple }]}>
                    {lang === "ar" ? "خطوة لطيفة لليوم" : "ONE EASY STEP TODAY"}
                  </Text>
                  <Text style={[st.nudgeTitle, { color: colors.ink }]}>{data.nudge.title}</Text>
                  <Text style={[st.sub, { color: colors.muted }]}>
                    {data.nudge.neighborhood} · {data.nudge.costLabel}
                  </Text>
                  <Text style={[st.winMeta, { color: colors.ink, marginTop: 4 }]}>{data.nudge.firstStep}</Text>
                  <Pressable onPress={openNudgeDirections} style={[st.primaryBtn, { backgroundColor: colors.purple, marginTop: 8 }]}>
                    <Ionicons name="navigate-outline" size={15} color="#FFFFFF" />
                    <Text style={st.primaryBtnTxt}>{lang === "ar" ? "افتح الاتجاهات" : "Open Directions"}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
              <Pressable
                onPress={() => {
                  setVisible(false);
                  setCompanyOpen(true);
                }}
                style={[st.secondaryBtn, { flex: 1, backgroundColor: colors.lilac, borderColor: colors.line }]}
              >
                <Ionicons name="heart-outline" size={15} color={colors.purple} />
                <Text style={[st.secondaryBtnTxt, { color: colors.purple }]}>
                  {lang === "ar" ? "اجلسي معي" : "Sit with me"}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setVisible(false)}
                style={[st.secondaryBtn, { flex: 1, backgroundColor: colors.paper, borderColor: colors.line }]}
              >
                <Text style={[st.secondaryBtnTxt, { color: colors.ink }]}>
                  {lang === "ar" ? "شكراً، لاحقاً" : "Continue"}
                </Text>
              </Pressable>
            </View>
          </Animated.View>
        </View>
      </Modal>
      <CompanyModeModal visible={companyOpen} onClose={() => setCompanyOpen(false)} />
    </>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.48)", justifyContent: "center", padding: 16 },
  sheet: { borderRadius: 24, borderWidth: 1, padding: 16, maxHeight: "88%" },
  welcomeCard: { borderRadius: 24, borderWidth: 1, padding: 18 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  title: { fontSize: 17, fontWeight: "700" },
  sub: { fontSize: 12, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  orbWrap: { alignItems: "center", justifyContent: "center", height: 82, marginVertical: 4 },
  orbHalo: { position: "absolute", width: 72, height: 72, borderRadius: 36 },
  orbCore: { width: 52, height: 52, borderRadius: 26, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  chipRow: { flexDirection: "row", gap: 8, paddingVertical: 6 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1 },
  chipTxt: { fontSize: 12, fontWeight: "600" },
  chatList: { maxHeight: 240, marginVertical: 8 },
  bubble: { maxWidth: "86%", borderRadius: 16, paddingHorizontal: 12, paddingVertical: 9 },
  bubbleTxt: { fontSize: 14, lineHeight: 20 },
  promptChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, borderWidth: 1 },
  promptTxt: { fontSize: 12 },
  inputRow: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderRadius: 18, paddingLeft: 12, paddingRight: 6, paddingVertical: 5, gap: 8 },
  input: { flex: 1, fontSize: 14, paddingVertical: 6 },
  sendBtn: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  reflectBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 14, borderWidth: 1, paddingVertical: 10 },
  reflectBtnTxt: { fontSize: 13, fontWeight: "600" },
  reflectionCard: { borderRadius: 14, borderWidth: 1, padding: 12, marginTop: 10 },
  winRow: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, borderWidth: 1, padding: 11 },
  winText: { fontSize: 14, fontWeight: "500" },
  winMeta: { fontSize: 12, marginTop: 2 },
  badge: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  badgeTxt: { fontSize: 12, fontWeight: "700" },
  welcomeTitle: { fontSize: 21, fontWeight: "700", marginTop: 2 },
  welcomeNote: { fontSize: 14, lineHeight: 20, marginTop: 6 },
  nudgeCard: { borderRadius: 16, borderWidth: 1, overflow: "hidden", marginTop: 14 },
  nudgeImg: { width: "100%", height: 128 },
  nudgeEyebrow: { fontSize: 11, fontWeight: "700", letterSpacing: 0.5 },
  nudgeTitle: { fontSize: 16, fontWeight: "700" },
  primaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 12, paddingVertical: 9 },
  primaryBtnTxt: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  secondaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 14, borderWidth: 1, paddingVertical: 10 },
  secondaryBtnTxt: { fontSize: 13, fontWeight: "600" },
  helplineBox: { borderRadius: 14, borderWidth: 1, padding: 10, gap: 8, marginTop: 6 },
  helplineTitle: { fontSize: 13, fontWeight: "700" },
  helplineRow: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 12, borderWidth: 1, padding: 10 },
  helplineName: { fontSize: 13, fontWeight: "600" },
  helplineNote: { fontSize: 11, marginTop: 2 },
});
