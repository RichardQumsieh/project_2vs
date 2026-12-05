import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  Easing as MotionEasing,
  Keyframe,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { parseGeneratedTheme } from "../../frontend/lib/themes/tokens";
import { api, type Conversation } from "./api";
import type { LockDelayMs } from "./app-lock";
import { saveLockDelayMs } from "./app-lock-store";
import { directiveFromSentiment, parseSophiaActions, type SophiaActionDirective } from "./avatar-motion";
import { avatarChromeFrame, confirmationCopy, directiveFromAvatarTool, parseAvatarTools, searchLocalLines, type AvatarToolCall, type LocalSophiaLine } from "./avatar-tools";
import { useCallControls } from "./call-session";
import { friendlyCodeMessage, friendlySophiaError } from "./sophia-errors";
import { avatarRoomFrame, type AvatarFrame } from "./avatar-framing";
import { withAlpha } from "./color";
import { useColors, type Palette } from "./theme";
import { useMobileTheme } from "./theme-provider";
import { RevealText } from "./reveal-text";
import type { CameraShot } from "./camera-director";
import type { SophiaConductor } from "./sophia-conductor";
import { parsePerformance, type CameraCue, type GestureCue } from "./sophia-performance";
import { normalizeScene, SCENE_PRESETS, type StudioScene } from "../../frontend/lib/sophia/studio-scene";
import { ScenePanel } from "./scene-panel";
import { sophiaAgentApi } from "./sophia-agent-api";
import { loadVoiceMuted, saveVoiceMuted, SOPHIA_RATE, speechEngine } from "./sophia-voice";

type Line = { id: string; role: "user" | "sophia"; text: string; performanceId?: number };

/** Her replies zoom up into place; yours swipe in from the composer side. */
const SOPHIA_ENTER = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 10 }, { scale: 0.92 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }], easing: MotionEasing.out(MotionEasing.cubic) },
}).duration(360).reduceMotion(ReduceMotion.System);
const USER_ENTER = new Keyframe({
  0: { opacity: 0, transform: [{ translateX: 40 }] },
  100: { opacity: 1, transform: [{ translateX: 0 }], easing: MotionEasing.out(MotionEasing.exp) },
}).duration(300).reduceMotion(ReduceMotion.System);

const CHIPS: Array<{ label: string; icon: keyof typeof Ionicons.glyphMap; directive: SophiaActionDirective }> = [
  { label: "Wave", icon: "hand-left-outline", directive: directiveFromSentiment("wave hello") },
  { label: "Dance", icon: "musical-notes-outline", directive: directiveFromSentiment("dance") },
  { label: "Listen", icon: "ear-outline", directive: directiveFromSentiment("yes, I'm listening") },
];

const tap = () => void Haptics.selectionAsync().catch(() => undefined);

