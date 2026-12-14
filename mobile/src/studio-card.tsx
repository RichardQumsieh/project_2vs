import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { isSketch3dFiles, isSketch3dShare, type StudioBundle, type StudioShareRef } from "../../frontend/lib/studio/spec";
import { PressableScale } from "./motion";
import { SketchHint, SketchPreview, SketchStill } from "./sketch-preview";
import { isSketchLive, markSketchStatic, registerSketchCard, rememberSketchSnapshot, sketchSnapshot, subscribeSketchSlots } from "./sketch-slots";
import { studioStore } from "./studio-fs-native";
import { requestOpenStudio } from "./studio-nav";
import { BottomSheet } from "./studio-screen";
import { formatBytes, memoryStudioFs, type StudioAppMeta, type StudioPermissions } from "./studio-store";
import { nativeLoadStudioShare, nativeStudioSharePlaintext } from "./studio-transfer-native";
import { StudioRunner, type StudioRunnerData } from "./studio-webview";
import { useViewerChrome } from "./viewer-chrome";
import { sketchPreviewSize } from "./bubble-fit";
import { useColors } from "./theme";
import { t, dirIcon } from "./i18n";

const ACCENT = "#67E8F9";

/** Save a received app into your own Studio as a remix and open it there. */
export async function remixStudioBundle(bundle: StudioBundle) {
  const created = await studioStore.createApp({
    name: bundle.name, emoji: bundle.emoji, description: bundle.description, files: bundle.files, origin: "remix", remixOf: bundle.name,
    prompt: "Remix of " + bundle.name, firstMessage: "Remix “" + bundle.name + "” (v" + bundle.version + ") from a chat",
    reply: "This is your own copy of " + bundle.name + ". Tell me what to change and I'll make a new version.",
  });
  requestOpenStudio(created.meta.id);
  return created.meta;
}

/**
 * A Studio app shared in a chat. Opening runs it in a throwaway sandbox: nothing it saves is kept,
 * and its permissions last only until you close it. Remix copies it into your own Studio.
 */
export function StudioShareCard({ conversationId, shareRef, fromMe, width, messageId }: { conversationId: string; shareRef: StudioShareRef; fromMe: boolean; width: number; messageId?: string }) {
  if (isSketch3dShare(shareRef)) return <SketchShareCard conversationId={conversationId} shareRef={shareRef} fromMe={fromMe} width={width} messageId={messageId} />;
  return <PlainStudioShareCard conversationId={conversationId} shareRef={shareRef} fromMe={fromMe} width={width} />;
}

/**
 * A Sketch → 3D card: the model itself sits on the bubble (no background), turns with a finger and
 * drifts around when idle. Only cards on screen, at most a few at a time, run a live WebGL view; the
 * rest show the last snapshot. Tap the model (or Open) for the full-size viewer.
 */
