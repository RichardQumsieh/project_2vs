/**
 * You → Help & support.
 * Searchable FAQ (EN/AR) → "Did this help?" → contact form → My tickets → thread with support replies.
 * Not live chat: we reply within 72 hours. Failures show an honest error; nothing is faked.
 */
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { api, requestBytes } from "./api";
import { installedApp } from "./app-update-service";
import { withAlpha } from "./color";
import { useDismissKeyboardOnChange } from "./keyboard-dismiss";
import { canSendReply, canSendTicket, faqCategories, parentView, searchFaq, statusKey, MESSAGE_MAX, type FaqResult, type HelpView } from "./help-support-model";
import { appLocale, dirIcon, isRTL, t } from "./i18n";
import { useScreenColors, type ScreenColors } from "./screen-colors";
import { SUPPORT_CATEGORIES, SUPPORT_EMAIL, type FaqCategoryId } from "./support-faq";
import type { SupportTicketDetail, SupportTicketSummary } from "./support-api";
import { helpBackHandler, registerHelpBack, subscribeSupportTicket } from "./support-nav";

const EASE = Easing.out(Easing.cubic);

type Shot = { uri: string; base64: string };

function deviceLabel(): string {
  if (Platform.OS === "android") {
    const c = Platform.constants as { Brand?: string; Manufacturer?: string; Model?: string; Release?: string };
    const name = [c.Brand ?? c.Manufacturer, c.Model].filter(Boolean).join(" ");
    return [name || "Android", c.Release ? "Android " + c.Release : null].filter(Boolean).join(" · ");
  }
  return Platform.OS + " " + String(Platform.Version);
}

/** Fades content in with timing when the view changes. */
function Fade({ id, children }: { id: string; children: React.ReactNode }) {
  const opacity = useSharedValue(0);
  const shift = useSharedValue(8);
  useEffect(() => {
    opacity.value = 0;
    shift.value = 8;
    opacity.value = withTiming(1, { duration: 220, easing: EASE });
    shift.value = withTiming(0, { duration: 220, easing: EASE });
  }, [id, opacity, shift]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ translateY: shift.value }] }));
  return <Animated.View style={[{ flex: 1 }, style]}>{children}</Animated.View>;
}

function ErrorNote({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const sc = useScreenColors();
  return <View accessibilityRole="alert" style={[st.note, { backgroundColor: withAlpha(sc.danger, 0.1), borderColor: withAlpha(sc.danger, 0.3) }]}>
    <Ionicons name="alert-circle-outline" size={18} color={sc.danger} />
    <Text style={[st.noteText, { color: sc.danger }]}>{text}</Text>
    {onRetry ? <Pressable accessibilityRole="button" onPress={onRetry} hitSlop={8}><Text style={[st.link, { color: sc.accent }]}>{t("support.retry")}</Text></Pressable> : null}
  </View>;
}

function StatusPill({ status }: { status: string }) {
  const sc = useScreenColors();
  const color = status === "resolved" ? sc.secondary : status === "awaiting_user" ? sc.accent : sc.ink;
  return <View style={[st.pill, { backgroundColor: withAlpha(color, 0.1) }]}><Text style={[st.pillText, { color }]}>{t(statusKey(status))}</Text></View>;
}

function Screenshot({ messageId, cookie }: { messageId: string; cookie: string }) {
  const sc = useScreenColors();
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    requestBytes("/support/messages/" + encodeURIComponent(messageId) + "/screenshot", cookie)
      .then(({ bytes, mime }) => {
        if (!alive) return;
        let binary = "";
        for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
        setUri("data:" + mime + ";base64," + globalThis.btoa(binary));
      })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [messageId, cookie]);
  if (failed) return <Text style={[st.meta, { color: sc.danger }]}>{t("support.screenshotLoadFailed")}</Text>;
  if (!uri) return <View style={[st.shotLoading, { backgroundColor: sc.skeleton }]}><ActivityIndicator color={sc.accent} /></View>;
  return <Image source={{ uri }} style={[st.shot, { borderColor: sc.cardBorder }]} contentFit="cover" accessibilityLabel={t("support.screenshotLabel")} />;
}

