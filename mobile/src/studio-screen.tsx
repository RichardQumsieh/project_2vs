import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView, KeyboardAwareScrollView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeIn, FadeInDown, FadeInUp } from "react-native-reanimated";
import { STUDIO_CAPABILITIES, STUDIO_PROMPTED_CAPABILITIES, applyStudioEdit, type StudioCapability, type StudioFiles } from "../../frontend/lib/studio/spec";
import { ApiError, api, type Conversation } from "./api";
import { useConnectivity } from "./connectivity";
import { queueLivingShare } from "./living-store";
import { PressableScale } from "./motion";
import { markQuest } from "./quest-store";
import { playUi } from "./sounds";
import { nativeStudioFs, studioStore } from "./studio-fs-native";
import { subscribeOpenStudio, takePendingStudioApp } from "./studio-nav";
import { formatBytes, studioDataDir, type StudioAppMeta, type StudioChat, type StudioVersion, type StudioVersionSummary } from "./studio-store";
import { nativeStudioSharePlaintext } from "./studio-transfer-native";
import { STUDIO_SHARE_WARN_BYTES } from "./studio-transfer";
import { StudioRunner, type StudioRunnerData } from "./studio-webview";
import { useColors } from "./theme";
import { t, dirIcon, type CopyKey } from "./i18n";
import { CollapsibleText } from "./collapsible-text";
import { StudioLibrarySection } from "./studio-library-section";

const ACCENT = "#67E8F9";

const IDEA_KEYS: readonly CopyKey[] = [
  "studioScreen.idea1",
  "studioScreen.idea2",
  "studioScreen.idea3",
  "studioScreen.idea4",
  "studioScreen.idea5",
  "studioScreen.idea6",
];

const CAPABILITY_KEY: Record<StudioCapability, CopyKey> = {
  camera: "studioCap.camera",
  microphone: "studioCap.microphone",
  photos: "studioCap.photos",
  storage: "studioCap.storage",
  files: "studioCap.files",
  haptics: "studioCap.haptics",
  clipboard: "studioCap.clipboard",
  sensors: "studioCap.sensors",
  network: "studioCap.network",
};

function isAbortError(cause: unknown): boolean {
  return cause instanceof Error && cause.name === "AbortError";
}

