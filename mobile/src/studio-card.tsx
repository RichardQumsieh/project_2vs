import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import type { StudioBundle, StudioShareRef } from "../../frontend/lib/studio/spec";
import { PressableScale } from "./motion";
import { studioStore } from "./studio-fs-native";
import { requestOpenStudio } from "./studio-nav";
import { BottomSheet } from "./studio-screen";
import { formatBytes, memoryStudioFs, type StudioAppMeta, type StudioPermissions } from "./studio-store";
import { nativeLoadStudioShare, nativeStudioSharePlaintext } from "./studio-transfer-native";
import { StudioRunner, type StudioRunnerData } from "./studio-webview";
import { useViewerChrome } from "./viewer-chrome";
import { useColors } from "./theme";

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
export function StudioShareCard({ conversationId, shareRef, fromMe, width }: { conversationId: string; shareRef: StudioShareRef; fromMe: boolean; width: number }) {
  const colors = useColors();
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const [error, setError] = useState("");
  const [running, setRunning] = useState<StudioBundle | null>(null);

  function load(then: (bundle: StudioBundle) => void) {
    setState("loading");
    setError("");
    nativeLoadStudioShare(conversationId, shareRef).then((bundle) => { setState("idle"); then(bundle); }, (cause: unknown) => {
      setError(cause instanceof Error ? cause.message : "Couldn't open this app.");
      setState("failed");
    });
  }
  function remix(bundle: StudioBundle) {
    void remixStudioBundle(bundle).catch((cause: unknown) => Alert.alert("Couldn't remix", cause instanceof Error ? cause.message : "Try again."));
  }

  return <View style={[styles.card, { width, borderColor: "rgba(103,232,249,0.45)", backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
    <View style={styles.head}>
      <Text style={styles.emoji}>{shareRef.emoji}</Text>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={[styles.name, { color: colors.ink }]}>{shareRef.name}</Text>
        {shareRef.description ? <Text numberOfLines={2} style={[styles.desc, { color: colors.muted }]}>{shareRef.description}</Text> : null}
      </View>
    </View>
    <View style={styles.meta}>
      <Ionicons name="lock-closed" size={12} color={colors.green} />
      <Text style={[styles.metaText, { color: colors.muted }]}>Studio app · v{shareRef.version} · {formatBytes(shareRef.bytes)}{fromMe ? " · sent by you" : ""}</Text>
    </View>
    {state === "failed" ? <Text style={[styles.error, { color: colors.red }]}>{error}</Text> : null}
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel={"Open " + shareRef.name} disabled={state === "loading"} onPress={() => load(setRunning)} style={({ pressed }) => [styles.open, { backgroundColor: colors.purple }, pressed && { opacity: 0.8 }]}>
        {state === "loading" ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.openText}>Open</Text>}
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={"Remix " + shareRef.name} disabled={state === "loading"} onPress={() => load(remix)} style={({ pressed }) => [styles.open, styles.remix, pressed && { opacity: 0.8 }]}>
        <Ionicons name="color-wand" size={15} color="#061018" />
        <Text style={[styles.openText, { color: "#061018" }]}>Remix</Text>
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
  return <Modal visible={Boolean(bundle)} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
    <View style={[styles.modal, { backgroundColor: colors.bg, paddingTop: chrome.paddingTop, paddingBottom: chrome.paddingBottom }]}>
      <View style={styles.modalBar}>
        <Text style={styles.emoji}>{bundle?.emoji}</Text>
        <Text numberOfLines={1} style={[styles.name, { color: colors.ink, flex: 1 }]}>{bundle?.name}</Text>
        {bundle ? <PressableScale accessibilityRole="button" accessibilityLabel="Remix into my Studio" onPress={() => onRemix(bundle)} style={[styles.pill, { backgroundColor: ACCENT }]}>
          <Ionicons name="color-wand" size={14} color="#061018" /><Text style={styles.pillText}>Remix</Text>
        </PressableScale> : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={8} style={styles.close}><Ionicons name="close" size={22} color={colors.ink} /></Pressable>
      </View>
      <Text style={[styles.metaText, { color: colors.muted, paddingHorizontal: 14, paddingBottom: 6 }]}>Trying it out: nothing it saves is kept, and permissions end when you close it.</Text>
      {bundle ? <StudioRunner appId={"preview-" + bundle.id} name={bundle.name} version={bundle.version} files={bundle.files} data={runnerData} style={{ flex: 1 }} /> : null}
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
      Alert.alert("Couldn't send the app", cause instanceof Error ? cause.message : "Try again.");
    } finally {
      setSending(null);
    }
  }
  return <BottomSheet open={open} title="Send a Studio app" onClose={onClose}>
    <PressableScale accessibilityRole="button" accessibilityLabel="Build a new app in Living Studio" onPress={() => { onClose(); requestOpenStudio(null); }} style={[styles.row, { borderColor: ACCENT }]}>
      <Ionicons name="sparkles" size={18} color={ACCENT} />
      <Text style={[styles.name, { color: colors.ink, flex: 1 }]}>Build a new app in Living Studio</Text>
      <Ionicons name="chevron-forward" size={16} color={colors.muted} />
    </PressableScale>
    {!apps ? <ActivityIndicator color={ACCENT} /> : <FlatList
      data={apps}
      keyExtractor={(item) => item.id}
      ListEmptyComponent={<Text style={{ color: colors.muted }}>You haven't built any apps yet.</Text>}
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
  card: { borderWidth: 1, borderRadius: 18, padding: 12, gap: 8 },
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
  emoji: { fontSize: 26 },
  name: { fontSize: 15, fontWeight: "800" },
  desc: { fontSize: 12, marginTop: 2 },
  meta: { flexDirection: "row", alignItems: "center", gap: 4 },
  metaText: { fontSize: 11, fontWeight: "600" },
  error: { fontSize: 12 },
  actions: { flexDirection: "row", gap: 8 },
  open: { flex: 1, minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 6 },
  remix: { backgroundColor: ACCENT },
  openText: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
  modal: { flex: 1, paddingTop: 44 },
  modalBar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingBottom: 6 },
  pill: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 999, paddingHorizontal: 12, minHeight: 34 },
  pillText: { color: "#061018", fontWeight: "800", fontSize: 13 },
  close: { padding: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 14, padding: 10, marginBottom: 8 },
});
