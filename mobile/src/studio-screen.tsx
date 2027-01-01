import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView, KeyboardAwareScrollView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeIn, FadeInDown, FadeInUp } from "react-native-reanimated";
import { STUDIO_CAPABILITIES, STUDIO_PROMPTED_CAPABILITIES, applyStudioEdit, type StudioCapability, type StudioFiles } from "../../frontend/lib/studio/spec";
import { api, type Conversation } from "./api";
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
import { t, dirIcon } from "./i18n";
import { CollapsibleText } from "./collapsible-text";
import { StudioLibrarySection } from "./studio-library-section";

const ACCENT = "#67E8F9";

const IDEAS = [
  "A camera mirror to check my hair",
  "A neon snake game with high scores",
  "Voice memo recorder with a live waveform",
  "Bubble level using the motion sensors",
  "Pixel art drawing pad that saves to my gallery",
  "Interval workout timer with sounds",
];

const CAPABILITY_LABEL: Record<StudioCapability, string> = {
  camera: "Camera", microphone: "Microphone", photos: "Photos", storage: "Storage", files: "Files",
  haptics: "Vibration", clipboard: "Clipboard (paste)", sensors: "Motion sensors", network: "Internet",
};

function errorText(cause: unknown, fallback: string) {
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
  const scroller = useRef<React.ComponentRef<typeof KeyboardAwareScrollView>>(null);
  const [apps, setApps] = useState<StudioAppMeta[] | null>(null);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const load = () => void studioStore.listApps().then(setApps, () => setApps([]));
    load();
    return studioStore.subscribe(load);
  }, []);

  async function build(text = prompt) {
    const request = text.trim();
    if (request.length < 2 || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.studioGenerate({ prompt: request }, cookie);
      const files = applyStudioEdit({}, result.edit);
      if (!files.ok) throw new Error(files.error);
      const created = await studioStore.createApp({
        name: result.name, emoji: result.emoji, description: result.description, files: files.files, prompt: request,
        reply: result.notice ? result.reply + " " + result.notice : result.reply, origin: result.source === "model" ? "sophia" : "template",
      });
      markQuest("miniapp");
      playUi("open");
      setPrompt("");
      onOpen(created.meta.id);
    } catch (cause) {
      setError(errorText(cause, "Sophia could not build that. Try again."));
    } finally {
      setBusy(false);
    }
  }

  function remove(app: StudioAppMeta) {
    Alert.alert("Delete " + app.name + "?", t("studioScreen.itsVersionsChatsAnd"), [
      { text: t("app.cancel"), style: "cancel" },
      { text: t("knowledgeScreen.delete"), style: "destructive", onPress: () => void studioStore.deleteApp(app.id) },
    ]);
  }

  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={insets.top + 58}>
    <KeyboardAwareScrollView ref={scroller} bottomOffset={28} contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 72 }]} keyboardShouldPersistTaps="handled">
    <Animated.View entering={FadeInUp.duration(320)} style={[styles.hero, { backgroundColor: colors.scheme === "dark" ? "rgba(14,20,44,0.92)" : colors.paper }]}>
      <View style={styles.heroHead}>
        <Ionicons name="construct" size={20} color={ACCENT} />
        <Text style={[styles.heroTitle, { color: colors.ink }]}>{t("app.livingStudio")}</Text>
      </View>
      <Text style={[styles.heroCopy, { color: colors.muted }]}>{t("studioScreen.describeAnyAppSophia")}</Text>
      <TextInput
        value={prompt}
        onChangeText={setPrompt}
        placeholder={t("studioScreen.aCameraMirrorTo")}
        placeholderTextColor={colors.faint}
        multiline
        maxLength={2000}
        onFocus={() => { setTimeout(() => scroller.current?.scrollTo({ y: 0, animated: true }), 80); }}
        style={[styles.prompt, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.05)" : colors.bg }]}
      />
      <PressableScale accessibilityRole="button" accessibilityLabel={t("studioScreen.buildTheApp")} haptic disabled={busy || prompt.trim().length < 2} onPress={() => void build()} style={[styles.build, (busy || prompt.trim().length < 2) && { opacity: 0.5 }]}>
        {busy ? <ActivityIndicator color="#061018" /> : <Ionicons name="sparkles" size={17} color="#061018" />}
        <Text style={styles.buildText}>{busy ? t("studioScreen.sophiaIsBuildingThis") : t("livingStudio.buildIt")}</Text>
      </PressableScale>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {IDEAS.map((idea) => <PressableScale key={idea} accessibilityRole="button" accessibilityLabel={idea} pressedScale={0.94} disabled={busy} onPress={() => { setPrompt(idea); void build(idea); }} style={[styles.idea, { backgroundColor: colors.lilac }]}>
          <Text style={[styles.ideaText, { color: colors.ink }]}>{idea}</Text>
        </PressableScale>)}
      </ScrollView>
    </Animated.View>
    {error ? <Text style={styles.error}>{error}</Text> : null}

    <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t("studioScreen.yourApps")}</Text>
    {apps === null ? <ActivityIndicator color={ACCENT} /> : apps.length === 0 ? <Text style={[styles.empty, { color: colors.muted }]}>{t("studioScreen.nothingYetBuildYour")}</Text> : null}
    <View style={styles.grid}>
      {(apps ?? []).map((app, index) => <Animated.View key={app.id} entering={FadeInDown.delay(index * 35).duration(220)} style={styles.tileWrap}>
        <PressableScale accessibilityRole="button" accessibilityLabel={"Open " + app.name} onPress={() => onOpen(app.id)} onLongPress={() => remove(app)} style={[styles.tile, { borderColor: colors.line, backgroundColor: colors.paper }]}>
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
  const [meta, setMeta] = useState<StudioAppMeta | null>(null);
  const [version, setVersion] = useState<StudioVersion | null>(null);
  const [chats, setChats] = useState<StudioChat[]>([]);
  const [missing, setMissing] = useState(false);
  const [prompt, setPrompt] = useState("");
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

  const activeChat = chats.find((chat) => chat.id === meta?.activeChatId) ?? chats[chats.length - 1] ?? null;
  const permissionsKey = JSON.stringify(meta?.permissions ?? {});
  const data = useMemo<StudioRunnerData>(() => ({
    fs: nativeStudioFs,
    kvRead: () => studioStore.kvRead(appId),
    kvWrite: (value) => studioStore.kvWrite(appId, value),
    permissions: meta?.permissions ?? {},
    grant: async (capability) => { await studioStore.setPermission(appId, capability, true); },
  }), [appId, permissionsKey]);

  // The keyboard height drives the layout: the screen lifts by exactly that much (see KeyboardAvoidingView below)
  // and the chat panel keeps its latest messages in view above it.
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
    if (!meta || !version || request.length < 2 || busy) return;
    setBusy(true);
    setPrompt("");
    setAppError(null);
    let chat = activeChat;
    try {
      if (!chat) chat = await studioStore.createChat(appId);
      const history = chat.messages.filter((message) => !message.error).slice(-12).map((message) => ({ role: message.role, text: message.text.slice(0, 2000) }));
      await studioStore.appendMessage(appId, chat.id, { role: "user", text: request });
      const result = await api.studioGenerate({ prompt: request, name: meta.name, files: version.files, history }, cookie);
      const applied = applyStudioEdit(version.files, result.edit);
      if (!applied.ok) throw new Error(applied.error);
      const saved = await studioStore.addVersion(appId, { files: applied.files, prompt: request, reply: result.reply, chatId: chat.id, ...(result.mode === "edit" ? {} : { name: result.name, emoji: result.emoji, description: result.description }) });
      await studioStore.appendMessage(appId, chat.id, { role: "assistant", text: result.reply + (result.notice ? " " + result.notice : ""), version: saved.n });
      setVersion(saved);
      playUi("open");
    } catch (cause) {
      if (chat) await studioStore.appendMessage(appId, chat.id, { role: "assistant", text: errorText(cause, "Sophia couldn't change the app. Nothing was changed."), error: true }).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function newChat() {
    await studioStore.createChat(appId);
    setPanel("chat");
  }

  if (missing) return <View style={styles.center}><Text style={{ color: colors.muted }}>{t("studioScreen.thisAppWasDeleted")}</Text><SmallButton icon={dirIcon("arrow-back")} label={t("studioScreen.backToStudio")} onPress={onBack} /></View>;
  if (!meta || !version) return <View style={styles.center}><ActivityIndicator color={ACCENT} /></View>;

  // react-native-keyboard-controller's KeyboardAvoidingView (the app runs edge-to-edge, so React Native's own
  // does nothing on Android). It measures where this screen sits, so no manual offset for the header or tab bar.
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={insets.top + 58}>
    <View style={[styles.appBar, { borderColor: colors.line }]}>
      <IconButton icon={dirIcon("chevron-back")} label={t("studioScreen.allApps")} onPress={onBack} />
      <Text style={styles.appEmoji}>{meta.emoji}</Text>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={[styles.appName, { color: colors.ink }]}>{meta.name}</Text>
        <Text numberOfLines={1} style={[styles.tileMeta, { color: colors.muted }]}>v{meta.version} · {formatBytes(meta.bytes)}{meta.remixOf ? " · remix of " + meta.remixOf : ""}</Text>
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
      <Pressable accessibilityRole="button" onPress={() => void send("Fix this error: " + appError)} disabled={busy}><Text style={styles.fixText}>{t("studioScreen.askSophiaToFix")}</Text></Pressable>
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
      {panel === "chat" ? <ScrollView ref={scroller as never} style={[styles.messages, keyboardUp && styles.messagesKeyboard]} contentContainerStyle={{ gap: 6, paddingVertical: 4 }} keyboardShouldPersistTaps="handled">
        {(activeChat?.messages ?? []).length === 0 ? <Text style={[styles.hint, { color: colors.muted }]}>{t("studioScreen.newChatAskFor")}</Text> : null}
        {(activeChat?.messages ?? []).map((message) => <View key={message.id} style={[styles.bubble, message.role === "user" ? [styles.mine, { backgroundColor: colors.purple }] : { backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.07)" : colors.lilac }]}>
          <CollapsibleText text={message.text} style={[styles.bubbleText, { color: message.role === "user" ? "#FFFFFF" : message.error ? "#FB7185" : colors.ink }]} toggleColor={message.role === "user" ? "#FFFFFF" : ACCENT} />
          {message.version ? <Text style={[styles.bubbleMeta, { color: colors.muted }]}>{t("studioScreen.version")}{" "}{message.version}</Text> : null}
        </View>)}
        {busy ? <View style={[styles.bubble, { backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.07)" : colors.lilac, flexDirection: "row", gap: 8, alignItems: "center" }]}><ActivityIndicator size="small" color={ACCENT} /><Text style={[styles.bubbleText, { color: colors.muted }]}>{t("studioScreen.sophiaIsWorkingOn")}</Text></View> : null}
      </ScrollView> : null}
      <View style={styles.inputRow}>
        <TextInput value={prompt} onChangeText={setPrompt} editable={!busy} placeholder={t("studioScreen.tellSophiaWhatTo")} placeholderTextColor={colors.faint} multiline maxLength={2000}
          style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.05)" : colors.bg }]} onFocus={() => { setPanel("chat"); setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 80); }} />
        <PressableScale accessibilityRole="button" accessibilityLabel={t("avatarRoom.sendToSophia")} haptic disabled={busy || prompt.trim().length < 2} onPress={() => void send()} style={[styles.send, (busy || prompt.trim().length < 2) && { opacity: 0.5 }]}>
          {busy ? <ActivityIndicator color="#061018" size="small" /> : <Ionicons name="arrow-up" size={18} color="#061018" />}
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
          <Text style={[styles.tileName, { color: colors.ink }]}>v{item.n}{item.n === current ? t("studioScreen.current") : ""}{item.restoredFrom ? " · restored from v" + item.restoredFrom : ""}</Text>
          <Text numberOfLines={2} style={[styles.tileMeta, { color: colors.muted }]}>{item.prompt}</Text>
          <Text style={[styles.tileMeta, { color: colors.muted }]}>
            {new Date(item.createdAt).toLocaleString()} · {formatBytes(item.bytes)} · {"+" + item.diff.added.length + " ~" + item.diff.changed.length + " −" + item.diff.removed.length} · Δ {formatBytes(item.diff.changedBytes)}
          </Text>
        </View>
        {item.n !== current ? <SmallButton icon="arrow-undo" label={t("studioScreen.restore")} disabled={busy} onPress={() => {
          setBusy(true);
          void studioStore.restoreVersion(appId, item.n).then(() => { playUi("page"); onClose(); }, (cause: unknown) => Alert.alert(t("studioScreen.couldnTRestore"), errorText(cause, "Try again."))).finally(() => setBusy(false));
        }} /> : null}
      </View>}
    />}
  </BottomSheet>;
}

function SettingsSheet({ open, meta, onClose, onDeleted, onDataCleared }: { open: boolean; meta: StudioAppMeta; onClose: () => void; onDeleted: () => void; onDataCleared: () => void }) {
  const colors = useColors();
  const [size, setSize] = useState<{ bundle: number; history: number; data: number; total: number } | null>(null);
  const [name, setName] = useState(meta.name);
  useEffect(() => {
    if (!open) return;
    setName(meta.name);
    void studioStore.appSize(meta.id).then(setSize, () => setSize(null));
  }, [open, meta.id, meta.name]);
  return <BottomSheet open={open} title={t("studioScreen.appSettings")} onClose={onClose}>
    <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ gap: 12 }} keyboardShouldPersistTaps="handled">
      <View style={styles.inputRow}>
        <TextInput value={name} onChangeText={setName} maxLength={60} style={[styles.input, { color: colors.ink, borderColor: colors.line }]} />
        <SmallButton icon="checkmark" label={t("studioScreen.rename")} onPress={() => void studioStore.renameApp(meta.id, name)} />
      </View>
      <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t("studioScreen.storage")}</Text>
      <Text style={[styles.tileMeta, { color: colors.muted }]}>{size ? "App code " + formatBytes(size.bundle) + " · history " + formatBytes(size.history) + " · saved data " + formatBytes(size.data) + " · total " + formatBytes(size.total) : t("studioScreen.measuring")}</Text>
      <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t("studioScreen.permissions")}</Text>
      {STUDIO_PROMPTED_CAPABILITIES.map((capability) => <View key={capability} style={styles.permRow}>
        <Text style={[styles.tileName, { color: colors.ink, flex: 1 }]}>{CAPABILITY_LABEL[capability]}</Text>
        <Switch value={meta.permissions[capability] === "granted"} onValueChange={(value) => {
          if (value) Alert.alert(t("studioScreen.allowFromInsideThe"), "The app asks you the next time it needs " + CAPABILITY_LABEL[capability].toLowerCase() + ".");
          else void studioStore.setPermission(meta.id, capability, false);
        }} />
      </View>)}
      <Text style={[styles.tileMeta, { color: colors.muted }]}>{STUDIO_CAPABILITIES.filter((cap) => !STUDIO_PROMPTED_CAPABILITIES.includes(cap)).map((cap) => CAPABILITY_LABEL[cap]).join(", ")}{" "}{t("studioScreen.areAlwaysPrivateTo")}</Text>
      <View style={styles.row}>
        <SmallButton icon="trash-bin-outline" label={t("studioScreen.clearSavedData")} onPress={() => Alert.alert("Clear " + meta.name + "'s data?", t("studioScreen.everythingTheAppSaved"), [{ text: t("app.cancel"), style: "cancel" }, { text: t("dateTimePicker.clear"), style: "destructive", onPress: () => void nativeStudioFs.remove(studioDataDir(meta.id)).then(() => { onDataCleared(); onClose(); }) }])} />
        <SmallButton icon="trash" label={t("studioScreen.deleteApp")} danger onPress={() => Alert.alert("Delete " + meta.name + "?", t("studioScreen.itsVersionsChatsAnd2"), [{ text: t("app.cancel"), style: "cancel" }, { text: t("knowledgeScreen.delete"), style: "destructive", onPress: () => void studioStore.deleteApp(meta.id).then(onDeleted) }])} />
      </View>
    </KeyboardAwareScrollView>
  </BottomSheet>;
}