async function pickScreenshot(): Promise<Shot | null | "failed"> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1, exif: false });
  if (result.canceled || !result.assets[0]) return null;
  try {
    const asset = result.assets[0];
    const resize = asset.width && asset.width > 1280 ? [{ resize: { width: 1280 } }] : [];
    const out = await ImageManipulator.manipulateAsync(asset.uri, resize, { compress: 0.75, format: ImageManipulator.SaveFormat.JPEG, base64: true });
    if (!out.base64) return "failed";
    return { uri: out.uri, base64: out.base64 };
  } catch {
    return "failed";
  }
}

function ScreenshotField({ shot, onChange, onError }: { shot: Shot | null; onChange: (shot: Shot | null) => void; onError: (text: string) => void }) {
  const sc = useScreenColors();
  return <View style={{ gap: 8 }}>
    <Text style={[st.label, { color: sc.secondary }]}>{t("support.screenshot")}</Text>
    {shot ? <View style={st.shotRow}>
      <Image source={{ uri: shot.uri }} style={[st.shotThumb, { borderColor: sc.cardBorder }]} contentFit="cover" accessibilityLabel={t("support.screenshotLabel")} />
      <Pressable accessibilityRole="button" onPress={() => { void pickScreenshot().then((next) => { if (next === "failed") onError(t("support.screenshotFailed")); else if (next) onChange(next); }); }} hitSlop={6}><Text style={[st.link, { color: sc.accent }]}>{t("support.changeScreenshot")}</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t("support.removeScreenshot")} onPress={() => onChange(null)} hitSlop={6}><Ionicons name="close-circle" size={22} color={sc.secondary} /></Pressable>
    </View> : <Pressable accessibilityRole="button" onPress={() => { void pickScreenshot().then((next) => { if (next === "failed") onError(t("support.screenshotFailed")); else if (next) onChange(next); }); }} style={({ pressed }) => [st.attach, { borderColor: sc.controlBorder, backgroundColor: pressed ? sc.pressed : sc.control }]}>
      <Ionicons name="image-outline" size={18} color={sc.accent} />
      <Text style={[st.attachText, { color: sc.ink }]}>{t("support.addScreenshot")}</Text>
    </Pressable>}
  </View>;
}

function PrimaryButton({ title, onPress, disabled, busy }: { title: string; onPress: () => void; disabled?: boolean; busy?: boolean }) {
  const sc = useScreenColors();
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: Boolean(disabled || busy), busy: Boolean(busy) }} disabled={disabled || busy} onPress={onPress} style={({ pressed }) => [st.primary, { backgroundColor: sc.accent, opacity: disabled ? 0.45 : pressed ? 0.85 : 1 }]}>
    {busy ? <ActivityIndicator color="#fff" /> : null}
    <Text style={st.primaryText}>{busy ? t("support.sending") : title}</Text>
  </Pressable>;
}

function FaqItem({ entry, category, onContact }: { entry: FaqResult; category?: string; onContact: (category?: string) => void }) {
  const sc = useScreenColors();
  const [open, setOpen] = useState(false);
  const [vote, setVote] = useState<"yes" | "no" | null>(null);
  return <View style={[st.card, { backgroundColor: sc.card, borderColor: sc.cardBorder }]}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((value) => !value)} style={({ pressed }) => [st.faqHead, pressed && { backgroundColor: sc.pressed }]}>
      <View style={{ flex: 1, gap: 3 }}>
        {category ? <Text style={[st.kicker, { color: sc.tertiary }]}>{category}</Text> : null}
        <Text style={[st.faqQ, { color: sc.ink }]}>{entry.question}</Text>
      </View>
      <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={sc.chevron} />
    </Pressable>
    {open ? <View style={[st.faqBody, { borderTopColor: sc.separator }]}>
      <Text selectable style={[st.answer, { color: sc.secondary }, isRTL() && st.rtlText]}>{entry.answer}</Text>
      <View style={[st.helpful, { borderTopColor: sc.separator }]}>
        {vote === null ? <>
          <Text style={[st.meta, { color: sc.secondary }]}>{t("support.didThisHelp")}</Text>
          <Pressable accessibilityRole="button" onPress={() => { setVote("yes"); void Haptics.selectionAsync().catch(() => undefined); }} style={[st.vote, { borderColor: sc.controlBorder }]}><Ionicons name="thumbs-up-outline" size={15} color={sc.ink} /><Text style={[st.voteText, { color: sc.ink }]}>{t("support.yes")}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => setVote("no")} style={[st.vote, { borderColor: sc.controlBorder }]}><Ionicons name="thumbs-down-outline" size={15} color={sc.ink} /><Text style={[st.voteText, { color: sc.ink }]}>{t("support.no")}</Text></Pressable>
        </> : vote === "yes" ? <Text style={[st.meta, { color: sc.secondary }]}>{t("support.gladItHelped")}</Text>
          : <View style={{ flex: 1, gap: 8 }}>
            <Text style={[st.meta, { color: sc.secondary }]}>{t("support.sorryNotHelped")}</Text>
            <Pressable accessibilityRole="button" onPress={() => onContact(entry.category)} style={[st.vote, { borderColor: sc.accent, alignSelf: "flex-start" }]}><Ionicons name="chatbox-ellipses-outline" size={15} color={sc.accent} /><Text style={[st.voteText, { color: sc.accent }]}>{t("support.contactUs")}</Text></Pressable>
          </View>}
      </View>
    </View> : null}
  </View>;
}