function errorText(cause: unknown, fallback: string) {
  if (cause instanceof ApiError && cause.status === 402) return cause.message || t("studioScreen.insufficientCredits");
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

/**
 * Living Studio: Sophia builds real apps (HTML/CSS/JS) that run on the phone in a sandbox with
 * camera, microphone, photos, storage and more behind per-app permissions. Every app has a live
 * preview, several chats to keep improving it, and a version history you can restore from.
 */
export function LivingStudioBuilder({ cookie, onOpenConversation, library, libraryFocus = 0, onLibraryFocusHandled }: { cookie: string; onOpenConversation: (conversation: Conversation) => void; /** The old Living canvas (screens, mini-apps, themes), shown under Your apps. */ library?: React.ReactNode; /** Bumped when an old Living canvas link asks to show the moved library. */ libraryFocus?: number; onLibraryFocusHandled?: () => void }) {
  const [openId, setOpenId] = useState<string | null>(() => takePendingStudioApp());
  useEffect(() => subscribeOpenStudio((appId) => { takePendingStudioApp(); setOpenId(appId); }), []);
  // An old Living canvas link closes any open Studio app to show the moved library.
  useEffect(() => { if (libraryFocus) setOpenId(null); }, [libraryFocus]);
  if (openId) return <StudioAppView key={openId} appId={openId} cookie={cookie} onBack={() => setOpenId(null)} onOpenConversation={onOpenConversation} />;
  return <StudioHome cookie={cookie} onOpen={setOpenId} library={library} libraryFocus={libraryFocus} onLibraryFocusHandled={onLibraryFocusHandled} />;
}

function StudioHome({ cookie, onOpen, library, libraryFocus = 0, onLibraryFocusHandled }: { cookie: string; onOpen: (appId: string) => void; library?: React.ReactNode; libraryFocus?: number; onLibraryFocusHandled?: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const offline = useConnectivity() === "offline";
  const scroller = useRef<React.ComponentRef<typeof KeyboardAwareScrollView>>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [apps, setApps] = useState<StudioAppMeta[] | null>(null);
  const [search, setSearch] = useState("");
  const [prompt, setPrompt] = useState("");
  const [lastAttempt, setLastAttempt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const load = () => void studioStore.listApps().then(setApps, () => setApps([]));
    load();
    return studioStore.subscribe(load);
  }, []);

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  const filteredApps = useMemo(() => {
    if (!apps) return [];
    const q = search.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter((app) => app.name.toLowerCase().includes(q) || app.description.toLowerCase().includes(q));
  }, [apps, search]);

  async function build(text = prompt) {
    const request = text.trim();
    if (request.length < 2 || busy || offline) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError("");
    setLastAttempt(request);
    try {
      const result = await api.studioGenerate({ prompt: request }, cookie, controller.signal);
      const files = applyStudioEdit({}, result.edit);
      if (!files.ok) throw new Error(files.error);
      const created = await studioStore.createApp({
        name: result.name, emoji: result.emoji, description: result.description, files: files.files, prompt: request,
        reply: result.notice ? result.reply + " " + result.notice : result.reply, origin: "sophia",
      });
      markQuest("miniapp");
      playUi("open");
      setPrompt("");
      setLastAttempt("");
      onOpen(created.meta.id);
    } catch (cause) {
      if (!isAbortError(cause)) {
        setError(errorText(cause, t("studioScreen.buildFailed")));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
    }
  }

  function cancelBuild() {
    abortRef.current?.abort();
  }

  function remove(app: StudioAppMeta) {
    Alert.alert(t("studioScreen.deleteTitle", { name: app.name }), t("studioScreen.itsVersionsChatsAnd"), [
      { text: t("app.cancel"), style: "cancel" },
      { text: t("knowledgeScreen.delete"), style: "destructive", onPress: () => void studioStore.deleteApp(app.id) },
    ]);
  }

  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={insets.top + 58}>
    <KeyboardAwareScrollView ref={scroller} bottomOffset={28} contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 72 }]} keyboardShouldPersistTaps="handled">
    {offline ? <View style={[styles.offlineBanner, { borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.05)" : colors.lilac }]}>
      <Ionicons name="cloud-offline-outline" size={16} color={colors.muted} />
      <Text style={[styles.offlineText, { color: colors.muted }]}>{t("studioScreen.offlineBanner")}</Text>
    </View> : null}

    <Animated.View entering={FadeInUp.duration(320)} style={[styles.hero, { backgroundColor: colors.scheme === "dark" ? "rgba(14,20,44,0.92)" : colors.paper }]}>
      <View style={styles.heroHead}>
        <Ionicons name="construct" size={20} color={ACCENT} />
        <Text style={[styles.heroTitle, { color: colors.ink }]}>{t("app.livingStudio")}</Text>
      </View>
      <Text style={[styles.heroCopy, { color: colors.muted }]}>{t("studioScreen.describeAnyAppSophia")}</Text>
      <TextInput
        value={prompt}
        onChangeText={setPrompt}
        editable={!busy}
        placeholder={t("studioScreen.aCameraMirrorTo")}
        placeholderTextColor={colors.faint}
        multiline
        maxLength={2000}
        onFocus={() => { setTimeout(() => scroller.current?.scrollTo({ y: 0, animated: true }), 80); }}
        style={[styles.prompt, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.05)" : colors.bg }]}
      />
      <View style={styles.buildRow}>
        <PressableScale accessibilityRole="button" accessibilityLabel={t("studioScreen.buildTheApp")} haptic disabled={busy || offline || prompt.trim().length < 2} onPress={() => void build()} style={[styles.build, { flex: 1 }, (busy || offline || prompt.trim().length < 2) && { opacity: 0.5 }]}>
          {busy ? <ActivityIndicator color="#061018" /> : <Ionicons name="sparkles" size={17} color="#061018" />}
          <Text style={styles.buildText}>{busy ? t("studioScreen.sophiaIsBuildingThis") : t("livingStudio.buildIt")}</Text>
        </PressableScale>
        {busy ? <PressableScale accessibilityRole="button" accessibilityLabel={t("app.cancel")} onPress={cancelBuild} style={[styles.cancelBtn, { borderColor: colors.line }]}>
          <Text style={[styles.cancelText, { color: colors.ink }]}>{t("app.cancel")}</Text>
        </PressableScale> : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {IDEA_KEYS.map((key) => {
          const idea = t(key);
          return <PressableScale key={key} accessibilityRole="button" accessibilityLabel={idea} pressedScale={0.94} disabled={busy || offline} onPress={() => { setPrompt(idea); void build(idea); }} style={[styles.idea, { backgroundColor: colors.lilac }, (busy || offline) && { opacity: 0.5 }]}>
            <Text style={[styles.ideaText, { color: colors.ink }]}>{idea}</Text>
          </PressableScale>;
        })}
      </ScrollView>
    </Animated.View>

    {error ? <Animated.View entering={FadeIn.duration(180)} style={[styles.errorCard, { borderColor: "rgba(251,113,133,0.4)" }]}>
      <Text style={styles.error}>{error}</Text>
      {lastAttempt && !offline && !busy ? <PressableScale accessibilityRole="button" accessibilityLabel={t("studioScreen.retry")} onPress={() => void build(lastAttempt)} style={styles.retryPill}>
        <Ionicons name="refresh" size={14} color={ACCENT} />
        <Text style={styles.retryPillText}>{t("studioScreen.retry")}</Text>
      </PressableScale> : null}
    </Animated.View> : null}

    <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t("studioScreen.yourApps")}</Text>
    {apps && apps.length >= 4 ? <TextInput
      value={search}
      onChangeText={setSearch}
      placeholder={t("studioScreen.searchApps")}
      placeholderTextColor={colors.faint}
      style={[styles.searchInput, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.05)" : colors.paper }]}
    /> : null}
    {apps === null ? <ActivityIndicator color={ACCENT} /> : apps.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>{t("studioScreen.nothingYetBuildYour")}</Text> : filteredApps.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>{t("studioScreen.noSearchMatches")}</Text> : null}
    <View style={styles.grid}>
      {filteredApps.map((app, index) => <Animated.View key={app.id} entering={FadeInDown.delay(Math.min(index, 8) * 35).duration(220)} style={styles.tileWrap}>
        <PressableScale accessibilityRole="button" accessibilityLabel={app.name} pressedScale={0.96} onPress={() => { playUi("open"); onOpen(app.id); }} onLongPress={() => remove(app)} style={[styles.tile, { borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.05)" : colors.paper }]}>
          <Text style={styles.tileEmoji}>{app.emoji}</Text>
          <Text numberOfLines={2} style={[styles.tileName, { color: colors.ink }]}>{app.name}</Text>
          <Text numberOfLines={1} style={[styles.tileMeta, { color: colors.muted }]}>v{app.version} · {formatBytes(app.bytes)}{app.origin === "remix" ? t("studioScreen.remix") : ""}</Text>
        </PressableScale>
      </Animated.View>)}
    </View>
    {library ? <StudioLibrarySection scroller={scroller} focus={libraryFocus} onHandled={onLibraryFocusHandled}>{library}</StudioLibrarySection> : null}
    </KeyboardAwareScrollView>
  </KeyboardAvoidingView>;
}

function StudioAppView({ appId, cookie, onBack, onOpenConversation }: { appId: string; cookie: string; onBack: () => void; onOpenConversation: (conversation: Conversation) => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const offline = useConnectivity() === "offline";
  const abortRef = useRef<AbortController | null>(null);
  const [meta, setMeta] = useState<StudioAppMeta | null>(null);
  const [version, setVersion] = useState<StudioVersion | null>(null);
  const [chats, setChats] = useState<StudioChat[]>([]);
  const [missing, setMissing] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [appError, setAppError] = useState<string | null>(null);
  const [panel, setPanel] = useState<"chat" | "min">("chat");
  const [sheet, setSheet] = useState<"versions" | "settings" | "share" | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const scroller = useRef<{ scrollToEnd: (options?: { animated?: boolean }) => void } | null>(null);

  const load = useCallback(async () => {
    const next = await studioStore.getApp(appId);
    if (!next) { setMissing(true); return; }
    setMeta(next);
    const [current, list] = await Promise.all([studioStore.loadVersion(appId, next.version), studioStore.listChats(appId)]);
    setVersion((old) => old && current && old.n === current.n ? old : current);
    setChats(list);
  }, [appId]);

  useEffect(() => {
    void load();
    return studioStore.subscribe(() => void load());
  }, [load]);

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  const activeChat = chats.find((chat) => chat.id === meta?.activeChatId) ?? chats[chats.length - 1] ?? null;
  const permissionsKey = JSON.stringify(meta?.permissions ?? {});
  const data = useMemo<StudioRunnerData>(() => ({
    fs: nativeStudioFs,
    kvRead: () => studioStore.kvRead(appId),
    kvWrite: (value) => studioStore.kvWrite(appId, value),
    permissions: meta?.permissions ?? {},
    grant: async (capability) => { await studioStore.setPermission(appId, capability, true); },
  }), [appId, permissionsKey]);

  const keyboardHeight = useKeyboardState((state) => state.height);
  const keyboardUp = keyboardHeight > 0;
  useEffect(() => { setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 60); }, [activeChat?.messages.length]);
  useEffect(() => {
    if (!keyboardUp) return;
    const timer = setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 120);
    return () => clearTimeout(timer);
  }, [keyboardUp, keyboardHeight]);

  async function send(text = prompt) {
    const request = text.trim();
    if (!meta || !version || request.length < 2 || busy || offline) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setPrompt("");
    setAppError(null);
    setLastFailedPrompt(null);
    let chat = activeChat;
    try {
      if (!chat) chat = await studioStore.createChat(appId);
      const history = chat.messages.filter((message) => !message.error).slice(-12).map((message) => ({ role: message.role, text: message.text.slice(0, 2000) }));
      await studioStore.appendMessage(appId, chat.id, { role: "user", text: request });
      const result = await api.studioGenerate({ prompt: request, name: meta.name, files: version.files, history }, cookie, controller.signal);
      const applied = applyStudioEdit(version.files, result.edit);
      if (!applied.ok) throw new Error(applied.error);
      const saved = await studioStore.addVersion(appId, {
        files: applied.files, prompt: request, reply: result.reply, chatId: chat.id,
        name: result.name, emoji: result.emoji, description: result.description,
      });
      await studioStore.appendMessage(appId, chat.id, { role: "assistant", text: result.notice ? result.reply + " " + result.notice : result.reply, version: saved.n });
      setVersion(saved);
      playUi("open");
    } catch (cause) {
      if (isAbortError(cause)) {
        setPrompt(request);
      } else {
        setLastFailedPrompt(request);
        if (chat) await studioStore.appendMessage(appId, chat.id, { role: "assistant", text: errorText(cause, t("studioScreen.editFailed")), error: true }).catch(() => undefined);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
    }
  }

  async function newChat() {
    await studioStore.createChat(appId);
    setPanel("chat");
  }

  if (missing) return <View style={styles.center}><Text style={{ color: colors.muted }}>{t("studioScreen.thisAppWasDeleted")}</Text><SmallButton icon={dirIcon("arrow-back")} label={t("studioScreen.backToStudio")} onPress={onBack} /></View>;
  if (!meta || !version) return <View style={styles.center}><ActivityIndicator color={ACCENT} /></View>;

  const messages = activeChat?.messages ?? [];

  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={insets.top + 58}>
    <View style={[styles.appBar, { borderColor: colors.line }]}>
      <IconButton icon={dirIcon("chevron-back")} label={t("studioScreen.allApps")} onPress={onBack} />
      <Text style={styles.appEmoji}>{meta.emoji}</Text>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={[styles.appName, { color: colors.ink }]}>{meta.name}</Text>
        <Text numberOfLines={1} style={[styles.tileMeta, { color: colors.muted }]}>v{meta.version} · {formatBytes(meta.bytes)}{meta.remixOf ? t("studioScreen.remixOf", { name: meta.remixOf }) : ""}</Text>
      </View>
      <IconButton icon="refresh" label={t("studioScreen.reloadApp")} onPress={() => { setAppError(null); setReloadKey((n) => n + 1); }} />
      <IconButton icon="git-branch-outline" label={t("studioScreen.versions")} onPress={() => setSheet("versions")} />
      <IconButton icon="paper-plane-outline" label={t("miniAppCard.shareToAChat")} onPress={() => setSheet("share")} />
      <IconButton icon="settings-outline" label={t("studioScreen.appSettings")} onPress={() => setSheet("settings")} />
    </View>

    <StudioRunner appId={appId} name={meta.name} version={version.n} files={version.files} data={data} reloadKey={reloadKey} onLog={(log) => setAppError(log.message)} style={{ flex: 1, minHeight: 0 }} />

    {appError ? <Animated.View entering={FadeIn.duration(160)} style={styles.appError}>
      <Ionicons name="bug-outline" size={15} color="#FB7185" />
      <Text numberOfLines={2} style={styles.appErrorText}>{appError}</Text>
      <Pressable accessibilityRole="button" onPress={() => void send("Fix this error: " + appError)} disabled={busy || offline} style={(busy || offline) ? { opacity: 0.45 } : undefined}><Text style={styles.fixText}>{t("studioScreen.askSophiaToFix")}</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t("alertToastUi.dismiss")} onPress={() => setAppError(null)}><Ionicons name="close" size={15} color={colors.muted} /></Pressable>
    </Animated.View> : null}

    <View style={[styles.panel, { borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper, paddingBottom: Math.max(insets.bottom, 10) }]}>
      <View style={styles.chatTabs}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: "center" }} style={{ flex: 1 }}>
          {chats.map((chat) => <PressableScale key={chat.id} accessibilityRole="tab" accessibilityState={{ selected: chat.id === activeChat?.id }} pressedScale={0.94} onPress={() => { void studioStore.setActiveChat(appId, chat.id); setPanel("chat"); }}
            onLongPress={() => chats.length > 1 && Alert.alert(t("app.deleteThisChat"), t("studioScreen.theAppAndIts"), [{ text: t("app.cancel"), style: "cancel" }, { text: t("knowledgeScreen.delete"), style: "destructive", onPress: () => void studioStore.deleteChat(appId, chat.id) }])}
            style={[styles.chatTab, { borderColor: chat.id === activeChat?.id ? ACCENT : colors.line, backgroundColor: chat.id === activeChat?.id ? "rgba(103,232,249,0.14)" : "transparent" }]}>
            <Text numberOfLines={1} style={[styles.chatTabText, { color: chat.id === activeChat?.id ? ACCENT : colors.muted }]}>{chat.title}</Text>
          </PressableScale>)}
          <PressableScale accessibilityRole="button" accessibilityLabel={t("sophiaHistoryDrawer.newChat")} pressedScale={0.9} onPress={() => void newChat()} style={[styles.chatTab, { borderColor: colors.line }]}>
            <Ionicons name="add" size={14} color={colors.muted} />
          </PressableScale>
        </ScrollView>
        <IconButton icon={panel === "chat" ? "chevron-down" : "chevron-up"} label={panel === "chat" ? t("studioScreen.hideChat") : t("studioScreen.showChat")} onPress={() => setPanel(panel === "chat" ? "min" : "chat")} />
      </View>
      {offline ? <Text style={[styles.hint, { color: colors.muted }]}>{t("studioScreen.offlineEditBanner")}</Text> : null}
      {panel === "chat" ? <ScrollView ref={scroller as never} style={[styles.messages, keyboardUp && styles.messagesKeyboard]} contentContainerStyle={{ gap: 6, paddingVertical: 4 }} keyboardShouldPersistTaps="handled">
        {messages.length === 0 ? <Text style={[styles.hint, { color: colors.muted }]}>{t("studioScreen.newChatAskFor")}</Text> : null}
        {messages.map((message, idx) => {
          const isLastError = Boolean(message.error) && idx === messages.length - 1 && Boolean(lastFailedPrompt);
          return <View key={message.id} style={[styles.bubble, message.role === "user" ? [styles.mine, { backgroundColor: colors.purple }] : { backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.07)" : colors.lilac }]}>
            <CollapsibleText text={message.text} style={[styles.bubbleText, { color: message.role === "user" ? "#FFFFFF" : message.error ? "#FB7185" : colors.ink }]} toggleColor={message.role === "user" ? "#FFFFFF" : ACCENT} />
            {message.version ? <Text style={[styles.bubbleMeta, { color: colors.muted }]}>{t("studioScreen.version")}{" "}{message.version}</Text> : null}
            {isLastError && !offline && !busy ? <Pressable accessibilityRole="button" onPress={() => void send(lastFailedPrompt!)} style={styles.inlineRetry}>
              <Ionicons name="refresh" size={13} color={ACCENT} />
              <Text style={styles.fixText}>{t("studioScreen.retry")}</Text>
            </Pressable> : null}
          </View>;
        })}
        {busy ? <View style={[styles.bubble, { backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.07)" : colors.lilac, flexDirection: "row", gap: 8, alignItems: "center" }]}>
          <ActivityIndicator size="small" color={ACCENT} />
          <Text style={[styles.bubbleText, { color: colors.muted }]}>{t("studioScreen.sophiaIsWorkingOn")}</Text>
          <Pressable accessibilityRole="button" onPress={() => abortRef.current?.abort()} style={{ marginStart: 6 }}>
            <Text style={styles.fixText}>{t("app.cancel")}</Text>
          </Pressable>
        </View> : null}
      </ScrollView> : null}
      <View style={styles.inputRow}>
        <TextInput value={prompt} onChangeText={setPrompt} editable={!busy && !offline} placeholder={t("studioScreen.tellSophiaWhatTo")} placeholderTextColor={colors.faint} multiline maxLength={2000}
          style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.05)" : colors.bg }]} />
        <PressableScale accessibilityRole="button" accessibilityLabel={t("miniAppCard.send")} haptic disabled={busy || offline || prompt.trim().length < 2} onPress={() => void send()} style={[styles.send, (busy || offline || prompt.trim().length < 2) && { opacity: 0.45 }]}>
          <Ionicons name="arrow-up" size={18} color="#061018" />
        </PressableScale>
      </View>
    </View>

    <VersionsSheet open={sheet === "versions"} appId={appId} current={meta.version} onClose={() => setSheet(null)} />
    <SettingsSheet open={sheet === "settings"} meta={meta} onClose={() => setSheet(null)} onDeleted={() => { setSheet(null); onBack(); }} onDataCleared={() => setReloadKey((n) => n + 1)} />
    <StudioShareSheet open={sheet === "share"} cookie={cookie} meta={meta} files={version.files} onClose={() => setSheet(null)} onShared={(conversation) => { setSheet(null); onOpenConversation(conversation); }} />
  </KeyboardAvoidingView>;
}

function VersionsSheet({ open, appId, current, onClose }: { open: boolean; appId: string; current: number; onClose: () => void }) {
  const colors = useColors();
  const [versions, setVersions] = useState<StudioVersionSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setVersions(null);
    void studioStore.listVersions(appId).then(setVersions, () => setVersions([]));
  }, [open, appId, current]);
  return <BottomSheet open={open} title={t("studioScreen.versionHistory")} onClose={onClose}>
    {!versions ? <ActivityIndicator color={ACCENT} /> : <FlatList
      data={versions}
      keyExtractor={(item) => String(item.n)}
      renderItem={({ item }) => <View style={[styles.versionRow, { borderColor: item.n === current ? ACCENT : colors.line }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.tileName, { color: colors.ink }]}>v{item.n}{item.n === current ? t("studioScreen.current") : ""}{item.restoredFrom ? t("studioScreen.restoredFrom", { n: item.restoredFrom }) : ""}</Text>
          <Text numberOfLines={2} style={[styles.tileMeta, { color: colors.muted }]}>{item.prompt}</Text>
          <Text style={[styles.tileMeta, { color: colors.muted }]}>
            {new Date(item.createdAt).toLocaleString()} · {formatBytes(item.bytes)} · {"+" + item.diff.added.length + " ~" + item.diff.changed.length + " −" + item.diff.removed.length} · Δ {formatBytes(item.diff.changedBytes)}
          </Text>
        </View>
        {item.n !== current ? <SmallButton icon="arrow-undo" label={t("studioScreen.restore")} disabled={busy} onPress={() => {
          setBusy(true);
          void studioStore.restoreVersion(appId, item.n).then(() => { playUi("page"); onClose(); }, (cause: unknown) => Alert.alert(t("studioScreen.couldnTRestore"), errorText(cause, t("studioScreen.tryAgain")))).finally(() => setBusy(false));
        }} /> : null}
      </View>}
    />}
  </BottomSheet>;
}

function SettingsSheet({ open, meta, onClose, onDeleted, onDataCleared }: { open: boolean; meta: StudioAppMeta; onClose: () => void; onDeleted: () => void; onDataCleared: () => void }) {
  const colors = useColors();
  const [size, setSize] = useState<{ bundle: number; history: number; data: number; total: number } | null>(null);
  const [name, setName] = useState(meta.name);
  const [savedNotice, setSavedNotice] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName(meta.name);
    setSavedNotice(false);
    void studioStore.appSize(meta.id).then(setSize, () => setSize(null));
  }, [open, meta.id, meta.name]);
  const canRename = name.trim().length > 0 && name.trim() !== meta.name;
  return <BottomSheet open={open} title={t("studioScreen.appSettings")} onClose={onClose}>
    <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ gap: 12 }} keyboardShouldPersistTaps="handled">
      <View style={styles.inputRow}>
        <TextInput value={name} onChangeText={(v) => { setName(v); setSavedNotice(false); }} maxLength={60} style={[styles.input, { color: colors.ink, borderColor: colors.line }]} />
        <SmallButton icon="checkmark" label={savedNotice ? t("studioScreen.renamed") : t("studioScreen.rename")} disabled={!canRename} onPress={() => {
          void studioStore.renameApp(meta.id, name).then(() => setSavedNotice(true));
        }} />
      </View>
      <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t("studioScreen.storage")}</Text>
      <Text style={[styles.tileMeta, { color: colors.muted }]}>{size ? t("studioScreen.storageSummary", { bundle: formatBytes(size.bundle), history: formatBytes(size.history), data: formatBytes(size.data), total: formatBytes(size.total) }) : t("studioScreen.measuring")}</Text>
      <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t("studioScreen.permissions")}</Text>
      {STUDIO_PROMPTED_CAPABILITIES.map((capability) => {
        const capLabel = t(CAPABILITY_KEY[capability]);
        return <View key={capability} style={styles.permRow}>
          <Text style={[styles.tileName, { color: colors.ink, flex: 1 }]}>{capLabel}</Text>
          <Switch value={meta.permissions[capability] === "granted"} onValueChange={(value) => {
            if (value) Alert.alert(t("studioScreen.allowFromInsideThe"), t("studioScreen.allowNextTime", { capability: capLabel.toLowerCase() }));
            else void studioStore.setPermission(meta.id, capability, false);
          }} />
        </View>;
      })}
      <Text style={[styles.tileMeta, { color: colors.muted }]}>{STUDIO_CAPABILITIES.filter((cap) => !STUDIO_PROMPTED_CAPABILITIES.includes(cap)).map((cap) => t(CAPABILITY_KEY[cap])).join(", ")}{" "}{t("studioScreen.areAlwaysPrivateTo")}</Text>
      <View style={styles.row}>
        <SmallButton icon="trash-bin-outline" label={t("studioScreen.clearSavedData")} onPress={() => Alert.alert(t("studioScreen.clearDataTitle", { name: meta.name }), t("studioScreen.everythingTheAppSaved"), [{ text: t("app.cancel"), style: "cancel" }, { text: t("dateTimePicker.clear"), style: "destructive", onPress: () => void nativeStudioFs.remove(studioDataDir(meta.id)).then(() => { onDataCleared(); onClose(); }) }])} />
        <SmallButton icon="trash" label={t("studioScreen.deleteApp")} danger onPress={() => Alert.alert(t("studioScreen.deleteTitle", { name: meta.name }), t("studioScreen.itsVersionsChatsAnd2"), [{ text: t("app.cancel"), style: "cancel" }, { text: t("knowledgeScreen.delete"), style: "destructive", onPress: () => void studioStore.deleteApp(meta.id).then(onDeleted) }])} />
      </View>
    </KeyboardAwareScrollView>
  </BottomSheet>;
}