function SketchShareCard({ conversationId, shareRef, fromMe, width, messageId }: { conversationId: string; shareRef: StudioShareRef; fromMe: boolean; width: number; messageId?: string }) {
  const colors = useColors();
  const slotId = messageId ?? null;
  const key = shareRef.file.id;
  const live = useSyncExternalStore(subscribeSketchSlots, () => (slotId ? isSketchLive(slotId) : false));
  useEffect(() => (slotId ? registerSketchCard(slotId) : undefined), [slotId]);
  const [bundle, setBundle] = useState<StudioBundle | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const [error, setError] = useState("");
  const [running, setRunning] = useState<StudioBundle | null>(null);
  const [ready, setReady] = useState(false);
  const [snapshot, setSnapshot] = useState<string | null>(() => sketchSnapshot(key));

  useEffect(() => {
    if (!live || bundle) return;
    let alive = true;
    nativeLoadStudioShare(conversationId, shareRef).then((loaded) => {
      if (!alive) return;
      if (isSketch3dFiles(loaded.files)) setBundle(loaded);
      else if (slotId) markSketchStatic(slotId);
    }, () => { if (alive && slotId) markSketchStatic(slotId); });
    return () => { alive = false; };
  }, [live, bundle, conversationId, shareRef, slotId]);
  useEffect(() => { if (!live) { setReady(false); setSnapshot(sketchSnapshot(key)); } }, [live, key]);

  function load(then: (bundle: StudioBundle) => void) {
    if (bundle) { then(bundle); return; }
    setState("loading");
    setError("");
    nativeLoadStudioShare(conversationId, shareRef).then((loaded) => { setState("idle"); then(loaded); }, (cause: unknown) => {
      setError(cause instanceof Error ? cause.message : t("studioCard.couldnTOpenThis"));
      setState("failed");
    });
  }
  function remix(next: StudioBundle) {
    void remixStudioBundle(next).catch((cause: unknown) => Alert.alert(t("studioCard.couldnTRemix"), cause instanceof Error ? cause.message : t("groupPlanUi.tryAgain")));
  }
  // Square, as large as the card allows (at most 236), so it always stays inside the card.
  const size = sketchPreviewSize(width);
  const open = () => load(setRunning);
  const showLive = live && bundle !== null;
  return <View style={[styles.card, styles.sketchCard, { width, borderColor: colors.line }]}>
    <View style={styles.head}>
      <Text style={styles.emoji}>{shareRef.emoji}</Text>
      <View style={styles.headText}>
        <Text numberOfLines={1} style={[styles.name, { color: fromMe ? "#FFFFFF" : colors.ink }]}>{shareRef.name}</Text>
        {shareRef.description ? <Text numberOfLines={2} style={[styles.desc, { color: fromMe ? "#E8DFF8" : colors.muted }]}>{shareRef.description}</Text> : null}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={"Enlarge " + shareRef.name} hitSlop={8} onPress={open} style={styles.expand}>
        <Ionicons name="expand-outline" size={18} color={fromMe ? "#FFFFFF" : colors.muted} />
      </Pressable>
    </View>
    <View style={{ width: size, height: size, alignSelf: "center" }}>
      {!(showLive && ready) ? <View style={StyleSheet.absoluteFill}><SketchStill size={size} snapshot={snapshot} emoji={shareRef.emoji} onOpen={open} label={"Open " + shareRef.name + " full size"} /></View> : null}
      {showLive && bundle ? <SketchPreview
        files={bundle.files} appId={bundle.id + "-" + key.slice(0, 8)} name={bundle.name} version={bundle.version} size={size} paused={Boolean(running)}
        onOpen={open}
        onReady={() => setReady(true)}
        onSnapshot={(url) => { rememberSketchSnapshot(key, url); setSnapshot(url); }}
        onStatic={() => { if (slotId) markSketchStatic(slotId); setReady(false); setBundle(null); }}
      /> : null}
    </View>
    <SketchHint color={fromMe ? "#E8DFF8" : colors.muted} />
    {state === "failed" ? <Text style={[styles.error, { color: colors.red }]}>{error}</Text> : null}
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel={"Open " + shareRef.name} disabled={state === "loading"} onPress={open} style={({ pressed }) => [styles.open, { backgroundColor: colors.purple }, pressed && { opacity: 0.8 }]}>
        {state === "loading" ? <ActivityIndicator color="#FFFFFF" /> : <Text numberOfLines={1} style={styles.openText}>{t("chatInfo.open")}</Text>}
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={"Remix " + shareRef.name} disabled={state === "loading"} onPress={() => load(remix)} style={({ pressed }) => [styles.open, styles.remix, pressed && { opacity: 0.8 }]}>
        <Ionicons name="color-wand" size={15} color="#061018" />
        <Text numberOfLines={1} style={[styles.openText, styles.shrinkText, { color: "#061018" }]}>{t("studioCard.remix")}</Text>
      </Pressable>
    </View>
    <StudioPreviewModal bundle={running} onClose={() => setRunning(null)} onRemix={(next) => { setRunning(null); remix(next); }} />
  </View>;
}