/** Choose a chat; the app is encrypted, uploaded as an attachment and sent when the chat opens. */
function StudioShareSheet({ open, cookie, meta, files, onClose, onShared }: { open: boolean; cookie: string; meta: StudioAppMeta; files: StudioFiles; onClose: () => void; onShared: (conversation: Conversation) => void }) {
  const colors = useColors();
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (!open) return;
    setConversations(null);
    void api.conversations(cookie).then((result) => setConversations(result.conversations)).catch(() => setConversations([]));
  }, [open, cookie]);
  const label = (conversation: Conversation) => conversation.type === "GROUP" ? conversation.title?.trim() || "Group" : conversation.peer?.displayName?.trim() || conversation.peer?.username || "Chat";
  function share(conversation: Conversation) {
    const go = () => {
      setSending(true);
      nativeStudioSharePlaintext(conversation.id, { id: meta.id, name: meta.name, emoji: meta.emoji, description: meta.description, version: meta.version, files })
        .then((plaintext) => { queueLivingShare(conversation.id, plaintext); onShared(conversation); }, (cause: unknown) => Alert.alert(t("studioScreen.couldnTShareThe"), errorText(cause, "Try again.")))
        .finally(() => setSending(false));
    };
    if (meta.bytes > STUDIO_SHARE_WARN_BYTES) Alert.alert(t("studioScreen.shareALargeApp"), meta.name + " is " + formatBytes(meta.bytes) + ". It's encrypted and uploaded, which can take a while on mobile data.", [{ text: t("app.cancel"), style: "cancel" }, { text: t("contactQrUi.share"), onPress: go }]);
    else go();
  }
  return <BottomSheet open={open} title={"Share " + meta.emoji + " " + meta.name} onClose={onClose}>
    <Text style={[styles.tileMeta, { color: colors.muted }]}>{t("studioScreen.sendsTheCurrentVersion")}{formatBytes(meta.bytes)}{t("studioScreen.endToEndEncrypted")}</Text>
    {!conversations || sending ? <ActivityIndicator color={ACCENT} /> : <FlatList
      data={conversations}
      keyExtractor={(item) => item.id}
      ListEmptyComponent={<Text style={{ color: colors.muted }}>{t("livingStudio.noChatsYet")}</Text>}
      renderItem={({ item }) => <PressableScale accessibilityRole="button" accessibilityLabel={"Share to " + label(item)} onPress={() => share(item)} style={[styles.versionRow, { borderColor: colors.line }]}>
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
  hero: { borderRadius: 26, borderWidth: 1, borderColor: "rgba(103,232,249,0.4)", padding: 16, gap: 12, shadowColor: ACCENT, shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 0 }, elevation: 6 },
  heroHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  heroTitle: { fontSize: 24, fontWeight: "800" },
  heroCopy: { fontSize: 13, lineHeight: 19 },
  prompt: { minHeight: 80, borderWidth: 1, borderRadius: 16, padding: 12, fontSize: 15, textAlignVertical: "top" },
  build: { minHeight: 50, borderRadius: 16, backgroundColor: ACCENT, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 12 },
  buildText: { color: "#061018", fontSize: 15, fontWeight: "800" },
  idea: { borderRadius: 999, paddingHorizontal: 12, minHeight: 34, justifyContent: "center" },
  ideaText: { fontSize: 12, fontWeight: "600" },
  error: { color: "#FB7185", fontSize: 13 },
  empty: { fontSize: 13 },
  sectionTitle: { fontSize: 17, fontWeight: "800", marginTop: 4 },
  grid: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -5 },
  tileWrap: { width: "50%", padding: 5 },
  tile: { borderRadius: 18, borderWidth: 1, padding: 12, gap: 4, minHeight: 108 },
  tileEmoji: { fontSize: 28 },
  tileName: { fontSize: 14, fontWeight: "700" },
  tileMeta: { fontSize: 11 },
  appBar: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  appEmoji: { fontSize: 22, marginHorizontal: 2 },
  appName: { fontSize: 15, fontWeight: "800" },
  iconBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center", borderRadius: 18 },
  appError: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "rgba(251,113,133,0.12)" },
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