/** Choose a chat; the app is encrypted, uploaded as an attachment and sent when the chat opens. */
function StudioShareSheet({ open, cookie, meta, files, onClose, onShared }: { open: boolean; cookie: string; meta: StudioAppMeta; files: StudioFiles; onClose: () => void; onShared: (conversation: Conversation) => void }) {
  const colors = useColors();
  const offline = useConnectivity() === "offline";
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (!open || offline) return;
    setConversations(null);
    void api.conversations(cookie).then((result) => setConversations(result.conversations)).catch(() => setConversations([]));
  }, [open, cookie, offline]);
  const label = (conversation: Conversation) => conversation.type === "GROUP" ? conversation.title?.trim() || t("studioScreen.groupFallback") : conversation.peer?.displayName?.trim() || conversation.peer?.username || t("studioScreen.chatFallback");
  function share(conversation: Conversation) {
    if (offline) return;
    const go = () => {
      setSending(true);
      nativeStudioSharePlaintext(conversation.id, { id: meta.id, name: meta.name, emoji: meta.emoji, description: meta.description, version: meta.version, files })
        .then((plaintext) => { queueLivingShare(conversation.id, plaintext); onShared(conversation); }, (cause: unknown) => Alert.alert(t("studioScreen.couldnTShareThe"), errorText(cause, t("studioScreen.tryAgain"))))
        .finally(() => setSending(false));
    };
    if (meta.bytes > STUDIO_SHARE_WARN_BYTES) Alert.alert(t("studioScreen.shareALargeApp"), t("studioScreen.shareLargeBody", { name: meta.name, size: formatBytes(meta.bytes) }), [{ text: t("app.cancel"), style: "cancel" }, { text: t("contactQrUi.share"), onPress: go }]);
    else go();
  }
  return <BottomSheet open={open} title={t("studioScreen.shareTitle", { emoji: meta.emoji, name: meta.name })} onClose={onClose}>
    <Text style={[styles.tileMeta, { color: colors.muted }]}>{t("studioScreen.sendsTheCurrentVersion")}{formatBytes(meta.bytes)}{t("studioScreen.endToEndEncrypted")}</Text>
    {offline ? <Text style={[styles.hint, { color: colors.muted }]}>{t("studioScreen.offlineShareBanner")}</Text> : !conversations || sending ? <ActivityIndicator color={ACCENT} /> : <FlatList
      data={conversations}
      keyExtractor={(item) => item.id}
      ListEmptyComponent={<Text style={{ color: colors.muted }}>{t("livingStudio.noChatsYet")}</Text>}
      renderItem={({ item }) => <PressableScale accessibilityRole="button" accessibilityLabel={t("studioScreen.shareTo", { name: label(item) })} onPress={() => share(item)} style={[styles.versionRow, { borderColor: colors.line }]}>
        <Ionicons name={item.type === "GROUP" ? "people" : "person"} size={16} color={ACCENT} />
        <Text style={[styles.tileName, { color: colors.ink, flex: 1 }]}>{label(item)}</Text>
        <Ionicons name="send" size={15} color={colors.muted} />
      </PressableScale>}
    />}
  </BottomSheet>;
}