export function HelpSupportScreen({ cookie, userId }: { cookie: string; userId: string }) {
  const sc = useScreenColors();
  const language = appLocale();
  const [view, setView] = useState<HelpView>({ name: "home" });
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<FaqCategoryId | null>(null);

  useEffect(() => subscribeSupportTicket((ticketId) => setView({ name: "thread", ticketId, from: "notification" })), []);

  const viewRef = useRef<HelpView>(view);
  viewRef.current = view;
  useEffect(() => registerHelpBack(helpBackHandler(
    () => viewRef.current,
    parentView,
    (next) => { viewRef.current = next; setView(next); },
  )), []);
  useDismissKeyboardOnChange([view.name, view.name === "thread" ? view.ticketId : ""]);

  const goContact = (cat?: string) => setView({ name: "contact", category: cat ?? category ?? undefined });

  const header = view.name !== "home" ? <Pressable accessibilityRole="button" accessibilityLabel={t("support.back")} onPress={() => setView(parentView(view) ?? { name: "home" })} style={({ pressed }) => [st.backRow, pressed && { opacity: 0.6 }]} hitSlop={8}>
    <Ionicons name={dirIcon("chevron-back")} size={20} color={sc.accent} />
    <Text style={[st.backText, { color: sc.accent }]}>{view.name === "thread" && view.from === "tickets" ? t("support.myTickets") : t("support.title")}</Text>
  </Pressable> : null;

  return <View style={{ flex: 1 }}>
    <Fade id={view.name + (view.name === "thread" ? view.ticketId : "")}>
      {view.name === "home" ? <Home sc={sc} language={language} query={query} setQuery={setQuery} category={category} setCategory={setCategory} onContact={goContact} onTickets={() => setView({ name: "tickets" })} /> : null}
      {view.name === "contact" ? <>{header}<Contact sc={sc} cookie={cookie} userId={userId} initialCategory={view.category} onSent={(ticket) => setView({ name: "sent", ticketId: ticket.id, reference: ticket.reference })} /></> : null}
      {view.name === "sent" ? <>{header}<Sent sc={sc} reference={view.reference} onView={() => setView({ name: "thread", ticketId: view.ticketId, from: "sent" })} onDone={() => setView({ name: "home" })} /></> : null}
      {view.name === "tickets" ? <>{header}<Tickets sc={sc} cookie={cookie} language={language} onOpen={(id) => setView({ name: "thread", ticketId: id, from: "tickets" })} onContact={() => goContact()} /></> : null}
      {view.name === "thread" ? <>{header}<Thread sc={sc} cookie={cookie} ticketId={view.ticketId} language={language} /></> : null}
    </Fade>
  </View>;
}

