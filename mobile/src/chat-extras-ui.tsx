/**
 * In-bubble pieces for reactions, polls, edits and translations. Motion is timing-based only
 * (no springs), so nothing wobbles.
 */
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useEffect } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn, FadeOut, LinearTransition, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { nextVote, parsePoll, quickReactions, type PollTally, type ReactionSummary } from "../../frontend/lib/chat-extras";
import { withAlpha } from "./color";
import { t } from "./i18n";
import { useColors } from "./theme";

const ease = Easing.out(Easing.cubic);
export const extrasLayout = LinearTransition.duration(220).easing(ease);

function tap() {
  void Haptics.selectionAsync().catch(() => undefined);
}

/** Reaction pills that sit just under a bubble. Tapping one toggles your own reaction. */
export function ReactionChips({ reactions, mine, onToggle }: { reactions: readonly ReactionSummary[]; mine: boolean; onToggle: (emoji: string) => void }) {
  const colors = useColors();
  if (!reactions.length) return null;
  return (
    <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)} layout={extrasLayout} style={[styles.chips, mine ? styles.chipsMine : styles.chipsPeer]}>
      {reactions.map((reaction) => (
        <Pressable
          key={reaction.emoji}
          accessibilityRole="button"
          accessibilityLabel={reaction.mine ? t("chatExtras.removeReaction", { emoji: reaction.emoji }) : t("chatExtras.reactWith", { emoji: reaction.emoji })}
          accessibilityState={{ selected: reaction.mine }}
          onPress={() => { tap(); onToggle(reaction.emoji); }}
          hitSlop={4}
          style={({ pressed }) => [
            styles.chip,
            { backgroundColor: colors.paper, borderColor: reaction.mine ? colors.purple : colors.line },
            reaction.mine && { backgroundColor: withAlpha(colors.purple, colors.scheme === "dark" ? 0.28 : 0.12) },
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.chipEmoji}>{reaction.emoji}</Text>
          {reaction.count > 1 ? <Text style={[styles.chipCount, { color: reaction.mine ? colors.purple : colors.muted }]}>{reaction.count}</Text> : null}
        </Pressable>
      ))}
    </Animated.View>
  );
}

