import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView, KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeIn, FadeInDown, FadeInUp } from "react-native-reanimated";
import { BUILTIN_MINI_APPS } from "../../frontend/lib/living/builtins";
import { validateMiniAppDefinition, validateUiScreen, type MiniAppDefinition, type NavTarget, type UiAction, type UiScreen } from "../../frontend/lib/living/ui-spec";
import { parseGeneratedTheme, type GeneratedTheme } from "../../frontend/lib/themes/tokens";
import { api, type Conversation } from "./api";
import { LivingView } from "./living-renderer";
import { nativeLivingKv } from "./living-kv";
import { nativeMiniAppPlaintext } from "./mini-app-transfer-native";
import { libraryItemId, loadLibrary, queueLivingShare, removeLibraryItem, saveLibraryItem, subscribeLibrary, type LibraryItem } from "./living-store";
import { MiniAppCard } from "./mini-app-card";
import { PressableScale } from "./motion";
import { playUi } from "./sounds";
import { useColors } from "./theme";
import { markQuest } from "./quest-store";
import { useMobileTheme } from "./theme-provider";
import { requestOpenStudio } from "./studio-nav";
import { t, dirIcon } from "./i18n";
import { useTabFocused } from "./tab-pager";

type Kind = "auto" | "screen" | "miniapp" | "theme";
type Result =
  | { kind: "screen"; screen: UiScreen; prompt: string; notice: string | null }
  | { kind: "miniapp"; app: MiniAppDefinition; notice: string | null }
  | { kind: "theme"; theme: GeneratedTheme; prompt: string; notice: string | null };

const KINDS: { id: Kind; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: "auto", label: t("livingStudio.surpriseMe"), icon: "sparkles" },
  { id: "screen", label: t("livingStudio.screen"), icon: "albums-outline" },
  { id: "miniapp", label: t("livingStudio.miniApp"), icon: "cube-outline" },
  { id: "theme", label: t("livingStudio.theme"), icon: "color-palette-outline" },
];

const IDEAS = [
  "Rainy night in Amman",
  "A dashboard for my week",
  "Split dinner for 5 friends",
  "A packing checklist for Aqaba",
  "A trivia game about Jordan",
  "Arcade party theme",
];

/**
 * The "app with no fixed screens": tell Sophia what you need and she builds a native screen,
 * a theme (with its own motion and sound) or a sandboxed mini-app on the spot.
 */