function PlainStudioShareCard({ conversationId, shareRef, fromMe, width }: { conversationId: string; shareRef: StudioShareRef; fromMe: boolean; width: number }) {
  const colors = useColors();
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const [error, setError] = useState("");
  const [running, setRunning] = useState<StudioBundle | null>(null);

  function load(then: (bundle: StudioBundle) => void) {
    setState("loading");
    setError("");
    nativeLoadStudioShare(conversationId, shareRef).then((bundle) => { setState("idle"); then(bundle); }, (cause: unknown) => {
      setError(cause instanceof Error ? cause.message : t("studioCard.couldnTOpenThis"));
      setState("failed");
    });
  }
  function remix(bundle: StudioBundle) {
    void remixStudioBundle(bundle).catch((cause: unknown) => Alert.alert(t("studioCard.couldnTRemix"), cause instanceof Error ? cause.message : t("groupPlanUi.tryAgain")));
  }

  return <View style={[styles.card, { width, borderColor: "rgba(103,232,249,0.45)", backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
    <View style={styles.head}>
      <Text style={styles.emoji}>{shareRef.emoji}</Text>
      <View style={styles.headText}>
        <Text numberOfLines={1} style={[styles.name, { color: colors.ink }]}>{shareRef.name}</Text>
        {shareRef.description ? <Text numberOfLines={2} style={[styles.desc, { color: colors.muted }]}>{shareRef.description}</Text> : null}
      </View>
    </View>
    <View style={styles.meta}>
      <Ionicons name="lock-closed" size={12} color={colors.green} />
      <Text style={[styles.metaText, { color: colors.muted }]}>{t("studioCard.studioAppV")}{shareRef.version} · {formatBytes(shareRef.bytes)}{fromMe ? t("studioCard.sentByYou") : ""}</Text>
    </View>
    {state === "failed" ? <Text style={[styles.error, { color: colors.red }]}>{error}</Text> : null}
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel={"Open " + shareRef.name} disabled={state === "loading"} onPress={() => load(setRunning)} style={({ pressed }) => [styles.open, { backgroundColor: colors.purple }, pressed && { opacity: 0.8 }]}>
        {state === "loading" ? <ActivityIndicator color="#FFFFFF" /> : <Text numberOfLines={1} style={styles.openText}>{t("chatInfo.open")}</Text>}
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={"Remix " + shareRef.name} disabled={state === "loading"} onPress={() => load(remix)} style={({ pressed }) => [styles.open, styles.remix, pressed && { opacity: 0.8 }]}>
        <Ionicons name="color-wand" size={15} color="#061018" />
        <Text numberOfLines={1} style={[styles.openText, styles.shrinkText, { color: "#061018" }]}>{t("studioCard.remix")}</Text>
      </Pressable>
    </View>
    <StudioPreviewModal bundle={running} onClose={() => setRunning(null)} onRemix={(bundle) => { setRunning(null); remix(bundle); }} />
  </View>;
}

function StudioPreviewModal({ bundle, onClose, onRemix }: { bundle: StudioBundle | null; onClose: () => void; onRemix: (bundle: StudioBundle) => void }) {
  const colors = useColors();
  const [permissions, setPermissions] = useState<StudioPermissions>({});
  const data = useMemo<StudioRunnerData>(() => {
    const fs = memoryStudioFs();
    let kv: Record<string, unknown> = {};
    return {
      fs,
      kvRead: async () => ({ ...kv }),
      kvWrite: async (value) => { kv = { ...value }; },
      permissions: {},
      grant: async (capability) => { setPermissions((old) => ({ ...old, [capability]: "granted" })); },
    };
  }, [bundle]);
  const runnerData = useMemo(() => ({ ...data, permissions }), [data, permissions]);
  useEffect(() => { setPermissions({}); }, [bundle]);
  const chrome = useViewerChrome();
  const sketch = Boolean(bundle && isSketch3dFiles(bundle.files));
  // A sketch's scene has no background of its own; the viewer's own backdrop shows behind the model.
  const backdrop = sketch && colors.scheme !== "dark" ? "#1B1740" : colors.bg;
  const dim = sketch && colors.scheme !== "dark";
  const ink = dim ? "#F4F6FB" : colors.ink;
  const muted = dim ? "#B9BFD3" : colors.muted;
  return <Modal visible={Boolean(bundle)} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
    <View style={[styles.modal, { backgroundColor: backdrop, paddingTop: chrome.paddingTop, paddingBottom: chrome.paddingBottom }]}>
      <View style={styles.modalBar}>
        <Text style={styles.emoji}>{bundle?.emoji}</Text>
        <Text numberOfLines={1} style={[styles.name, { color: ink, flex: 1 }]}>{bundle?.name}</Text>
        {bundle ? <PressableScale accessibilityRole="button" accessibilityLabel={t("studioCard.remixIntoMyStudio")} onPress={() => onRemix(bundle)} style={[styles.pill, { backgroundColor: ACCENT }]}>
          <Ionicons name="color-wand" size={14} color="#061018" /><Text style={styles.pillText}>{t("studioCard.remix")}</Text>
        </PressableScale> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} onPress={onClose} hitSlop={8} style={styles.close}><Ionicons name="close" size={22} color={ink} /></Pressable>
      </View>
      <Text style={[styles.metaText, { color: muted, paddingHorizontal: 14, paddingBottom: 6 }]}>{t("studioCard.tryingItOutNothing")}</Text>
      {bundle ? <StudioRunner appId={"preview-" + bundle.id} name={bundle.name} version={bundle.version} files={bundle.files} data={runnerData} transparent={sketch} style={{ flex: 1 }} /> : null}
    </View>
  </Modal>;
}

/** Attach menu: send one of your Studio apps, or jump into Studio to build a new one. */
export function StudioAppPicker({ open, conversationId, onClose, onSend }: { open: boolean; conversationId: string; onClose: () => void; onSend: (plaintext: string) => void }) {
  const colors = useColors();
  const [apps, setApps] = useState<StudioAppMeta[] | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setApps(null);
    void studioStore.listApps().then(setApps, () => setApps([]));
  }, [open]);
  async function send(meta: StudioAppMeta) {
    setSending(meta.id);
    try {
      const version = await studioStore.loadVersion(meta.id, meta.version);
      if (!version) throw new Error("This app's files are missing.");
      onSend(await nativeStudioSharePlaintext(conversationId, { id: meta.id, name: meta.name, emoji: meta.emoji, description: meta.description, version: meta.version, files: version.files }));
      onClose();
    } catch (cause) {
      Alert.alert(t("studioCard.couldnTSendThe"), cause instanceof Error ? cause.message : t("groupPlanUi.tryAgain"));
    } finally {
      setSending(null);
    }
  }
  return <BottomSheet open={open} title={t("studioCard.sendAStudioApp")} onClose={onClose}>
    <PressableScale accessibilityRole="button" accessibilityLabel={t("studioCard.buildANewApp")} onPress={() => { onClose(); requestOpenStudio(null); }} style={[styles.row, { borderColor: ACCENT }]}>
      <Ionicons name="sparkles" size={18} color={ACCENT} />
      <Text style={[styles.name, { color: colors.ink, flex: 1 }]}>{t("studioCard.buildANewApp")}</Text>
      <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.muted} />
    </PressableScale>
    {!apps ? <ActivityIndicator color={ACCENT} /> : <FlatList
      data={apps}
      keyExtractor={(item) => item.id}
      ListEmptyComponent={<Text style={{ color: colors.muted }}>{t("studioCard.youHavenTBuilt")}</Text>}
      renderItem={({ item }) => <PressableScale accessibilityRole="button" accessibilityLabel={"Send " + item.name} disabled={Boolean(sending)} onPress={() => void send(item)} style={[styles.row, { borderColor: colors.line }]}>
        <Text style={styles.emoji}>{item.emoji}</Text>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={[styles.name, { color: colors.ink }]}>{item.name}</Text>
          <Text style={[styles.metaText, { color: colors.muted }]}>v{item.version} · {formatBytes(item.bytes)}</Text>
        </View>
        {sending === item.id ? <ActivityIndicator color={ACCENT} /> : <Ionicons name="send" size={15} color={colors.muted} />}
      </PressableScale>}
    />}
  </BottomSheet>;
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 18, padding: 12, gap: 8, maxWidth: "100%" },
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
  headText: { flex: 1, minWidth: 0 },
  emoji: { fontSize: 26 },
  name: { fontSize: 15, fontWeight: "800" },
  desc: { fontSize: 12, marginTop: 2 },
  meta: { flexDirection: "row", alignItems: "center", gap: 4 },
  metaText: { fontSize: 11, fontWeight: "600" },
  error: { fontSize: 12 },
  actions: { flexDirection: "row", gap: 8 },
  open: { flex: 1, minWidth: 0, minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 6 },
  remix: { backgroundColor: ACCENT },
  sketchCard: { backgroundColor: "transparent" },
  expand: { padding: 6 },
  openText: { color: "#FFFFFF", fontWeight: "800", fontSize: 14, flexShrink: 1 },
  shrinkText: { flexShrink: 1 },
  modal: { flex: 1, paddingTop: 44 },
  modalBar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingBottom: 6 },
  pill: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 999, paddingHorizontal: 12, minHeight: 34 },
  pillText: { color: "#061018", fontWeight: "800", fontSize: 13 },
  close: { padding: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 14, padding: 10, marginBottom: 8 },
});
