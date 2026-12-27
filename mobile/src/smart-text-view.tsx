/**
 * Renders smart text: links open in the in-app browser, @mentions are highlighted. Parsing lives in
 * smart-text.ts so Glows and Pulse can reuse it. Also the "@" suggestion list composers show.
 */
import * as Haptics from "expo-haptics";
import * as WebBrowser from "expo-web-browser";
import React, { createContext, useContext, useMemo } from "react";
import { I18nManager, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition, Easing } from "react-native-reanimated";
import { bidiParts, bidiText, directionStyle } from "./bidi";
import { withAlpha } from "./color";
import { t } from "./i18n";
import { safeLinkUrl, smartParts, type MentionCandidate } from "./smart-text";
import { useColors, type Palette } from "./theme";

/** Usernames of the people in the current chat, so only real members are highlighted. */
export const SmartTextMembers = createContext<readonly string[] | undefined>(undefined);

export async function openSmartLink(url: string, colors?: Pick<Palette, "bg" | "purple">) {
  const safe = safeLinkUrl(url);
  if (!safe) return;
  try {
    await WebBrowser.openBrowserAsync(safe, {
      ...(colors ? { toolbarColor: colors.bg, controlsColor: colors.purple } : {}),
      enableBarCollapsing: true,
      showTitle: true,
      presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
    });
  } catch {
    // The in-app browser is unavailable (rare); nothing else to do.
  }
}

export function SmartText({ text, style, linkColor, mentionColor, selectable, numberOfLines, usernames }: {
  text: string;
  style?: StyleProp<TextStyle>;
  linkColor?: string;
  mentionColor?: string;
  selectable?: boolean;
  numberOfLines?: number;
  /** Overrides the chat's member list from SmartTextMembers. */
  usernames?: readonly string[];
}) {
  const colors = useColors();
  const members = useContext(SmartTextMembers);
  const known = usernames ?? members;
  const parts = useMemo(() => bidiParts(text, smartParts(text, known ? { usernames: known } : {})), [text, known]);
  const dirStyle = directionStyle(text, I18nManager.isRTL);
  if (!parts.some((part) => part.kind !== "text")) return <Text selectable={selectable} style={[style, dirStyle]} numberOfLines={numberOfLines}>{bidiText(text)}</Text>;
  const link = linkColor ?? colors.purple;
  const mention = mentionColor ?? link;
  return <Text selectable={selectable} style={[style, dirStyle]} numberOfLines={numberOfLines}>
    {parts.map((part, index) => {
      if (part.kind === "text") return part.text;
      if (part.kind === "link") {
        return <Text
          key={index}
          accessibilityRole="link"
          accessibilityLabel={t("smartText.openLink", { url: part.text })}
          suppressHighlighting={false}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            void openSmartLink(part.url, colors);
          }}
          style={[styles.link, { color: link, textDecorationColor: withAlpha(link, 0.6) }]}
        >{part.text}</Text>;
      }
      return <Text key={index} accessibilityLabel={t("smartText.mentioned", { name: part.username })}
        style={[styles.mention, { color: mention, backgroundColor: withAlpha(mention, 0.14) }]}>{part.text}</Text>;
    })}
  </Text>;
}

/** The list that slides in above a composer while someone types "@". */
export function MentionSuggestions<T extends MentionCandidate>({ members, onPick }: { members: readonly T[]; onPick: (member: T) => void }) {
  const colors = useColors();
  if (!members.length) return null;
  return <Animated.View
    entering={FadeIn.duration(160)}
    exiting={FadeOut.duration(120)}
    layout={LinearTransition.duration(180).easing(Easing.out(Easing.cubic))}
    style={[styles.list, { backgroundColor: colors.paper, borderColor: colors.line }]}
    accessibilityLabel={t("smartText.mentionList")}
  >
    <ScrollView keyboardShouldPersistTaps="always" nestedScrollEnabled>
      {members.map((member) => {
        const name = member.displayName?.trim() || member.username;
        return <Pressable
          key={member.username}
          accessibilityRole="button"
          accessibilityLabel={t("smartText.mentionPerson", { name })}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            onPick(member);
          }}
          style={({ pressed }) => [styles.item, { borderBottomColor: colors.line }, pressed && { backgroundColor: withAlpha(colors.purple, 0.1) }]}
        >
          <View style={[styles.avatar, { backgroundColor: withAlpha(colors.purple, 0.16) }]}>
            <Text style={[styles.avatarText, { color: colors.purple }]}>{Array.from(name)[0]?.toUpperCase() ?? "@"}</Text>
          </View>
          <View style={styles.names}>
            <Text style={[styles.name, { color: colors.ink }]} numberOfLines={1}>{name}</Text>
            <Text style={[styles.handle, { color: colors.muted }]} numberOfLines={1}>@{member.username}</Text>
          </View>
        </Pressable>;
      })}
    </ScrollView>
  </Animated.View>;
}

const styles = StyleSheet.create({
  link: { textDecorationLine: "underline" },
  mention: { fontWeight: "700", borderRadius: 4 },
  list: { maxHeight: 216, borderRadius: 16, borderWidth: 1, overflow: "hidden", marginBottom: 6 },
  item: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  avatar: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 14, fontWeight: "700" },
  names: { flex: 1, minWidth: 0 },
  name: { fontSize: 14, fontWeight: "600", textAlign: "left" },
  handle: { fontSize: 12, textAlign: "left" },
});