function Home({ sc, language, query, setQuery, category, setCategory, onContact, onTickets }: { sc: ScreenColors; language: "en" | "ar"; query: string; setQuery: (q: string) => void; category: FaqCategoryId | null; setCategory: (c: FaqCategoryId | null) => void; onContact: (c?: string) => void; onTickets: () => void }) {
  const categories = useMemo(() => faqCategories(language), [language]);
  const results = useMemo(() => searchFaq(language, query, category), [language, query, category]);
  const titles = useMemo(() => new Map(categories.map((item) => [item.id, item.title])), [categories]);
  const rtl = isRTL();
  return <ScrollView contentContainerStyle={st.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
    <Text style={[st.h1, { color: sc.ink }, rtl && st.rtlText]}>{t("support.heading")}</Text>
    <Text style={[st.lead, { color: sc.secondary }, rtl && st.rtlText]}>{t("support.subheading")}</Text>
    <View style={[st.search, { backgroundColor: sc.control, borderColor: sc.controlBorder }]}>
      <Ionicons name="search" size={18} color={sc.secondary} />
      <TextInput value={query} onChangeText={setQuery} placeholder={t("support.searchPlaceholder")} placeholderTextColor={sc.tertiary} style={[st.searchInput, { color: sc.ink }, rtl && st.rtlText]} returnKeyType="search" accessibilityLabel={t("support.searchPlaceholder")} />
      {query ? <Pressable accessibilityRole="button" accessibilityLabel={t("support.clearSearch")} onPress={() => setQuery("")} hitSlop={8}><Ionicons name="close-circle" size={18} color={sc.secondary} /></Pressable> : null}
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.chips} keyboardShouldPersistTaps="handled">
      <Chip label={t("support.allCategories")} active={category === null} onPress={() => setCategory(null)} sc={sc} />
      {categories.map((item) => <Chip key={item.id} label={item.title} icon={item.icon} active={category === item.id} onPress={() => setCategory(category === item.id ? null : item.id)} sc={sc} />)}
    </ScrollView>
    <View style={{ gap: 10 }}>
      {results.map((entry) => <FaqItem key={entry.id} entry={entry} category={query || !category ? titles.get(entry.category) : undefined} onContact={onContact} />)}
      {results.length === 0 ? <View style={[st.card, st.empty, { backgroundColor: sc.card, borderColor: sc.cardBorder }]}>
        <Ionicons name="search-outline" size={26} color={sc.secondary} />
        <Text style={[st.faqQ, { color: sc.ink }]}>{t("support.noResultsTitle")}</Text>
        <Text style={[st.meta, { color: sc.secondary, textAlign: "center" }]}>{t("support.noResultsBody")}</Text>
      </View> : null}
    </View>

    <Text style={[st.section, { color: sc.secondary }, rtl && st.rtlText]}>{t("support.stillNeedHelp")}</Text>
    <View style={[st.card, { backgroundColor: sc.card, borderColor: sc.cardBorder, overflow: "hidden" }]}>
      <Pressable accessibilityRole="button" onPress={() => onContact()} style={({ pressed }) => [st.row, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]}>
        <View style={[st.rowIcon, { backgroundColor: sc.iconTile }]}><Ionicons name="chatbox-ellipses-outline" size={18} color={sc.icon} /></View>
        <View style={{ flex: 1 }}><Text style={[st.rowTitle, { color: sc.ink }]}>{t("support.contactUs")}</Text><Text style={[st.meta, { color: sc.secondary }]}>{t("support.contactMeta")}</Text></View>
        <Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} />
      </Pressable>
      <Pressable accessibilityRole="button" onPress={onTickets} style={({ pressed }) => [st.row, { borderBottomWidth: 0 }, pressed && { backgroundColor: sc.pressed }]}>
        <View style={[st.rowIcon, { backgroundColor: sc.iconTile }]}><Ionicons name="file-tray-full-outline" size={18} color={sc.icon} /></View>
        <View style={{ flex: 1 }}><Text style={[st.rowTitle, { color: sc.ink }]}>{t("support.myTickets")}</Text><Text style={[st.meta, { color: sc.secondary }]}>{t("support.myTicketsMeta")}</Text></View>
        <Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} />
      </Pressable>
    </View>
    <EmailFallback sc={sc} />
  </ScrollView>;
}

function Chip({ label, icon, active, onPress, sc }: { label: string; icon?: string; active: boolean; onPress: () => void; sc: ScreenColors }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={[st.chip, { borderColor: active ? sc.accent : sc.controlBorder, backgroundColor: active ? sc.accentSoft : sc.control }]}>
    {icon ? <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={14} color={active ? sc.accent : sc.secondary} /> : null}
    <Text style={[st.chipText, { color: active ? sc.accent : sc.ink }]}>{label}</Text>
  </Pressable>;
}