export function LivingStudio({ cookie, onNavigate, onOpenConversation, embedded = false }: { cookie: string; onNavigate: (to: NavTarget) => void; onOpenConversation: (conversation: Conversation) => void; /** Rendered inside Living Studio's scroll (the old Living canvas page, merged in). */ embedded?: boolean }) {
  const colors = useColors();
  const themes = useMobileTheme();
  const insets = useSafeAreaInsets();
  const scroller = useRef<React.ComponentRef<typeof KeyboardAwareScrollView>>(null);
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<Kind>("auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [openItem, setOpenItem] = useState<LibraryItem | { kind: "builtin"; app: MiniAppDefinition } | null>(null);
  const [shareApp, setShareApp] = useState<MiniAppDefinition | null>(null);

  useEffect(() => {
    const load = () => void loadLibrary(nativeLivingKv).then(setLibrary).catch(() => setLibrary([]));
    load();
    return subscribeLibrary(load);
  }, []);
  useEffect(() => () => themes.setPreview(null), []);
  const focused = useTabFocused();
  const themePreview = useRef(themes);
  themePreview.current = themes;
  useEffect(() => {
    if (!embedded || focused) return;
    themePreview.current.setPreview(null);
    setResult((current) => current?.kind === "theme" ? null : current);
  }, [embedded, focused]);

  async function build(text = prompt, chosen = kind) {
    const request = text.trim();
    if (request.length < 2 || busy) return;
    setBusy(true);
    setError("");
    setResult(null);
    themes.setPreview(null);
    try {
      const response = await api.livingGenerate({ prompt: request, kind: chosen }, cookie);
      if (response.kind === "screen") {
        const checked = validateUiScreen(response.screen);
        if (!checked.ok) throw new Error(checked.errors[0]);
        setResult({ kind: "screen", screen: checked.screen, prompt: request, notice: response.notice });
      } else if (response.kind === "miniapp") {
        const checked = validateMiniAppDefinition(response.app);
        if (!checked.ok) throw new Error(checked.error);
        setResult({ kind: "miniapp", app: checked.app, notice: response.notice });
      } else {
        const theme = parseGeneratedTheme(response.theme);
        if (!theme) throw new Error("Sophia's theme did not pass the safety checks.");
        themes.setPreview(theme);
        setResult({ kind: "theme", theme, prompt: request, notice: response.notice });
        markQuest("theme");
      }
      playUi("open");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("livingStudio.sophiaCouldNotBuild"));
    } finally {
      setBusy(false);
    }
  }

  async function applyTheme(theme: GeneratedTheme, request: string) {
    try {
      const saved = await api.saveTheme({ prompt: request, theme }, cookie);
      const id = typeof saved.id === "string" ? saved.id : typeof (saved.theme as { id?: unknown } | undefined)?.id === "string" ? (saved.theme as { id: string }).id : null;
      if (!id) throw new Error("The theme was saved but could not be applied.");
      await api.applyTheme({ themeId: id, scope: "app" }, cookie);
      themes.setPreview(null);
      await themes.refresh();
      playUi("page");
      Alert.alert(t("livingStudio.themeApplied"), theme.vibe ? "Sophia now looks, moves and sounds like “" + theme.name + "”." : "Sophia now wears “" + theme.name + "”.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("livingStudio.couldNotApplyThe"));
    }
  }

  function onScreenAction(action: UiAction) {
    if (action.type === "navigate") onNavigate(action.to);
    else if (action.type === "command" && action.name === "askSophia") onNavigate("avatar");
    else if (action.type === "command" && action.name === "openLibrary") return;
    else if (action.type === "send") Alert.alert(t("livingStudio.sendFromAChat"), "Open a chat to post this: " + action.text);
    else playUi("tap");
  }

  const savedApps = library.filter((item): item is Extract<LibraryItem, { kind: "miniapp" }> => item.kind === "miniapp");
  const savedScreens = library.filter((item): item is Extract<LibraryItem, { kind: "screen" }> => item.kind === "screen");

  const body = <>
    {embedded ? <View style={[styles.embeddedHead, { borderTopColor: colors.line }]}>
      <View style={styles.embeddedTitleRow}>
        <Ionicons name="sparkles" size={18} color="#67E8F9" />
        <Text style={[styles.sectionTitle, { color: colors.ink, marginTop: 0 }]}>{t("livingStudio.screensMiniAppsThemes")}</Text>
      </View>
      <Text style={[styles.heroCopy, { color: colors.muted }]}>{t("livingStudio.screensMiniAppsThemesHint")}</Text>
    </View> : null}
    <Animated.View entering={FadeInUp.duration(320)} style={[styles.hero, { borderColor: "rgba(103,232,249,0.4)", backgroundColor: colors.scheme === "dark" ? "rgba(14,20,44,0.9)" : colors.paper }]}>
      <Text style={[styles.heroTitle, { color: colors.ink }]}>{t("livingStudio.whatShouldSophiaBuild")}</Text>
      <Text style={[styles.heroCopy, { color: colors.muted }]}>{t("livingStudio.aScreenAWhole")}</Text>
      <TextInput
        value={prompt}
        onChangeText={setPrompt}
        placeholder={t("livingStudio.aHabitTrackerFor")}
        placeholderTextColor={colors.faint}
        multiline
        maxLength={400}
        onFocus={() => { setTimeout(() => scroller.current?.scrollTo({ y: 0, animated: true }), 80); }}
        style={[styles.prompt, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.05)" : colors.bg }]}
      />
      <View style={styles.kinds}>
        {KINDS.map((item) => <PressableScale key={item.id} accessibilityRole="radio" accessibilityState={{ selected: kind === item.id }} pressedScale={0.92} onPress={() => setKind(item.id)} style={[styles.kind, { borderColor: kind === item.id ? "#67E8F9" : colors.line, backgroundColor: kind === item.id ? "rgba(103,232,249,0.14)" : "transparent" }]}>
          <Ionicons name={item.icon} size={14} color={kind === item.id ? "#67E8F9" : colors.muted} />
          <Text style={[styles.kindText, { color: kind === item.id ? "#67E8F9" : colors.muted }]}>{item.label}</Text>
        </PressableScale>)}
      </View>
      <PressableScale accessibilityRole="button" accessibilityLabel={t("livingStudio.buildIt")} haptic disabled={busy || prompt.trim().length < 2} onPress={() => void build()} style={[styles.build, (busy || prompt.trim().length < 2) && { opacity: 0.5 }]}>
        {busy ? <ActivityIndicator color="#061018" /> : <Ionicons name="sparkles" size={17} color="#061018" />}
        <Text style={styles.buildText}>{busy ? t("livingStudio.sophiaIsBuilding") : t("livingStudio.buildIt")}</Text>
      </PressableScale>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {IDEAS.map((idea) => <PressableScale key={idea} accessibilityRole="button" accessibilityLabel={idea} pressedScale={0.94} onPress={() => { setPrompt(idea); void build(idea, "auto"); }} style={[styles.idea, { backgroundColor: colors.lilac }]}>
          <Text style={[styles.ideaText, { color: colors.ink }]}>{idea}</Text>
        </PressableScale>)}
      </ScrollView>
    </Animated.View>

    {embedded ? null : <PressableScale accessibilityRole="button" accessibilityLabel={t("livingStudio.openLivingStudio")} onPress={() => requestOpenStudio(null)} style={[styles.screenRow, { borderColor: "#67E8F9", backgroundColor: colors.scheme === "dark" ? "rgba(103,232,249,0.08)" : colors.paper }]}>
      <Ionicons name="construct" size={18} color="#67E8F9" />
      <View style={{ flex: 1, paddingVertical: 8 }}>
        <Text style={[styles.tileName, { color: colors.ink }]}>{t("livingStudio.wantARealApp")}</Text>
        <Text style={[styles.tileMeta, { color: colors.muted }]}>{t("livingStudio.cameraMicrophoneGamesFiles")}</Text>
      </View>
      <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.muted} />
    </PressableScale>
    }

    {error ? <Text style={styles.error}>{error}</Text> : null}

    {result ? <Animated.View key={result.kind} entering={FadeInDown.duration(320)} style={{ gap: 10 }}>
      {result.notice ? <Text style={[styles.notice, { color: colors.muted }]}>{result.notice}</Text> : null}
      {result.kind === "screen" ? <View style={[styles.panel, { borderColor: colors.line, backgroundColor: colors.paper }]}>
        <LivingView screen={result.screen} onAction={onScreenAction} />
        <View style={styles.row}>
          <SmallButton icon="bookmark-outline" label={t("livingStudio.pinToLibrary")} onPress={() => void saveLibraryItem(nativeLivingKv, { kind: "screen", id: "screen-" + Date.now().toString(36), prompt: result.prompt, screen: result.screen, savedAt: new Date().toISOString() }).then(() => playUi("open"))} />
          <SmallButton icon="refresh" label={t("livingStudio.again")} onPress={() => void build(result.prompt, "screen")} />
        </View>
      </View> : null}
      {result.kind === "miniapp" ? <MiniAppCard app={result.app} onNavigate={onNavigate} onShare={setShareApp} /> : null}
      {result.kind === "theme" ? <View style={[styles.panel, { borderColor: colors.line, backgroundColor: colors.paper }]}>
        <Text style={[styles.sectionTitle, { color: colors.ink }]}>{result.theme.emoji} {result.theme.name}</Text>
        <View style={styles.swatches}>{[result.theme.dark.background, result.theme.dark.surface, result.theme.dark.primary, result.theme.dark.accent, result.theme.finish.glow].map((hex, index) => <View key={index} style={[styles.swatch, { backgroundColor: hex }]} />)}</View>
        {result.theme.vibe ? <Text style={[styles.notice, { color: colors.muted }]}>{t("livingStudio.motion")}{" "}{result.theme.vibe.motion}{" "}{t("livingStudio.speed")}{result.theme.vibe.speed}{" "}{t("livingStudio.sounds")}{" "}{result.theme.vibe.sound}</Text> : null}
        <Text style={[styles.notice, { color: colors.muted }]}>{t("livingStudio.youRePreviewingIt")}</Text>
        <View style={styles.row}>
          <SmallButton icon="checkmark" label={t("livingStudio.applyEverywhere")} onPress={() => void applyTheme(result.theme, result.prompt)} />
          <SmallButton icon="close" label={t("livingStudio.discard")} onPress={() => { themes.setPreview(null); setResult(null); }} />
        </View>
      </View> : null}
    </Animated.View> : null}

    <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t("livingStudio.yourMiniApps")}</Text>
    <View style={styles.grid}>
      {[...savedApps.map((item) => item.app), ...BUILTIN_MINI_APPS.filter((app) => !savedApps.some((item) => item.app.id === app.id))].map((app, index) => (
        <Animated.View key={app.id} entering={FadeInDown.delay(index * 40).duration(240)} style={styles.tileWrap}>
          <PressableScale accessibilityRole="button" accessibilityLabel={t("livingStudio.openNamed", { name: app.name })} onPress={() => setOpenItem({ kind: "builtin", app })} onLongPress={() => {
            if (app.author === "builtin" && !savedApps.some((item) => item.app.id === app.id)) return;
            Alert.alert(t("livingStudio.removeTitle", { name: app.name }), t("livingStudio.itsSavedDataOn"), [{ text: t("app.cancel"), style: "cancel" }, { text: t("agentScreens.remove"), style: "destructive", onPress: () => void removeLibraryItem(nativeLivingKv, app.id) }]);
          }} style={[styles.tile, { borderColor: colors.line, backgroundColor: colors.paper }]}>
            <Text style={styles.tileEmoji}>{app.emoji}</Text>
            <Text numberOfLines={2} style={[styles.tileName, { color: colors.ink }]}>{app.name}</Text>
            <Text numberOfLines={1} style={[styles.tileMeta, { color: colors.muted }]}>{app.author === "builtin" ? t("livingStudio.builtIn") : app.author === "sophia" ? t("livingStudio.bySophia") : t("agentScreens.saved")}</Text>
          </PressableScale>
        </Animated.View>
      ))}
    </View>

    {savedScreens.length ? <>
      <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t("livingStudio.pinnedScreens")}</Text>
      {savedScreens.map((item) => <PressableScale key={item.id} accessibilityRole="button" accessibilityLabel={"Open " + (item.screen.title ?? item.prompt)} onPress={() => setOpenItem(item)} onLongPress={() => Alert.alert(t("livingStudio.unpinThisScreen"), undefined, [{ text: t("app.cancel"), style: "cancel" }, { text: t("livingStudio.unpin"), style: "destructive", onPress: () => void removeLibraryItem(nativeLivingKv, libraryItemId(item)) }])} style={[styles.screenRow, { borderColor: colors.line, backgroundColor: colors.paper }]}>
        <Ionicons name="albums-outline" size={18} color="#67E8F9" />
        <Text numberOfLines={1} style={[styles.tileName, { color: colors.ink, flex: 1 }]}>{item.screen.title ?? item.prompt}</Text>
        <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.muted} />
      </PressableScale>)}
    </> : null}

    <Modal visible={Boolean(openItem)} animationType="slide" onRequestClose={() => setOpenItem(null)}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={insets.top}>
        <View style={[styles.modal, { backgroundColor: colors.bg, paddingTop: insets.top + 12 }]}>
          <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ gap: 12, paddingBottom: Math.max(insets.bottom, 16) + 40 }} keyboardShouldPersistTaps="handled">
            {openItem && (openItem.kind === "builtin" || openItem.kind === "miniapp") ? <MiniAppCard app={openItem.app} onNavigate={(to) => { setOpenItem(null); onNavigate(to); }} onShare={(app) => { setOpenItem(null); setShareApp(app); }} onClose={() => setOpenItem(null)} /> : null}
            {openItem && openItem.kind === "screen" ? <>
              <View style={styles.row}><View style={{ flex: 1 }} /><SmallButton icon="close" label={t("app.close")} onPress={() => setOpenItem(null)} /></View>
              <LivingView screen={openItem.screen} onAction={(action) => { if (action.type === "navigate") setOpenItem(null); onScreenAction(action); }} />
            </> : null}
          </KeyboardAwareScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
    <ShareSheet cookie={cookie} app={shareApp} onClose={() => setShareApp(null)} onShared={(conversation) => { setShareApp(null); onOpenConversation(conversation); }} />
  </>;

  if (embedded) return <View style={[styles.content, styles.embeddedContent]}>{body}</View>;
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={insets.top + 58}>
    <KeyboardAwareScrollView
      ref={scroller}
      bottomOffset={28}
      contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 72 }]}
      keyboardShouldPersistTaps="handled"
      onContentSizeChange={() => undefined}
    >
      {body}
    </KeyboardAwareScrollView>
  </KeyboardAvoidingView>;
}

