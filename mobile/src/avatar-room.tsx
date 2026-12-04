import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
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
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { parseGeneratedTheme } from "../../frontend/lib/themes/tokens";
import { api, type Conversation } from "./api";
import type { LockDelayMs } from "./app-lock";
import { saveLockDelayMs } from "./app-lock-store";
import { directiveFromSentiment, parseSophiaActions, type SophiaActionDirective } from "./avatar-motion";
import { avatarChromeFrame, confirmationCopy, directiveFromAvatarTool, parseAvatarTools, searchLocalLines, type AvatarToolCall, type LocalSophiaLine } from "./avatar-tools";
import { useCallControls } from "./call-session";
import { avatarRoomFrame, type AvatarFrame } from "./avatar-framing";
import { useMobileTheme } from "./theme-provider";
import { C } from "./ui";

type Line = { id: string; role: "user" | "sophia"; text: string };

const CHIPS: Array<{ label: string; directive: SophiaActionDirective }> = [
  { label: "Wave", directive: directiveFromSentiment("wave hello") },
  { label: "Dance", directive: directiveFromSentiment("dance") },
  { label: "Listen", directive: directiveFromSentiment("yes, I'm listening") },
];

export function AvatarRoom({
  onFrame,
  cookie,
  automatic,
  onAutomaticChange,
  onDirectives,
  onSpeech,
  onOpenChat,
  onExit,
}: {
  /** Reports the band left for her face between the top bar and the panel. */
  onFrame?: (frame: AvatarFrame) => void;
  cookie: string;
  automatic: boolean;
  onAutomaticChange: (enabled: boolean) => void;
  onDirectives: (directives: SophiaActionDirective[]) => void;
  onSpeech: (speech: { text: string; startedAt: number } | null) => void;
  onOpenChat: (conversation: Conversation) => void;
  onExit: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const calls = useCallControls();
  const themes = useMobileTheme();
  const keyboardHeight = useKeyboardState((state) => state.height);
  const messagesRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [draft, setDraft] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<AvatarToolCall | null>(null);
  const [themeOffer, setThemeOffer] = useState<{ prompt: string; theme: unknown } | null>(null);

  useEffect(() => {
    if (keyboardHeight > 0) messagesRef.current?.scrollToEnd({ animated: true });
  }, [keyboardHeight, lines.length]);

  const chrome = useMemo(
    () => avatarChromeFrame({ screenHeight: height, keyboardHeight, insetTop: insets.top, insetBottom: insets.bottom }),
    [height, insets.bottom, insets.top, keyboardHeight],
  );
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
    const id = `${Date.now()}`;
    setLines((current) => [...current, { id, role: "user", text } satisfies Line].slice(-12));
    onDirectives([directiveFromSentiment(text)]);
    setBusy(true);
    try {
      const turn = await api.avatarTurn(cookie, text);
      const actions = parseSophiaActions(turn.actions);
      onDirectives(actions.length > 0 ? actions : [directiveFromSentiment(text)]);
      onSpeech({ text: turn.reply, startedAt: Date.now() });
      setLines((current) => [...current, { id: `${id}-sophia`, role: "sophia", text: turn.reply } satisfies Line].slice(-12));
      if (turn.mode === "rules") {
        setNotice(turn.reason === "consent"
          ? "Cloud Sophia is off, so this reply stays on a simple reaction. What you type here can still be remembered."
          : "Sophia is reacting on this phone because the model is unavailable.");
      }
      await runTools(parseAvatarTools(turn.tools), text);
    } catch (error) {
      const reply = "I couldn't reach Sophia just now. I'm still here.";
      onDirectives([directiveFromSentiment(text)]);
      onSpeech({ text: reply, startedAt: Date.now() });
      setLines((current) => [...current, { id: `${id}-sophia`, role: "sophia", text: reply } satisfies Line].slice(-12));
      setNotice(error instanceof Error ? error.message : "Sophia could not reply.");
    } finally {
      setBusy(false);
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

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back"
        onPress={onExit}
        style={[styles.back, { top: chrome.backTop }]}
      >
        <Ionicons name="chevron-back" size={22} color={C.ink} />
      </Pressable>
      <View pointerEvents="box-none" style={[styles.panel, { top: chrome.top, bottom: chrome.bottom }]}>
        <View style={styles.glass}>
          <View style={styles.panelHead}>
            <Text style={styles.kicker}>Sophia</Text>
            <View style={styles.autoRow}>
              <Text style={styles.autoLabel}>Auto</Text>
              <Switch value={automatic} onValueChange={onAutomaticChange} />
            </View>
          </View>
          <ScrollView ref={messagesRef} style={styles.messages} contentContainerStyle={styles.messageContent} keyboardShouldPersistTaps="handled">
            {lines.length === 0 ? <Text style={styles.empty}>Talk to Sophia. She stands here with you, and the controls stay below her face.</Text> : null}
            {lines.map((line) => (
              <View key={line.id} style={[styles.bubble, line.role === "user" ? styles.mine : styles.hers]}>
                <Text style={[styles.bubbleText, line.role === "user" && styles.mineText]}>{line.text}</Text>
              </View>
            ))}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {CHIPS.map((chip) => (
              <Pressable key={chip.label} accessibilityRole="button" onPress={() => onDirectives([chip.directive])} style={styles.chip}>
                <Text style={styles.chipText}>{chip.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
          {pending ? (
            <View style={styles.confirm}>
              <Text style={styles.confirmText}>{confirmationCopy(pending)}</Text>
              <View style={styles.confirmRow}>
                <Pressable accessibilityRole="button" onPress={() => setPending(null)} style={styles.confirmNo}><Text style={styles.confirmNoText}>Not now</Text></Pressable>
                <Pressable accessibilityRole="button" onPress={() => { const tool = pending; setPending(null); void execute(tool, ""); }} style={styles.confirmYes}><Text style={styles.confirmYesText}>Confirm</Text></Pressable>
              </View>
            </View>
          ) : null}
          {themeOffer ? (
            <View style={styles.confirm}>
              <Text style={styles.confirmText}>Apply this theme on your account?</Text>
              <View style={styles.confirmRow}>
                <Pressable accessibilityRole="button" onPress={() => { themes.setPreview(null); setThemeOffer(null); }} style={styles.confirmNo}><Text style={styles.confirmNoText}>Keep preview</Text></Pressable>
                <Pressable accessibilityRole="button" onPress={() => void applyTheme()} style={styles.confirmYes}><Text style={styles.confirmYesText}>Apply</Text></Pressable>
              </View>
            </View>
          ) : null}
          {notice ? <Text style={styles.notice}>{notice}</Text> : null}
          <View style={styles.composer}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Talk to Sophia"
              placeholderTextColor={C.faint}
              style={styles.input}
              maxLength={4000}
              editable={!busy}
              onSubmitEditing={() => void send()}
            />
            <Pressable accessibilityRole="button" accessibilityLabel="Send to Sophia" onPress={() => void send()} style={styles.send}>
              <Ionicons name={busy ? "ellipsis-horizontal" : "arrow-up"} size={18} color="white" />
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

function lockDelay(value: string | number | boolean | null): LockDelayMs | null {
  return value === 0 || value === 30_000 || value === 60_000 ? value : null;
}

const styles = StyleSheet.create({
  back: {
    position: "absolute",
    left: 12,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,252,248,0.72)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.7)",
  },
  panel: { position: "absolute", left: 12, right: 12 },
  glass: {
    flex: 1,
    borderRadius: 24,
    padding: 12,
    backgroundColor: "rgba(255,252,248,0.78)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.66)",
  },
  panelHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  kicker: { color: C.ink, fontFamily: "Georgia", fontSize: 18 },
  autoRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  autoLabel: { color: C.muted, fontSize: 12 },
  messages: { flex: 1, marginTop: 8 },
  messageContent: { gap: 8, paddingBottom: 4 },
  empty: { color: C.muted, fontSize: 13, lineHeight: 18 },
  bubble: { maxWidth: "88%", borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 },
  hers: { alignSelf: "flex-start", backgroundColor: "rgba(255,255,255,0.55)" },
  mine: { alignSelf: "flex-end", backgroundColor: "rgba(109,85,165,0.82)" },
  bubbleText: { color: C.ink, fontSize: 14, lineHeight: 19 },
  mineText: { color: "white" },
  chips: { gap: 8, paddingVertical: 8 },
  chip: { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: "rgba(255,255,255,0.55)" },
  chipText: { color: C.ink, fontSize: 12, fontWeight: "700" },
  confirm: { gap: 8, padding: 10, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.62)" },
  confirmText: { color: C.ink, fontSize: 13, lineHeight: 18 },
  confirmRow: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  confirmNo: { paddingHorizontal: 12, paddingVertical: 8 },
  confirmNoText: { color: C.muted, fontWeight: "700" },
  confirmYes: { backgroundColor: C.purple, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  confirmYesText: { color: "white", fontWeight: "700" },
  notice: { color: C.muted, fontSize: 11, lineHeight: 15 },
  composer: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  input: {
    flex: 1,
    minHeight: 42,
    borderRadius: 16,
    paddingHorizontal: 12,
    backgroundColor: "rgba(255,255,255,0.7)",
    color: C.ink,
  },
  send: { width: 42, height: 42, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: C.purple },
});