function EmailFallback({ sc }: { sc: ScreenColors }) {
  const [copied, setCopied] = useState(false);
  const rtl = isRTL();
  return <View style={[st.card, st.email, { backgroundColor: sc.card, borderColor: sc.cardBorder }]}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Ionicons name="mail-outline" size={17} color={sc.secondary} />
      <Text style={[st.rowTitle, { color: sc.ink }]}>{t("support.emailFallbackTitle")}</Text>
    </View>
    <Text style={[st.meta, { color: sc.secondary, lineHeight: 19 }, rtl && st.rtlText]}>{t("support.emailFallbackBody", { email: SUPPORT_EMAIL })}</Text>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
      <Pressable accessibilityRole="link" onPress={() => { void Linking.openURL("mailto:" + SUPPORT_EMAIL + "?subject=" + encodeURIComponent(t("support.emailSubject"))).catch(() => undefined); }}>
        <Text selectable style={[st.emailText, { color: sc.accent }]}>{SUPPORT_EMAIL}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t("support.copyEmail")} onPress={() => { void Clipboard.setStringAsync(SUPPORT_EMAIL).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }); }} hitSlop={6} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Ionicons name={copied ? "checkmark" : "copy-outline"} size={15} color={sc.secondary} />
        <Text style={[st.meta, { color: sc.secondary }]}>{copied ? t("support.emailCopied") : t("support.copyEmail")}</Text>
      </Pressable>
    </View>
  </View>;
}