/** The emoji row at the top of the long-press sheet. */
export function QuickReactionBar({ current, onPick, onMore }: { current?: string; onPick: (emoji: string) => void; onMore?: () => void }) {
  const colors = useColors();
  // Your current reaction stays visible even when it came from the full picker.
  const row: readonly string[] = current && !(quickReactions as readonly string[]).includes(current) ? [...quickReactions, current] : quickReactions;
  const compact = row.length + (onMore ? 1 : 0) > 7;
  return (
    <View style={[styles.quickBar, { backgroundColor: colors.bg, borderColor: colors.line }]} accessibilityRole="toolbar" accessibilityLabel={t("chatExtras.react")}>
      {row.map((emoji, index) => (
        <Animated.View key={emoji} entering={FadeIn.duration(160).delay(index * 24)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={current === emoji ? t("chatExtras.removeReaction", { emoji }) : t("chatExtras.reactWith", { emoji })}
            accessibilityState={{ selected: current === emoji }}
            onPress={() => { tap(); onPick(emoji); }}
            style={({ pressed }) => [styles.quickButton, compact && styles.quickCompact, current === emoji && { backgroundColor: withAlpha(colors.purple, 0.16) }, pressed && styles.pressed]}
          >
            <Text style={styles.quickEmoji}>{emoji}</Text>
          </Pressable>
        </Animated.View>
      ))}
      {onMore ? (
        <Animated.View entering={FadeIn.duration(160).delay(row.length * 24)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("emoji.moreReactions")}
            onPress={() => { tap(); onMore(); }}
            style={({ pressed }) => [styles.quickButton, compact && styles.quickCompact, { backgroundColor: withAlpha(colors.purple, 0.1) }, pressed && styles.pressed]}
          >
            <Ionicons name="add" size={24} color={colors.purple} />
          </Pressable>
        </Animated.View>
      ) : null}
    </View>
  );
}

function PollBar({ share, color }: { share: number; color: string }) {
  const width = useSharedValue(0);
  useEffect(() => {
    width.value = withTiming(share, { duration: 320, easing: ease });
  }, [share, width]);
  const style = useAnimatedStyle(() => ({ width: (width.value * 100) + "%" }));
  return <Animated.View style={[styles.pollFill, { backgroundColor: color }, style]} />;
}

/** A poll inside a bubble: tap an option to vote; results fill in smoothly. */
export function PollCard({ plaintext, tally, fromMe, ink, onVote }: { plaintext: string; tally?: PollTally; fromMe: boolean; ink?: string; onVote: (choices: number[]) => void }) {
  const colors = useColors();
  const poll = parsePoll(plaintext);
  if (!poll) return null;
  const counts = tally?.counts ?? poll.options.map(() => 0);
  const mineChoices = tally?.mine ?? [];
  const voters = tally?.voters ?? 0;
  const total = counts.reduce((sum, count) => sum + count, 0);
  const text = ink ?? (fromMe ? colors.mineInk : colors.ink);
  const soft = withAlpha(text, 0.14);
  const fill = withAlpha(fromMe ? colors.mineInk : colors.purple, 0.22);
  return (
    <View style={styles.poll}>
      <View style={styles.pollHead}>
        <Ionicons name="stats-chart" size={14} color={text} />
        <Text style={[styles.pollQuestion, { color: text }]}>{poll.question}</Text>
      </View>
      <Text style={[styles.pollHint, { color: withAlpha(text, 0.7) }]}>{poll.multi ? t("chatExtras.pollPickMany") : t("chatExtras.pollPickOne")}</Text>
      {poll.options.map((option, index) => {
        const chosen = mineChoices.includes(index);
        const share = total ? (counts[index] ?? 0) / Math.max(1, voters) : 0;
        return (
          <Pressable
            key={option + index}
            accessibilityRole={poll.multi ? "checkbox" : "radio"}
            accessibilityState={{ checked: chosen }}
            accessibilityLabel={t("chatExtras.pollVoteFor", { option })}
            onPress={() => { tap(); onVote(nextVote(poll, mineChoices, index)); }}
            style={({ pressed }) => [styles.pollOption, { borderColor: chosen ? text : soft }, pressed && styles.pressed]}
          >
            <PollBar share={Math.min(1, share)} color={fill} />
            <View style={[styles.pollMark, { borderColor: text, borderRadius: poll.multi ? 5 : 9 }, chosen && { backgroundColor: text }]}>
              {chosen ? <Ionicons name="checkmark" size={11} color={fromMe ? colors.mine : colors.paper} /> : null}
            </View>
            <Text style={[styles.pollOptionText, { color: text }]} numberOfLines={3}>{option}</Text>
            <Text style={[styles.pollCount, { color: withAlpha(text, 0.75) }]}>{counts[index] ?? 0}</Text>
          </Pressable>
        );
      })}
      <Text style={[styles.pollHint, { color: withAlpha(text, 0.7) }]}>
        {voters === 0 ? t("chatExtras.pollNoVotes") : voters === 1 ? t("chatExtras.pollOneVote") : t("chatExtras.pollVotes", { count: voters })}
      </Text>
    </View>
  );
}

export type TranslationState = {
  status: "loading" | "ready" | "error";
  text?: string;
  showing: boolean;
  error?: string;
  engine?: "mlkit" | "sophia";
  polishing?: boolean;
};

/** Translation footer/block with "Translated · Show original" toggle and opt-in "Better translation". */
export function TranslationBlock({
  state,
  ink,
  inlinePrimary = false,
  onToggle,
  onRetry,
  onBetterTranslation,
}: {
  state: TranslationState;
  ink: string;
  inlinePrimary?: boolean;
  onToggle: () => void;
  onRetry: () => void;
  onBetterTranslation?: () => void;
}) {
  const label = state.engine === "sophia" ? t("autoTranslate.polishedLabel") : t("autoTranslate.translatedLabel");
  return (
    <Animated.View entering={FadeIn.duration(200)} layout={extrasLayout} style={[styles.translation, { borderTopColor: withAlpha(ink, 0.18) }]}>
      {state.status === "loading" ? (
        <View style={styles.translationRow}>
          <ActivityIndicator size="small" color={ink} />
          <Text style={[styles.translationMeta, { color: withAlpha(ink, 0.75) }]}>
            {state.polishing ? t("autoTranslate.polishing") : t("chatExtras.translating")}
          </Text>
        </View>
      ) : state.status === "error" ? (
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.translationRow}>
          <Ionicons name="refresh" size={13} color={ink} />
          <Text style={[styles.translationMeta, { color: withAlpha(ink, 0.8) }]}>{state.error ?? t("chatExtras.assistFailed")} · {t("chatExtras.tryAgain")}</Text>
        </Pressable>
      ) : (
        <>
          {state.showing && !inlinePrimary ? <Text selectable style={[styles.translationText, { color: ink }]}>{state.text}</Text> : null}
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <Pressable accessibilityRole="button" onPress={onToggle} hitSlop={6} style={styles.translationRow}>
              <Ionicons name="language" size={13} color={withAlpha(ink, 0.75)} />
              <Text style={[styles.translationMeta, { color: withAlpha(ink, 0.75) }]}>
                {state.showing ? `${label} · ${t("autoTranslate.showOriginal")}` : t("autoTranslate.showTranslation")}
              </Text>
            </Pressable>
            {state.showing && state.engine === "mlkit" && onBetterTranslation ? (
              <Pressable accessibilityRole="button" onPress={onBetterTranslation} hitSlop={6} style={styles.translationRow}>
                <Ionicons name="sparkles-outline" size={12} color={withAlpha(ink, 0.8)} />
                <Text style={[styles.translationMeta, { color: withAlpha(ink, 0.85) }]}>
                  {t("autoTranslate.betterTranslation")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 3, marginBottom: 2, paddingHorizontal: 6, zIndex: 2 },
  chipsMine: { justifyContent: "flex-end" },
  chipsPeer: { justifyContent: "flex-start", paddingStart: 42 },
  chip: { minHeight: 24, paddingHorizontal: 7, borderRadius: 12, borderWidth: 1, flexDirection: "row", alignItems: "center", gap: 3 },
  chipEmoji: { fontSize: 13, lineHeight: 17 },
  chipCount: { fontSize: 11, fontWeight: "700" },
  pressed: { opacity: 0.72 },
  quickBar: { flexDirection: "row", justifyContent: "space-between", alignSelf: "stretch", borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 6, paddingVertical: 4, marginBottom: 8 },
  quickButton: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  quickCompact: { width: 40, height: 40, borderRadius: 20 },
  quickEmoji: { fontSize: 26 },
  poll: { minWidth: 220, gap: 7, paddingVertical: 2 },
  pollHead: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  pollQuestion: { flex: 1, fontSize: 15, lineHeight: 20, fontWeight: "700" },
  pollHint: { fontSize: 11 },
  pollOption: { minHeight: 40, borderWidth: 1, borderRadius: 12, overflow: "hidden", flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 8 },
  pollFill: { position: "absolute", top: 0, bottom: 0, start: 0 },
  pollMark: { width: 18, height: 18, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  pollOptionText: { flex: 1, fontSize: 14, lineHeight: 19 },
  pollCount: { fontSize: 12, fontWeight: "700", minWidth: 14, textAlign: "right" },
  translation: { marginTop: 6, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, gap: 4 },
  translationRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  translationText: { fontSize: 15, lineHeight: 21 },
  translationMeta: { fontSize: 11, fontWeight: "600" },
});