export function AvatarRoom({
  onFrame,
  cookie,
  automatic,
  onAutomaticChange,
  onDirectives,
  onOpenChat,
  onExit,
  conductor,
  scene,
  onSceneChange,
}: {
  /** Reports the band left for her face between the top bar and the panel. */
  onFrame?: (frame: AvatarFrame) => void;
  cookie: string;
  automatic: boolean;
  onAutomaticChange: (enabled: boolean) => void;
  onDirectives: (directives: SophiaActionDirective[]) => void;
  /** Shared with the 3D stage: voice, word timing, gesture track and camera cues. */
  conductor: SophiaConductor;
  onOpenChat: (conversation: Conversation) => void;
  onExit: () => void;
  /** Live 3D scene around her; null is the bare studio. */
  scene: StudioScene | null;
  onSceneChange: (scene: StudioScene | null) => void;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const calls = useCallControls();
  const themes = useMobileTheme();
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const keyboardHeight = useKeyboardState((state) => state.height);
  const messagesRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [draft, setDraft] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [offerCloud, setOfferCloud] = useState(false);
  const [pending, setPending] = useState<AvatarToolCall | null>(null);
  const [themeOffer, setThemeOffer] = useState<{ prompt: string; theme: unknown } | null>(null);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [sceneEditing, setSceneEditing] = useState<StudioScene | null>(null);
  const panelX = useSharedValue(0);
  const panelMotion = useAnimatedStyle(() => ({ transform: [{ translateX: panelX.value }] }));

  useEffect(() => {
    let live = true;
    void loadVoiceMuted().then((value) => {
      if (!live) return;
      mutedRef.current = value;
      setMuted(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (!live) return;
      setReduceMotion(value);
      conductor.reduceMotion = value;
    }).catch(() => undefined);
    const motion = AccessibilityInfo.addEventListener("reduceMotionChanged", (value) => {
      setReduceMotion(value);
      conductor.reduceMotion = value;
    });
    const app = AppState.addEventListener("change", (state) => {
      if (state !== "active") interrupt();
    });
    return () => {
      live = false;
      motion.remove();
      app.remove();
      // Leaving the room: she stops mid-word and the camera goes home.
      speechEngine().stop();
      conductor.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conductor]);

  // Her saved studio scene follows the account across phones.
  useEffect(() => {
    let live = true;
    void sophiaAgentApi.studio(cookie).then((result) => {
      if (live) onSceneChange(normalizeScene(result.scene));
    }).catch(() => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cookie]);

  function openSceneEditor() {
    tap();
    const start = scene ?? SCENE_PRESETS["studio-clean"]!;
    setSceneEditing(start);
    if (!scene) onSceneChange(start);
  }

  function finishScene(next: StudioScene) {
    setSceneEditing(null);
    onSceneChange(next);
    void sophiaAgentApi.saveStudio(cookie, next).then((saved) => onSceneChange(normalizeScene(saved.scene))).catch((error: unknown) => {
      setNotice(`The scene is showing but wasn't saved: ${friendlySophiaError(error)}`);
    });
  }

  function cancelScene() {
    const before = sceneEditing;
    setSceneEditing(null);
    if (before) onSceneChange(before);
  }

  // The send button turns into a stop button while she talks.
  useEffect(() => {
    if (!speaking) return;
    const timer = setInterval(() => {
      if (!conductor.isSpeaking(performance.now())) setSpeaking(false);
    }, 250);
    return () => clearInterval(timer);
  }, [conductor, speaking]);

  /** Starts the spoken performance for a reply and returns its id for the text reveal. */
  function perform(reply: string, emotion: string | undefined, cues: { gestures: GestureCue[]; camera: CameraCue[] }) {
    const engine = speechEngine();
    engine.stop();
    const plan = conductor.begin({ text: reply, emotion, gestures: cues.gestures, camera: cues.camera, rate: SOPHIA_RATE }, performance.now());
    kickPanel(plan.shots);
    setSpeaking(true);
    if (!mutedRef.current) {
      const id = plan.id;
      const mine = () => conductor.current?.id === id;
      engine.speak({
        text: reply,
        rate: SOPHIA_RATE,
        onStart: () => { if (mine()) conductor.audioStarted(performance.now()); },
        onBoundary: (charIndex) => { if (mine()) conductor.boundary(charIndex, performance.now()); },
        onDone: () => { if (mine()) conductor.finish(performance.now()); },
        // No voice on this phone: the silent performance carries on with the estimate.
        onError: () => undefined,
      });
    }
    return plan.id;
  }

  /** Stop talking now (typing, a new message, leaving); text completes, camera settles home. */
  function interrupt() {
    speechEngine().stop();
    conductor.finish(performance.now());
    setSpeaking(false);
  }

  /** The glass panel answers the camera: a small whip on whip pans and swipes. */
  function kickPanel(shots: readonly CameraShot[]) {
    if (reduceMotion) return;
    const kick = shots.find((shot) => shot.move === "whip-pan" || shot.move === "swipe");
    if (!kick) return;
    const distance = -kick.direction * (kick.move === "swipe" ? 16 : 10);
    panelX.value = withDelay(kick.atMs + kick.durationMs * 0.2, withSequence(
      withTiming(distance, { duration: 150, easing: MotionEasing.out(MotionEasing.quad), reduceMotion: ReduceMotion.System }),
      withSpring(0, { damping: 16, stiffness: 200, reduceMotion: ReduceMotion.System }),
    ));
  }

  function toggleMute() {
    tap();
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    void saveVoiceMuted(next);
    // Muting mid-reply silences her; the words, gestures and camera keep going.
    if (next) speechEngine().stop();
  }

  function onDraftChange(value: string) {
    setDraft(value);
    if (value.length > 0 && conductor.isSpeaking(performance.now())) interrupt();
  }

  useEffect(() => {
    if (keyboardHeight > 0) messagesRef.current?.scrollToEnd({ animated: true });
  }, [keyboardHeight, lines.length]);

  const chrome = useMemo(
    () => avatarChromeFrame({ screenHeight: height, keyboardHeight, insetTop: insets.top, insetBottom: insets.bottom }),
    [height, insets.bottom, insets.top, keyboardHeight],
  );
  const reportedFrame = useRef("");
  function onPanelLayout(event: LayoutChangeEvent) {
    const frame = avatarRoomFrame({
      screenHeight: height,
      topBarBottom: chrome.topBarBottom,
      panelHeight: event.nativeEvent.layout.height + chrome.bottom,
    });
    const key = `${frame.top.toFixed(3)}:${frame.bottom.toFixed(3)}`;
    if (key === reportedFrame.current) return;
    reportedFrame.current = key;
    onFrame?.(frame);
  }

  const localLines = useMemo<LocalSophiaLine[]>(
    () => lines.map((line) => ({ id: line.id, text: line.text, source: "sophia" as const })),
    [lines],
  );

  async function send() {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    setNotice("");
    setPending(null);
    interrupt();
    const id = `${Date.now()}`;
    setLines((current) => [...current, { id, role: "user", text } satisfies Line].slice(-12));
    onDirectives([directiveFromSentiment(text)]);
    setBusy(true);
    try {
      const turn = await api.avatarTurn(cookie, text);
      const actions = parseSophiaActions(turn.actions);
      onDirectives(actions.length > 0 ? actions : [directiveFromSentiment(text)]);
      const performanceId = perform(turn.reply, actions[0]?.emotion, parsePerformance(turn));
      setLines((current) => [...current, { id: `${id}-sophia`, role: "sophia", text: turn.reply, performanceId } satisfies Line].slice(-12));
      setOfferCloud(turn.reason === "consent");
      if (turn.mode === "rules") {
        setNotice(turn.reason === "consent"
          ? "Cloud Sophia is off, so this reply stays on a simple reaction. Turn it on to get real answers from the AI."
          : `${friendlyCodeMessage(turn.failure?.code, "Sophia is reacting on this phone because the model is unavailable.")} Sophia is reacting on this phone for now.`);
      } else if (turn.memoryAvailable === false) {
        setNotice("Sophia answered, but her memory isn't set up on the server yet, so she can't remember this.");
      }
      await runTools(parseAvatarTools(turn.tools), text);
    } catch (error) {
      const reply = "I couldn't reach my brain just now. I'm still here.";
      const fallback = directiveFromSentiment(text);
      onDirectives([fallback]);
      const performanceId = perform(reply, fallback.emotion, { gestures: [], camera: [] });
      setLines((current) => [...current, { id: `${id}-sophia`, role: "sophia", text: reply, performanceId } satisfies Line].slice(-12));
      setNotice(friendlySophiaError(error));
    } finally {
      setBusy(false);
    }
  }

  /** The person taps this themselves. It records the same opt-in as the web setting. */
  async function enableCloud() {
    try {
      const status = await api.cloudConsent(cookie);
      await api.grantCloudConsent(cookie, status.purposeText, status.versionId);
      setOfferCloud(false);
      setNotice("Cloud Sophia is on. Say something and she'll answer with the AI.");
    } catch (error) {
      setNotice(friendlySophiaError(error));
    }
  }

  async function runTools(tools: AvatarToolCall[], utterance: string) {
    for (const tool of tools) {
      if (tool.confirm) {
        setPending(tool);
        return;
      }
      await execute(tool, utterance);
    }
  }

  async function execute(tool: AvatarToolCall, utterance: string) {
    if (tool.name === "edit_avatar") {
      const directive = directiveFromAvatarTool(tool);
      if (directive) onDirectives([directive]);
      return;
    }
    if (tool.name === "search_messages") {
      const query = String(tool.arguments.query ?? "");
      const hits = searchLocalLines(query, localLines.concat({ id: "draft", text: utterance, source: "sophia" }));
      const text = hits.length
        ? `On this device, in our conversation: ${hits.map((hit) => hit.text).join(" · ")}`
        : "I only looked through this conversation with me, on your phone. Nothing there matched.";
      setLines((current) => [...current, { id: `search-${Date.now()}`, role: "sophia", text } satisfies Line].slice(-12));
      return;
    }
    if (tool.name === "change_settings") {
      if (tool.arguments.key === "avatarAutomatic" && typeof tool.arguments.value === "boolean") onAutomaticChange(tool.arguments.value);
      const delay = lockDelay(tool.arguments.value);
      if (tool.arguments.key === "lockDelayMs" && delay !== null) await saveLockDelayMs(delay);
      setNotice("Sophia updated that setting.");
      return;
    }
    if (tool.name === "open_chat" || tool.name === "start_call") {
      const conversation = await findConversation(String(tool.arguments.query ?? ""));
      if (!conversation) {
        setNotice("I couldn't find that chat from the name you used.");
        return;
      }
      if (tool.name === "open_chat") onOpenChat(conversation);
      else await calls.startCall(conversation, tool.arguments.mode === "video" ? "video" : "audio");
      return;
    }
    if (tool.name === "generate_theme") {
      const prompt = String(tool.arguments.prompt ?? "");
      const tweak = typeof tool.arguments.tweak === "string" ? tool.arguments.tweak : undefined;
      const result = await api.generateTheme({ prompt, ...(tweak ? { tweak } : {}) }, cookie);
      const theme = parseGeneratedTheme(result.theme);
      if (!theme) {
        setNotice("Sophia could not read that theme.");
        return;
      }
      themes.setPreview(theme);
      setThemeOffer({ prompt, theme });
      setNotice("Here's a preview. It is not saved until you apply it.");
    }
  }

  async function findConversation(query: string) {
    const result = await api.conversations(cookie);
    const needle = query.trim().toLowerCase();
    return result.conversations.find((conversation) => {
      const title = `${conversation.title ?? ""} ${conversation.peer?.displayName ?? ""} ${conversation.peer?.username ?? ""}`.toLowerCase();
      return title.includes(needle);
    }) ?? null;
  }

  async function applyTheme() {
    if (!themeOffer) return;
    setBusy(true);
    try {
      const saved = await api.saveTheme({ prompt: themeOffer.prompt, theme: themeOffer.theme }, cookie);
      const id = typeof saved.id === "string" ? saved.id : "";
      if (!id) throw new Error("Sophia could not save that theme.");
      await api.applyTheme({ themeId: id, scope: "app" }, cookie);
      themes.setPreview(null);
      await themes.refresh();
      setThemeOffer(null);
      setNotice("Applied across Sophia.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Sophia could not apply that theme.");
    } finally {
      setBusy(false);
    }
  }

  const tint = colors.scheme === "dark" ? "dark" : "light";
  const status = busy ? "Thinking…" : speaking ? (muted ? "Speaking (muted)" : "Speaking") : pending || themeOffer ? "Waiting for you" : automatic ? "Moving on her own" : "Listening";
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <View pointerEvents="box-none" style={[styles.topBar, { top: chrome.topBarTop }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          hitSlop={8}
          onPress={() => { tap(); onExit(); }}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
        >
          <BlurView pointerEvents="none" intensity={40} tint={tint} style={StyleSheet.absoluteFill} />
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </Pressable>
        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" style={styles.title}>Sophia</Text>
          <View style={styles.statusRow}>
            <View style={[styles.statusDot, busy && { backgroundColor: colors.amber }]} />
            <Text numberOfLines={1} style={styles.statusText}>{status}</Text>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={muted ? "Unmute Sophia's voice" : "Mute Sophia's voice"}
          accessibilityState={{ selected: !muted }}
          hitSlop={8}
          onPress={toggleMute}
          style={({ pressed }) => [styles.iconButton, styles.voiceButton, !muted && styles.voiceOn, pressed && styles.pressed]}
        >
          <BlurView pointerEvents="none" intensity={40} tint={tint} style={StyleSheet.absoluteFill} />
          <Ionicons name={muted ? "volume-mute-outline" : "volume-high-outline"} size={18} color={muted ? colors.muted : colors.purple} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change the studio scene"
          hitSlop={8}
          onPress={openSceneEditor}
          style={({ pressed }) => [styles.iconButton, styles.voiceButton, pressed && styles.pressed]}
        >
          <BlurView pointerEvents="none" intensity={40} tint={tint} style={StyleSheet.absoluteFill} />
          <Ionicons name="partly-sunny-outline" size={18} color={colors.purple} />
        </Pressable>
        <View style={styles.autoPill}>
          <BlurView pointerEvents="none" intensity={40} tint={tint} style={StyleSheet.absoluteFill} />
          <Text style={styles.autoLabel}>Auto</Text>
          <Switch
            accessibilityLabel="Let Sophia move on her own"
            value={automatic}
            onValueChange={(value) => { tap(); onAutomaticChange(value); }}
            trackColor={{ false: withAlpha(colors.muted, 0.35), true: withAlpha(colors.purple, 0.55) }}
            thumbColor={automatic ? colors.purple : Platform.OS === "android" ? "#F4F4F5" : undefined}
            style={styles.switch}
          />
        </View>
      </View>
      <Animated.View
        onLayout={onPanelLayout}
        style={[styles.panel, { bottom: chrome.bottom, maxHeight: chrome.maxHeight }, panelMotion]}
      >
        <BlurView pointerEvents="none" intensity={50} tint={tint} style={StyleSheet.absoluteFill} />
        <View pointerEvents="none" style={styles.neonEdge} />
        <ScrollView
          ref={messagesRef}
          style={styles.messages}
          contentContainerStyle={styles.messageContent}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => messagesRef.current?.scrollToEnd({ animated: true })}
        >
          {lines.length === 0 ? <Text style={styles.empty}>Say hello, ask her to dance, or ask for a new look for the app.</Text> : null}
          {lines.map((line) => (
            <Animated.View
              key={line.id}
              entering={line.role === "user" ? USER_ENTER : SOPHIA_ENTER}
              style={[styles.bubble, line.role === "user" ? styles.mine : styles.hers]}
            >
              {line.role === "sophia" && line.performanceId !== undefined ? (
                <RevealText
                  text={line.text}
                  conductor={conductor}
                  performanceId={line.performanceId}
                  reduceMotion={reduceMotion}
                  style={styles.bubbleText}
                  glow={withAlpha(colors.purple, 0.55)}
                />
              ) : (
                <Text style={[styles.bubbleText, line.role === "user" && styles.mineText]}>{line.text}</Text>
              )}
            </Animated.View>
          ))}
        </ScrollView>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipRow}
          contentContainerStyle={styles.chips}
          keyboardShouldPersistTaps="handled"
        >
          {CHIPS.map((chip) => (
            <Pressable
              key={chip.label}
              accessibilityRole="button"
              accessibilityLabel={`Ask Sophia to ${chip.label.toLowerCase()}`}
              onPress={() => { tap(); onDirectives([chip.directive]); }}
              style={({ pressed }) => [styles.chip, pressed && styles.chipPressed]}
            >
              <Ionicons name={chip.icon} size={14} color={colors.purple} />
              <Text style={styles.chipText}>{chip.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
        {pending ? (
          <View style={styles.confirm}>
            <Text style={styles.confirmText}>{confirmationCopy(pending)}</Text>
            <View style={styles.confirmRow}>
              <Pressable accessibilityRole="button" onPress={() => setPending(null)} style={({ pressed }) => [styles.confirmNo, pressed && styles.pressed]}><Text style={styles.confirmNoText}>Not now</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => { const tool = pending; setPending(null); void execute(tool, ""); }} style={({ pressed }) => [styles.confirmYes, pressed && styles.pressed]}><Text style={styles.confirmYesText}>Confirm</Text></Pressable>
            </View>
          </View>
        ) : null}
        {themeOffer ? (
          <View style={styles.confirm}>
            <Text style={styles.confirmText}>Apply this theme on your account?</Text>
            <View style={styles.confirmRow}>
              <Pressable accessibilityRole="button" onPress={() => { themes.setPreview(null); setThemeOffer(null); }} style={({ pressed }) => [styles.confirmNo, pressed && styles.pressed]}><Text style={styles.confirmNoText}>Keep preview</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => void applyTheme()} style={({ pressed }) => [styles.confirmYes, pressed && styles.pressed]}><Text style={styles.confirmYesText}>Apply</Text></Pressable>
            </View>
          </View>
        ) : null}
        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
        {offerCloud ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Turn on cloud Sophia"
            onPress={() => void enableCloud()}
            style={({ pressed }) => [styles.cloudButton, pressed && styles.pressed]}
          >
            <Ionicons name="sparkles" size={14} color={colors.mineInk} />
            <Text style={styles.cloudButtonText}>Turn on cloud Sophia</Text>
          </Pressable>
        ) : null}
        <View style={styles.composer}>
          <TextInput
            value={draft}
            onChangeText={onDraftChange}
            placeholder="Talk to Sophia"
            placeholderTextColor={colors.muted}
            selectionColor={colors.purple}
            style={styles.input}
            maxLength={4000}
            editable={!busy}
            returnKeyType="send"
            onSubmitEditing={() => void send()}
          />
          {speaking && !draft.trim() && !busy ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop Sophia speaking"
              onPress={() => { tap(); interrupt(); }}
              style={({ pressed }) => [styles.send, styles.stop, pressed && styles.pressed]}
            >
              <Ionicons name="stop" size={16} color={colors.purple} />
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send to Sophia"
              disabled={busy || !draft.trim()}
              onPress={() => { tap(); void send(); }}
              style={({ pressed }) => [styles.send, (busy || !draft.trim()) && styles.sendIdle, pressed && styles.pressed]}
            >
              <Ionicons name={busy ? "ellipsis-horizontal" : "arrow-up"} size={18} color={colors.mineInk} />
            </Pressable>
          )}
        </View>
      </Animated.View>
      {sceneEditing && scene ? (
        <ScenePanel scene={scene} onPreview={onSceneChange} onDone={finishScene} onCancel={cancelScene} bottom={chrome.bottom} />
      ) : null}
    </View>
  );
}

function lockDelay(value: string | number | boolean | null): LockDelayMs | null {
  return value === 0 || value === 30_000 || value === 60_000 ? value : null;
}

function makeStyles(colors: Palette) {
  const glassFill = withAlpha(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF", colors.scheme === "dark" ? 0.55 : 0.62);
  const glassLine = withAlpha(colors.scheme === "dark" ? "#FFFFFF" : colors.ink, colors.scheme === "dark" ? 0.14 : 0.08);
  const field = withAlpha(colors.scheme === "dark" ? "#FFFFFF" : colors.ink, colors.scheme === "dark" ? 0.08 : 0.05);
  return StyleSheet.create({
    topBar: { position: "absolute", left: 16, right: 16, height: 48, flexDirection: "row", alignItems: "center", gap: 12 },
    iconButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
    },
    titleBlock: { flex: 1, minWidth: 0 },
    title: { color: colors.ink, fontSize: 17, lineHeight: 22, fontWeight: "700", letterSpacing: 0.2 },
    statusRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.green },
    statusText: { color: colors.muted, fontSize: 12, lineHeight: 16 },
    autoPill: {
      height: 36,
      borderRadius: 18,
      overflow: "hidden",
      paddingLeft: 12,
      paddingRight: 4,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
    },
    autoLabel: { color: colors.ink, fontSize: 13, fontWeight: "600" },
    switch: Platform.OS === "ios" ? { transform: [{ scale: 0.8 }] } : {},
    panel: {
      position: "absolute",
      left: 12,
      right: 12,
      overflow: "hidden",
      borderRadius: 24,
      paddingHorizontal: 12,
      paddingTop: 12,
      paddingBottom: 12,
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
    },
    neonEdge: {
      position: "absolute",
      top: 0,
      left: 24,
      right: 24,
      height: 2,
      borderRadius: 1,
      backgroundColor: withAlpha(colors.purple, 0.7),
      shadowColor: colors.purple,
      shadowOpacity: 0.8,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 0 },
    },
    messages: { flexGrow: 0, flexShrink: 1 },
    messageContent: { gap: 8, paddingBottom: 4 },
    empty: { color: colors.muted, fontSize: 13, lineHeight: 18 },
    bubble: { maxWidth: "86%", borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 },
    hers: { alignSelf: "flex-start", backgroundColor: field },
    mine: { alignSelf: "flex-end", backgroundColor: colors.mine },
    bubbleText: { color: colors.ink, fontSize: 15, lineHeight: 20 },
    mineText: { color: colors.mineInk },
    chipRow: { flexGrow: 0, flexShrink: 0, marginTop: 8 },
    chips: { gap: 8, alignItems: "center" },
    chip: {
      height: 32,
      borderRadius: 16,
      paddingHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: withAlpha(colors.purple, 0.12),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: withAlpha(colors.purple, 0.35),
    },
    chipPressed: { backgroundColor: withAlpha(colors.purple, 0.24), transform: [{ scale: 0.97 }] },
    chipText: { color: colors.ink, fontSize: 13, fontWeight: "600" },
    confirm: { gap: 8, padding: 12, marginTop: 8, borderRadius: 16, backgroundColor: field },
    confirmText: { color: colors.ink, fontSize: 13, lineHeight: 18 },
    confirmRow: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
    confirmNo: { minHeight: 36, justifyContent: "center", paddingHorizontal: 12 },
    confirmNoText: { color: colors.muted, fontWeight: "700" },
    confirmYes: { minHeight: 36, justifyContent: "center", backgroundColor: colors.purple, borderRadius: 18, paddingHorizontal: 16 },
    confirmYesText: { color: colors.mineInk, fontWeight: "700" },
    notice: { color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: 8 },
    cloudButton: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 36,
      marginTop: 8,
      paddingHorizontal: 14,
      borderRadius: 18,
      backgroundColor: colors.purple,
    },
    cloudButtonText: { color: colors.mineInk, fontSize: 13, fontWeight: "700" },
    composer: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
    input: {
      flex: 1,
      minHeight: 44,
      borderRadius: 22,
      paddingHorizontal: 16,
      fontSize: 15,
      backgroundColor: field,
      color: colors.ink,
    },
    send: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors.mine },
    sendIdle: { opacity: 0.45 },
    stop: {
      backgroundColor: withAlpha(colors.purple, 0.14),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: withAlpha(colors.purple, 0.45),
    },
    voiceButton: { width: 36, height: 36, borderRadius: 18 },
    voiceOn: { borderColor: withAlpha(colors.purple, 0.45) },
    pressed: { opacity: 0.75 },
  });
}