function Contact({ sc, cookie, userId, initialCategory, onSent }: { sc: ScreenColors; cookie: string; userId: string; initialCategory?: string; onSent: (ticket: SupportTicketDetail) => void }) {
  const language = appLocale();
  const rtl = isRTL();
  const categories = useMemo(() => [...faqCategories(language).map((item) => ({ id: item.id as string, title: item.title })), { id: "other", title: t("support.categoryOther") }], [language]);
  const [category, setCategory] = useState<string | null>(initialCategory && (SUPPORT_CATEGORIES as readonly string[]).includes(initialCategory) ? initialCategory : null);
  const [message, setMessage] = useState("");
  const [shot, setShot] = useState<Shot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const installed = installedApp();

  async function send() {
    if (!canSendTicket(category, message) || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.supportCreateTicket({
        category: category!,
        message: message.trim(),
        ...(shot ? { screenshot: shot.base64 } : {}),
        language,
        appVersion: installed.version,
        ...(installed.build !== null ? { appBuild: String(installed.build) } : {}),
        device: deviceLabel(),
        platform: Platform.OS,
      }, cookie);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onSent(result.ticket);
    } catch (cause) {
      setError(t("support.sendFailed") + (cause instanceof Error && cause.message ? " " + cause.message : ""));
    } finally {
      setBusy(false);
    }
  }

  return <ScrollView contentContainerStyle={st.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
    <Text style={[st.h1, { color: sc.ink }, rtl && st.rtlText]}>{t("support.formTitle")}</Text>
    <View style={[st.banner, { backgroundColor: sc.accentSoft, borderColor: sc.accentSoftBorder }]}>
      <Ionicons name="time-outline" size={18} color={sc.accent} />
      <View style={{ flex: 1 }}><Text style={[st.rowTitle, { color: sc.ink }]}>{t("support.replyWithin")}</Text><Text style={[st.meta, { color: sc.secondary }]}>{t("support.notLiveChat")}</Text></View>
    </View>
    {error ? <ErrorNote text={error} /> : null}
    <Text style={[st.label, { color: sc.secondary }, rtl && st.rtlText]}>{t("support.category")}</Text>
    <View style={st.catWrap}>
      {categories.map((item) => <Chip key={item.id} label={item.title} active={category === item.id} onPress={() => setCategory(item.id)} sc={sc} />)}
    </View>
    <Text style={[st.label, { color: sc.secondary }, rtl && st.rtlText]}>{t("support.message")}</Text>
    <TextInput value={message} onChangeText={setMessage} multiline maxLength={MESSAGE_MAX} placeholder={t("support.messagePlaceholder")} placeholderTextColor={sc.tertiary} textAlignVertical="top" style={[st.textarea, { color: sc.ink, backgroundColor: sc.control, borderColor: sc.controlBorder }, rtl && st.rtlText]} accessibilityLabel={t("support.message")} />
    <View style={st.hintRow}>
      <Text style={[st.meta, { color: sc.tertiary, flex: 1 }, rtl && st.rtlText]}>{t("support.messageHint")}</Text>
      <Text style={[st.meta, { color: sc.tertiary }]}>{message.trim().length}/{MESSAGE_MAX}</Text>
    </View>
    <ScreenshotField shot={shot} onChange={setShot} onError={setError} />
    <View style={[st.card, st.attached, { backgroundColor: sc.card, borderColor: sc.cardBorder }]}>
      <Ionicons name="information-circle-outline" size={18} color={sc.secondary} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={[st.rowTitle, { color: sc.ink }, rtl && st.rtlText]}>{t("support.attachedInfo")}</Text>
        <Text style={[st.meta, { color: sc.secondary }, rtl && st.rtlText]}>{t("support.attachedInfoBody")}</Text>
        <Text selectable style={[st.meta, { color: sc.tertiary }]}>{[installed.version + (installed.build !== null ? " (" + installed.build + ")" : ""), deviceLabel(), language.toUpperCase(), userId].join(" · ")}</Text>
      </View>
    </View>
    <PrimaryButton title={t("support.send")} onPress={() => { void send(); }} disabled={!canSendTicket(category, message)} busy={busy} />
    <EmailFallback sc={sc} />
  </ScrollView>;
}

function Sent({ sc, reference, onView, onDone }: { sc: ScreenColors; reference: string; onView: () => void; onDone: () => void }) {
  return <View style={[st.page, st.sent]}>
    <View style={[st.sentIcon, { backgroundColor: sc.accentSoft }]}><Ionicons name="checkmark" size={34} color={sc.accent} /></View>
    <Text style={[st.h1, { color: sc.ink, textAlign: "center" }]}>{t("support.sentTitle")}</Text>
    <Text style={[st.meta, { color: sc.secondary }]}>{t("support.reference", { reference })}</Text>
    <Text style={[st.lead, { color: sc.secondary, textAlign: "center" }]}>{t("support.sentBody")}</Text>
    <View style={{ alignSelf: "stretch", gap: 10, marginTop: 10 }}>
      <PrimaryButton title={t("support.viewTicket")} onPress={onView} />
      <Pressable accessibilityRole="button" onPress={onDone} style={[st.secondaryBtn, { borderColor: sc.controlBorder }]}><Text style={[st.voteText, { color: sc.ink }]}>{t("support.done")}</Text></Pressable>
    </View>
  </View>;
}

function Tickets({ sc, cookie, language, onOpen, onContact }: { sc: ScreenColors; cookie: string; language: "en" | "ar"; onOpen: (id: string) => void; onContact: () => void }) {
  const [tickets, setTickets] = useState<SupportTicketSummary[] | null>(null);
  const [error, setError] = useState("");
  const titles = useMemo(() => new Map<string, string>([...faqCategories(language).map((item) => [item.id as string, item.title] as [string, string]), ["other", t("support.categoryOther")]]), [language]);
  const load = useCallback(async () => {
    setError("");
    try {
      setTickets((await api.supportTickets(cookie)).tickets);
    } catch (cause) {
      setError(t("support.loadFailed") + (cause instanceof Error && cause.message ? " " + cause.message : ""));
    }
  }, [cookie]);
  useEffect(() => { void load(); }, [load]);
  const rtl = isRTL();
  return <ScrollView contentContainerStyle={st.page}>
    <Text style={[st.h1, { color: sc.ink }, rtl && st.rtlText]}>{t("support.myTickets")}</Text>
    {error ? <ErrorNote text={error} onRetry={() => { void load(); }} /> : null}
    {!tickets && !error ? <ActivityIndicator color={sc.accent} style={{ marginTop: 30 }} /> : null}
    {tickets && tickets.length === 0 ? <View style={[st.card, st.empty, { backgroundColor: sc.card, borderColor: sc.cardBorder }]}>
      <Ionicons name="file-tray-outline" size={28} color={sc.secondary} />
      <Text style={[st.faqQ, { color: sc.ink }]}>{t("support.ticketsEmptyTitle")}</Text>
      <Text style={[st.meta, { color: sc.secondary, textAlign: "center" }]}>{t("support.ticketsEmptyBody")}</Text>
      <Pressable accessibilityRole="button" onPress={onContact} style={[st.vote, { borderColor: sc.accent }]}><Text style={[st.voteText, { color: sc.accent }]}>{t("support.contactUs")}</Text></Pressable>
    </View> : null}
    <View style={{ gap: 10 }}>
      {(tickets ?? []).map((ticket) => <Pressable key={ticket.id} accessibilityRole="button" onPress={() => onOpen(ticket.id)} style={({ pressed }) => [st.card, st.ticketRow, { backgroundColor: sc.card, borderColor: ticket.unread ? sc.accent : sc.cardBorder }, pressed && { backgroundColor: sc.pressed }]}>
        <View style={{ flex: 1, gap: 5 }}>
          <View style={st.ticketTop}>
            <Text style={[st.kicker, { color: sc.tertiary }]}>{ticket.reference} · {titles.get(ticket.category) ?? ticket.category}</Text>
            {ticket.unread ? <View style={[st.pill, { backgroundColor: sc.accent }]}><Text style={[st.pillText, { color: "#fff" }]}>{t("support.newReply")}</Text></View> : null}
          </View>
          <Text numberOfLines={2} style={[st.rowTitle, { color: sc.ink, fontWeight: ticket.unread ? "700" : "600" }, rtl && st.rtlText]}>{ticket.preview ?? ""}</Text>
          <View style={st.ticketTop}>
            <StatusPill status={ticket.status} />
            <Text style={[st.meta, { color: sc.tertiary }]}>{new Date(ticket.updatedAt).toLocaleString(language === "ar" ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" })}</Text>
          </View>
        </View>
        <Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} />
      </Pressable>)}
    </View>
  </ScrollView>;
}

function Thread({ sc, cookie, ticketId, language }: { sc: ScreenColors; cookie: string; ticketId: string; language: "en" | "ar" }) {
  const [ticket, setTicket] = useState<SupportTicketDetail | null>(null);
  const [error, setError] = useState("");
  const [reply, setReply] = useState("");
  const [shot, setShot] = useState<Shot | null>(null);
  const [busy, setBusy] = useState(false);
  const [replyError, setReplyError] = useState("");
  const scroll = useRef<ScrollView>(null);
  const rtl = isRTL();
  const load = useCallback(async () => {
    setError("");
    try {
      setTicket((await api.supportTicket(ticketId, cookie)).ticket);
    } catch (cause) {
      setError(t("support.ticketLoadFailed") + (cause instanceof Error && cause.message ? " " + cause.message : ""));
    }
  }, [cookie, ticketId]);
  useEffect(() => { void load(); }, [load]);

  async function send() {
    if (!canSendReply(reply) || busy) return;
    setBusy(true);
    setReplyError("");
    try {
      const result = await api.supportReply(ticketId, { message: reply.trim(), ...(shot ? { screenshot: shot.base64 } : {}) }, cookie);
      setTicket(result.ticket);
      setReply("");
      setShot(null);
    } catch (cause) {
      setReplyError(t("support.replyFailed") + (cause instanceof Error && cause.message ? " " + cause.message : ""));
    } finally {
      setBusy(false);
    }
  }

  if (!ticket && !error) return <ActivityIndicator color={sc.accent} style={{ marginTop: 40 }} />;
  if (!ticket) return <View style={st.page}><ErrorNote text={error} onRetry={() => { void load(); }} /></View>;
  return <ScrollView contentContainerStyle={st.page} keyboardShouldPersistTaps="handled">
    <View style={st.ticketTop}>
      <Text style={[st.h1, { color: sc.ink }]}>{t("support.reference", { reference: ticket.reference })}</Text>
      <StatusPill status={ticket.status} />
    </View>
    <View style={{ gap: 10 }}>
      {ticket.messages.map((message) => {
        const mine = message.authorRole === "user";
        return <View key={message.id} style={[st.bubble, mine ? st.bubbleMine : st.bubbleTeam, { backgroundColor: mine ? sc.accentSoft : sc.card, borderColor: mine ? sc.accentSoftBorder : sc.cardBorder }]}>
          <Text style={[st.kicker, { color: mine ? sc.accent : sc.secondary }]}>{mine ? t("support.you") : t("support.team")}</Text>
          <Text selectable style={[st.answer, { color: sc.ink }, rtl && st.rtlText]}>{message.body}</Text>
          {message.hasScreenshot ? <Screenshot messageId={message.id} cookie={cookie} /> : null}
          <Text style={[st.time, { color: sc.tertiary }]}>{new Date(message.createdAt).toLocaleString(language === "ar" ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" })}</Text>
        </View>;
      })}
    </View>
    {ticket.status === "resolved" ? <Text style={[st.meta, { color: sc.secondary, textAlign: "center" }, rtl && st.rtlText]}>{t("support.resolvedNote")}</Text> : null}
    <View style={[st.card, { backgroundColor: sc.card, borderColor: sc.cardBorder, padding: 14, gap: 12 }]}>
      {replyError ? <ErrorNote text={replyError} /> : null}
      <TextInput value={reply} onChangeText={setReply} multiline maxLength={MESSAGE_MAX} placeholder={t("support.replyPlaceholder")} placeholderTextColor={sc.tertiary} textAlignVertical="top" style={[st.textarea, { minHeight: 90, color: sc.ink, backgroundColor: sc.control, borderColor: sc.controlBorder }, rtl && st.rtlText]} accessibilityLabel={t("support.replyPlaceholder")} />
      <ScreenshotField shot={shot} onChange={setShot} onError={setReplyError} />
      <PrimaryButton title={t("support.sendReply")} onPress={() => { void send(); }} disabled={!canSendReply(reply)} busy={busy} />
      <Text style={[st.meta, { color: sc.tertiary, textAlign: "center" }]}>{t("support.replyWithin")}</Text>
    </View>
  </ScrollView>;
}

const st = StyleSheet.create({
  page: { padding: 18, paddingBottom: 60, gap: 14 },
  h1: { fontSize: 26, fontWeight: "800", letterSpacing: -0.4 },
  lead: { fontSize: 14.5, lineHeight: 21, marginTop: -6 },
  rtlText: { textAlign: "right", writingDirection: "rtl" },
  search: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, height: 46 },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 0 },
  chips: { gap: 8, paddingVertical: 2, paddingEnd: 12 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
  chipText: { fontSize: 13, fontWeight: "600" },
  catWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  card: { borderRadius: 18, borderWidth: 1 },
  faqHead: { flexDirection: "row", alignItems: "center", gap: 10, padding: 14 },
  faqQ: { fontSize: 15, fontWeight: "600", lineHeight: 21 },
  faqBody: { borderTopWidth: StyleSheet.hairlineWidth, padding: 14, gap: 12 },
  answer: { fontSize: 14.5, lineHeight: 22 },
  helpful: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  vote: { flexDirection: "row", alignItems: "center", gap: 5, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  voteText: { fontSize: 13, fontWeight: "600" },
  kicker: { fontSize: 11.5, fontWeight: "700", letterSpacing: 0.2 },
  section: { fontSize: 12.5, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, marginTop: 8, marginStart: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth },
  rowIcon: { width: 32, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  rowTitle: { fontSize: 15, fontWeight: "600" },
  meta: { fontSize: 12.5, lineHeight: 17 },
  email: { padding: 14, gap: 8 },
  emailText: { fontSize: 14.5, fontWeight: "700" },
  banner: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, borderWidth: 1, padding: 12 },
  label: { fontSize: 12.5, fontWeight: "700", marginStart: 4, marginBottom: -6 },
  textarea: { minHeight: 140, borderRadius: 14, borderWidth: 1, padding: 12, fontSize: 15, lineHeight: 21 },
  hintRow: { flexDirection: "row", gap: 8, marginTop: -8 },
  attach: { flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9 },
  attachText: { fontSize: 14, fontWeight: "600" },
  shotRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  shotThumb: { width: 64, height: 64, borderRadius: 12, borderWidth: 1 },
  attached: { flexDirection: "row", gap: 10, padding: 12 },
  primary: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 14, minHeight: 50, paddingHorizontal: 18 },
  primaryText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  secondaryBtn: { alignItems: "center", justifyContent: "center", borderRadius: 14, minHeight: 48, borderWidth: 1 },
  sent: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
  sentIcon: { width: 72, height: 72, borderRadius: 36, alignItems: "center", justifyContent: "center", marginBottom: 6 },
  empty: { alignItems: "center", gap: 8, padding: 24 },
  ticketRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 14 },
  ticketTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  pill: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  pillText: { fontSize: 11.5, fontWeight: "700" },
  bubble: { maxWidth: "88%", borderRadius: 18, borderWidth: 1, padding: 12, gap: 6 },
  bubbleMine: { alignSelf: "flex-end", borderBottomEndRadius: 6 },
  bubbleTeam: { alignSelf: "flex-start", borderBottomStartRadius: 6 },
  time: { fontSize: 11, alignSelf: "flex-end" },
  shot: { width: 200, height: 260, borderRadius: 12, borderWidth: 1 },
  shotLoading: { width: 200, height: 120, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  note: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 12, borderWidth: 1, padding: 10 },
  noteText: { flex: 1, fontSize: 13, lineHeight: 18 },
  link: { fontSize: 13.5, fontWeight: "700" },
  backRow: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 14, paddingTop: 10 },
  backText: { fontSize: 15, fontWeight: "600" },
});