function SmallButton({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  const colors = useColors();
  return <PressableScale accessibilityRole="button" accessibilityLabel={label} pressedScale={0.93} onPress={onPress} style={[styles.small, { backgroundColor: colors.lilac }]}>
    <Ionicons name={icon} size={15} color={colors.ink} />
    <Text style={[styles.smallText, { color: colors.ink }]}>{label}</Text>
  </PressableScale>;
}

/** Choose a chat; the mini-app is sent there, end-to-end encrypted, as soon as the chat opens. */
function ShareSheet({ cookie, app, onClose, onShared }: { cookie: string; app: MiniAppDefinition | null; onClose: () => void; onShared: (conversation: Conversation) => void }) {
  const colors = useColors();
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (!app) return;
    setConversations(null);
    void api.conversations(cookie).then((result) => setConversations(result.conversations)).catch(() => setConversations([]));
  }, [app, cookie]);
  const name = (conversation: Conversation) => conversation.type === "GROUP" ? conversation.title?.trim() || "Group" : conversation.peer?.displayName?.trim() || conversation.peer?.username || "Chat";
  return <Modal visible={Boolean(app)} transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} accessibilityLabel={t("app.close")} />
    <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
      <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t("contactQrUi.share")}{" "}{app?.emoji} {app?.name}</Text>
      {!conversations ? <ActivityIndicator color="#67E8F9" /> : <FlatList
        data={conversations}
        keyExtractor={(item) => item.id}
        ListEmptyComponent={<Text style={{ color: colors.muted }}>{t("livingStudio.noChatsYet")}</Text>}
        renderItem={({ item }) => <PressableScale accessibilityRole="button" accessibilityLabel={"Share to " + name(item)} disabled={sending} onPress={() => {
          if (!app || sending) return;
          // Big apps are encrypted and uploaded as an attachment first; small ones go inline.
          setSending(true);
          nativeMiniAppPlaintext(item.id, app).then((plaintext) => {
            queueLivingShare(item.id, plaintext);
            onShared(item);
          }, (cause: unknown) => Alert.alert(t("livingStudio.couldnTShareThe"), cause instanceof Error ? cause.message : t("groupPlanUi.tryAgain"))).finally(() => setSending(false));
        }} style={[styles.screenRow, { borderColor: colors.line }]}>
          <Ionicons name={item.type === "GROUP" ? "people" : "person"} size={16} color="#67E8F9" />
          <Text style={[styles.tileName, { color: colors.ink, flex: 1 }]}>{name(item)}</Text>
          <Ionicons name="send" size={15} color={colors.muted} />
        </PressableScale>}
      />}
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 14, paddingBottom: 60 },
  embeddedContent: { paddingHorizontal: 0, paddingBottom: 0 },
  embeddedHead: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 18, marginTop: 8, gap: 4 },
  embeddedTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  hero: { borderRadius: 26, borderWidth: 1, padding: 16, gap: 12, shadowColor: "#67E8F9", shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 0 }, elevation: 6 },
  heroTitle: { fontSize: 24, fontWeight: "800" },
  heroCopy: { fontSize: 13, lineHeight: 19 },
  prompt: { minHeight: 76, borderWidth: 1, borderRadius: 16, padding: 12, fontSize: 15, textAlignVertical: "top" },
  kinds: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  kind: { flexDirection: "row", alignItems: "center", gap: 5, borderWidth: 1, borderRadius: 999, paddingHorizontal: 11, minHeight: 34 },
  kindText: { fontSize: 12, fontWeight: "700" },
  build: { minHeight: 50, borderRadius: 16, backgroundColor: "#67E8F9", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, shadowColor: "#67E8F9", shadowOpacity: 0.6, shadowRadius: 14, shadowOffset: { width: 0, height: 0 }, elevation: 6 },
  buildText: { color: "#061018", fontSize: 16, fontWeight: "800" },
  idea: { borderRadius: 999, paddingHorizontal: 12, minHeight: 34, justifyContent: "center" },
  ideaText: { fontSize: 12, fontWeight: "600" },
  error: { color: "#FB7185", fontSize: 13 },
  notice: { fontSize: 12, lineHeight: 17 },
  panel: { borderRadius: 22, borderWidth: 1, padding: 14, gap: 12 },
  row: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  sectionTitle: { fontSize: 17, fontWeight: "800", marginTop: 4 },
  swatches: { flexDirection: "row", gap: 8 },
  swatch: { width: 38, height: 38, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.3)" },
  grid: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -5 },
  tileWrap: { width: "50%", padding: 5 },
  tile: { borderRadius: 18, borderWidth: 1, padding: 12, gap: 4, minHeight: 108 },
  tileEmoji: { fontSize: 28 },
  tileName: { fontSize: 14, fontWeight: "700" },
  tileMeta: { fontSize: 11 },
  screenRow: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, minHeight: 50, marginBottom: 6 },
  modal: { flex: 1, padding: 14, paddingTop: 48 },
  small: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 12, paddingHorizontal: 12, minHeight: 38 },
  smallText: { fontSize: 13, fontWeight: "700" },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "70%", borderTopStartRadius: 24, borderTopEndRadius: 24, padding: 16, paddingBottom: 30, gap: 10 },
});