export function BottomSheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={insets.top}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} accessibilityLabel={t("app.close")} />
      <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper, paddingBottom: Math.max(insets.bottom, 16) }]}>
        <View style={styles.sheetHead}>
          <Text style={[styles.sectionTitle, { color: colors.ink, flex: 1, marginTop: 0 }]}>{title}</Text>
          <IconButton icon="close" label={t("app.close")} onPress={onClose} />
        </View>
        {children}
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

function IconButton({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  const colors = useColors();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={6} onPress={onPress} style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.6 }]}>
    <Ionicons name={icon} size={19} color={colors.ink} />
  </Pressable>;
}

function SmallButton({ icon, label, onPress, disabled, danger }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean; danger?: boolean }) {
  const colors = useColors();
  return <PressableScale accessibilityRole="button" accessibilityLabel={label} pressedScale={0.93} disabled={disabled} onPress={onPress} style={[styles.small, { backgroundColor: danger ? "rgba(251,113,133,0.16)" : colors.lilac }, disabled && { opacity: 0.5 }]}>
    <Ionicons name={icon} size={15} color={danger ? "#FB7185" : colors.ink} />
    <Text style={[styles.smallText, { color: danger ? "#FB7185" : colors.ink }]}>{label}</Text>
  </PressableScale>;
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 14, paddingBottom: 60 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  offlineBanner: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9 },
  offlineText: { flex: 1, fontSize: 12, lineHeight: 17 },
  hero: { borderRadius: 26, borderWidth: 1, borderColor: "rgba(103,232,249,0.4)", padding: 16, gap: 12, shadowColor: ACCENT, shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 0 }, elevation: 6 },
  heroHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  heroTitle: { fontSize: 24, fontWeight: "800" },
  heroCopy: { fontSize: 13, lineHeight: 19 },
  prompt: { minHeight: 80, borderWidth: 1, borderRadius: 16, padding: 12, fontSize: 15, textAlignVertical: "top" },
  buildRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  build: { minHeight: 46, borderRadius: 16, backgroundColor: ACCENT, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 14 },
  buildText: { color: "#061018", fontWeight: "800", fontSize: 15 },
  cancelBtn: { minHeight: 46, borderRadius: 16, borderWidth: 1, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  cancelText: { fontWeight: "700", fontSize: 14 },
  idea: { borderRadius: 999, paddingHorizontal: 12, minHeight: 34, justifyContent: "center" },
  ideaText: { fontSize: 12, fontWeight: "600" },
  errorCard: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 8, backgroundColor: "rgba(251,113,133,0.08)" },
  error: { color: "#FB7185", fontSize: 13, lineHeight: 18 },
  retryPill: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, minHeight: 30, borderRadius: 999, backgroundColor: "rgba(103,232,249,0.14)" },
  retryPillText: { color: ACCENT, fontWeight: "700", fontSize: 12 },
  inlineRetry: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 6 },
  sectionTitle: { fontSize: 16, fontWeight: "800", marginTop: 4 },
  searchInput: { minHeight: 40, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, fontSize: 14 },
  empty: { fontSize: 13, paddingVertical: 12 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  tileWrap: { width: "48%" },
  tile: { borderWidth: 1, borderRadius: 20, padding: 14, gap: 6, minHeight: 112 },
  tileEmoji: { fontSize: 28 },
  tileName: { fontSize: 14, fontWeight: "700" },
  tileMeta: { fontSize: 11 },
  appBar: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  appEmoji: { fontSize: 20 },
  appName: { fontSize: 15, fontWeight: "800" },
  iconBtn: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  appError: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "rgba(251,113,133,0.15)" },
  appErrorText: { flex: 1, color: "#FB7185", fontSize: 12 },
  fixText: { color: ACCENT, fontWeight: "800", fontSize: 12 },
  panel: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingTop: 6, paddingBottom: 10, gap: 6, flexShrink: 1 },
  chatTabs: { flexDirection: "row", alignItems: "center", gap: 4 },
  chatTab: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, minHeight: 28, maxWidth: 160, alignItems: "center", justifyContent: "center" },
  chatTabText: { fontSize: 12, fontWeight: "700" },
  messages: { maxHeight: 210, flexShrink: 1 },
  messagesKeyboard: { maxHeight: 130 },
  hint: { fontSize: 12, paddingVertical: 6 },
  bubble: { borderRadius: 14, paddingHorizontal: 11, paddingVertical: 8, maxWidth: "88%", alignSelf: "flex-start" },
  mine: { alignSelf: "flex-end" },
  bubbleText: { fontSize: 14, lineHeight: 19 },
  bubbleMeta: { fontSize: 10, marginTop: 3, fontWeight: "700" },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: { flex: 1, minHeight: 42, maxHeight: 110, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  send: { width: 42, height: 42, borderRadius: 21, backgroundColor: ACCENT, alignItems: "center", justifyContent: "center" },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "78%", borderTopStartRadius: 24, borderTopEndRadius: 24, padding: 16, paddingBottom: 30, gap: 10 },
  sheetHead: { flexDirection: "row", alignItems: "center" },
  versionRow: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 14, padding: 10, marginBottom: 8 },
  permRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 },
  row: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  small: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 12, paddingHorizontal: 12, minHeight: 38 },
  smallText: { fontSize: 13, fontWeight: "700" },
});
