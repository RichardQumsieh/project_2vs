import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";
import { MiniAppSession, type MiniRender } from "../../frontend/lib/living/mini-runtime";
import { BUILTIN_MINI_APPS } from "../../frontend/lib/living/builtins";
import type { MiniAppDefinition, NavTarget, UiAction } from "../../frontend/lib/living/ui-spec";
import { LivingView, type LivingInputs } from "./living-renderer";
import { nativeLivingKv } from "./living-kv";
import { loadLibrary, loadMiniStore, saveLibraryItem, saveMiniStore, subscribeLibrary, type LivingKv } from "./living-store";
import { PressableScale } from "./motion";
import { playUi } from "./sounds";
import { useColors } from "./theme";
import { markQuest } from "./quest-store";
import { threadHandle } from "./thread-bridge";
import { t } from "./i18n";

/**
 * A mini-app running as an interactive card. Its code runs in the sandbox; its UI is drawn by the
 * spec renderer; its storage is private to the mini-app; and anything it wants to post to a chat
 * waits for the user's explicit tap.
 */
export function MiniAppCard({
  app,
  conversationId,
  autoStart = true,
  width,
  kv = nativeLivingKv,
  onNavigate,
  onShare,
  onClose,
}: {
  app: MiniAppDefinition;
  conversationId?: string;
  /** Mini-apps received from someone else start only after a tap. */
  autoStart?: boolean;
  width?: number;
  kv?: LivingKv;
  onNavigate?: (to: NavTarget) => void;
  onShare?: (app: MiniAppDefinition) => void;
  onClose?: () => void;
}) {
  const colors = useColors();
  const [started, setStarted] = useState(autoStart);
  const [view, setView] = useState<MiniRender | null>(null);
  const [toasts, setToasts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [codeOpen, setCodeOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const session = useRef<MiniAppSession | null>(null);

  useEffect(() => {
    if (!started) return;
    let alive = true;
    session.current = null;
    setView(null);
    void loadMiniStore(kv, app.id).catch(() => ({})).then((store) => {
      if (!alive) return;
      const next = new MiniAppSession(app, store);
      session.current = next;
      setView(next.render());
      markQuest("miniapp");
    });
    return () => { alive = false; };
  }, [app, kv, started]);

  useEffect(() => {
    const check = () => void loadLibrary(kv).then((items) => setSaved(items.some((item) => item.kind === "miniapp" && item.app.id === app.id))).catch(() => undefined);
    check();
    return subscribeLibrary(check);
  }, [app.id, kv]);

  const askToSend = useCallback((texts: string[]) => {
    for (const text of texts) {
      Alert.alert(app.emoji + " " + app.name + " wants to post", text, [
        { text: t("miniAppCard.donTSend"), style: "cancel" },
        {
          text: t("miniAppCard.send"),
          onPress: () => {
            const handle = conversationId ? threadHandle(conversationId) : null;
            if (!handle || handle.isLocked()) { Alert.alert(t("miniAppCard.openTheChatFirst"), t("miniAppCard.miniAppsCanPost")); return; }
            void handle.send(text).then(() => playUi("send")).catch((cause) => Alert.alert(t("miniAppCard.notSent"), cause instanceof Error ? cause.message : t("groupPlanUi.tryAgain")));
          },
        },
      ]);
    }
  }, [app.emoji, app.name, conversationId]);

  const onAction = useCallback((action: UiAction, inputs: LivingInputs) => {
    const current = session.current;
    if (!current) return;
    if (action.type === "event") {
      const failure = current.dispatch(action.name, action.value, inputs);
      setError(failure);
      setView(current.render());
      const outbox = current.takeOutbox();
      const notes = current.takeToasts();
      if (notes.length) { setToasts(notes); setTimeout(() => setToasts([]), 3200); }
      void saveMiniStore(kv, app.id, current.store).catch(() => undefined);
      if (outbox.length) askToSend(outbox);
      return;
    }
    if (action.type === "send") { askToSend([action.text]); return; }
    if (action.type === "navigate") { onNavigate?.(action.to); return; }
    if (action.type === "miniapp") return;
    switch (action.name) {
      case "haptic": void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined); return;
      case "sound": playUi("tap"); return;
      case "copy": if (action.arg) void Clipboard.setStringAsync(action.arg); return;
      case "toast": if (action.arg) { setToasts([action.arg]); setTimeout(() => setToasts([]), 3200); } return;
      case "reset": current.reset(); void saveMiniStore(kv, app.id, current.store).catch(() => undefined); setView(current.render()); return;
      case "openLibrary": onNavigate?.("library"); return;
      case "askSophia": onNavigate?.("avatar"); return;
    }
  }, [app.id, askToSend, kv, onNavigate]);

  const reset = () => {
    const current = session.current;
    if (!current) return;
    current.reset();
    void saveMiniStore(kv, app.id, current.store).catch(() => undefined);
    setError(null);
    setView(current.render());
  };

  return <Animated.View entering={FadeInDown.duration(280)} style={[styles.card, { width, backgroundColor: colors.scheme === "dark" ? "rgba(12,18,38,0.92)" : colors.paper, borderColor: colors.scheme === "dark" ? "rgba(103,232,249,0.42)" : colors.line }]}>
    <View style={styles.head}>
      <Text style={styles.emoji}>{app.emoji}</Text>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={[styles.name, { color: colors.ink }]}>{app.name}</Text>
        <Text numberOfLines={1} style={[styles.meta, { color: colors.muted }]}>{app.author === "builtin" ? t("miniAppCard.builtInMiniApp") : app.author === "sophia" ? t("miniAppCard.madeBySophia") : t("livingStudio.miniApp")}{" "}{t("miniAppCard.sandboxed")}</Text>
      </View>
      <HeadButton icon={saved ? "bookmark" : "bookmark-outline"} label={saved ? t("miniAppCard.savedToLibrary") : t("miniAppCard.saveToLibrary")} onPress={() => void saveLibraryItem(kv, { kind: "miniapp", app, savedAt: new Date().toISOString() }).then(() => playUi("open"))} />
      {onShare ? <HeadButton icon="share-social-outline" label={t("miniAppCard.shareToAChat")} onPress={() => onShare(app)} /> : null}
      <HeadButton icon="code-slash-outline" label={t("miniAppCard.viewCode")} onPress={() => setCodeOpen(true)} />
      {started ? <HeadButton icon="refresh" label={t("contactQrUi.reset")} onPress={reset} /> : null}
      {onClose ? <HeadButton icon="close" label={t("app.close")} onPress={onClose} /> : null}
    </View>
    {app.description ? <Text style={[styles.meta, { color: colors.muted }]}>{app.description}</Text> : null}
    {!started ? (
      <PressableScale accessibilityRole="button" accessibilityLabel={"Open " + app.name} haptic onPress={() => setStarted(true)} style={[styles.run, { borderColor: "rgba(103,232,249,0.6)" }]}>
        <Ionicons name="play" size={16} color="#67E8F9" />
        <Text style={styles.runText}>{t("miniAppCard.openMiniApp")}</Text>
      </PressableScale>
    ) : !view ? <ActivityIndicator color="#67E8F9" style={{ marginVertical: 18 }} />
      : view.screen ? <LivingView screen={view.screen} onAction={onAction} />
      : <Text style={[styles.error]}>{view.error}</Text>}
    {error ? <Text style={styles.error}>{error}</Text> : null}
    {toasts.map((toast, index) => <Animated.Text key={toast + index} entering={FadeIn.duration(180)} style={[styles.toast, { color: colors.ink, backgroundColor: colors.lilac }]}>{toast}</Animated.Text>)}
    <Modal visible={codeOpen} animationType="slide" onRequestClose={() => setCodeOpen(false)}>
      <View style={[styles.codeRoot, { backgroundColor: colors.bg }]}>
        <View style={styles.head}>
          <Text style={[styles.name, { color: colors.ink, flex: 1 }]}>{app.name}{" "}{t("miniAppCard.code")}</Text>
          <HeadButton icon="close" label={t("app.close")} onPress={() => setCodeOpen(false)} />
        </View>
        <Text style={[styles.meta, { color: colors.muted }]}>{t("miniAppCard.thisCodeRunsIn")}</Text>
        <ScrollView style={{ flex: 1 }}><Text selectable style={[styles.code, { color: colors.ink }]}>{app.source}</Text></ScrollView>
      </View>
    </Modal>
  </Animated.View>;
}

function HeadButton({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  const colors = useColors();
  return <PressableScale accessibilityRole="button" accessibilityLabel={label} hitSlop={6} pressedScale={0.85} onPress={onPress} style={styles.headButton}>
    <Ionicons name={icon} size={17} color={colors.muted} />
  </PressableScale>;
}

/** Pick a built-in or saved mini-app (used by the chat composer's attach sheet). */
export function MiniAppPicker({ open, onClose, onPick, kv = nativeLivingKv }: { open: boolean; onClose: () => void; onPick: (app: MiniAppDefinition) => void; kv?: LivingKv }) {
  const colors = useColors();
  const [saved, setSaved] = useState<MiniAppDefinition[]>([]);
  useEffect(() => {
    if (!open) return;
    void loadLibrary(kv).then((items) => setSaved(items.flatMap((item) => item.kind === "miniapp" ? [item.app] : []))).catch(() => setSaved([]));
  }, [kv, open]);
  const apps = [...saved, ...BUILTIN_MINI_APPS.filter((app) => !saved.some((item) => item.id === app.id))];
  return <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} accessibilityLabel={t("miniAppCard.closeMiniApps")} />
    <View style={[styles.picker, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
      <Text style={[styles.name, { color: colors.ink }]}>{t("miniAppCard.sendAMiniApp")}</Text>
      <Text style={[styles.meta, { color: colors.muted }]}>{t("miniAppCard.itArrivesAsAn")}</Text>
      <FlatList
        data={apps}
        keyExtractor={(item) => item.id}
        renderItem={({ item, index }) => <Animated.View entering={FadeInDown.delay(index * 30).duration(200)}>
          <PressableScale accessibilityRole="button" accessibilityLabel={"Send " + item.name} onPress={() => { onClose(); onPick(item); }} style={[styles.pickRow, { borderColor: colors.line }]}>
            <Text style={styles.emoji}>{item.emoji}</Text>
            <View style={{ flex: 1 }}>
              <Text style={[styles.name, { color: colors.ink, fontSize: 15 }]}>{item.name}</Text>
              {item.description ? <Text numberOfLines={1} style={[styles.meta, { color: colors.muted }]}>{item.description}</Text> : null}
            </View>
            <Ionicons name="send" size={16} color="#67E8F9" />
          </PressableScale>
        </Animated.View>}
      />
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  card: { borderRadius: 22, borderWidth: 1, padding: 12, gap: 10, shadowColor: "#67E8F9", shadowOpacity: 0.25, shadowRadius: 16, shadowOffset: { width: 0, height: 0 }, elevation: 4 },
  head: { flexDirection: "row", alignItems: "center", gap: 6 },
  emoji: { fontSize: 24 },
  name: { fontSize: 16, fontWeight: "800" },
  meta: { fontSize: 11, lineHeight: 15 },
  headButton: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  run: { minHeight: 46, borderRadius: 14, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  runText: { color: "#67E8F9", fontWeight: "800", fontSize: 14 },
  error: { color: "#FB7185", fontSize: 12, lineHeight: 17 },
  toast: { fontSize: 12, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, overflow: "hidden" },
  codeRoot: { flex: 1, padding: 16, paddingTop: 44, gap: 10 },
  code: { fontFamily: "monospace", fontSize: 12, lineHeight: 17 },
  picker: { position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "70%", borderTopStartRadius: 24, borderTopEndRadius: 24, padding: 16, paddingBottom: 30, gap: 8 },
  pickRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
});
