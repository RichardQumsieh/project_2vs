import React from "react";
import { StyleSheet, Text, View, type TextStyle, type ViewStyle } from "react-native";
import { statusLabel, visibleStatus, type ProfileStatus } from "../../frontend/lib/profile-status";
import { useColors } from "./theme";

/** A person's status as one quiet line ("🌴 On vacation"), or nothing when there is none. */
export function StatusLine({ status, color, size = 12, max, style, lines = 1 }: {
  status?: ProfileStatus | null;
  color?: string;
  size?: number;
  /** Character cap on top of the layout's own ellipsis, for tight rows. */
  max?: number;
  style?: TextStyle;
  lines?: number;
}) {
  const colors = useColors();
  const label = statusLabel(status, { max });
  if (!label) return null;
  return <Text
    numberOfLines={lines}
    ellipsizeMode="tail"
    accessibilityLabel={"Status: " + label}
    style={[styles.line, { color: color ?? colors.muted, fontSize: size, lineHeight: Math.round(size * 1.35) }, style]}
  >{label}</Text>;
}

/** The rounded status chip used on profile and contact cards. */
export function StatusPill({ status, style }: { status?: ProfileStatus | null; style?: ViewStyle }) {
  const colors = useColors();
  const visible = visibleStatus(status);
  if (!visible) return null;
  return <View style={[styles.pill, { backgroundColor: colors.paper, borderColor: colors.line }, style]}>
    {visible.emoji ? <Text style={styles.pillEmoji}>{visible.emoji}</Text> : null}
    {visible.text ? <Text numberOfLines={2} style={[styles.pillText, { color: colors.ink }]}>{visible.text}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  line: { flexShrink: 1, fontWeight: "500" },
  pill: { flexDirection: "row", alignItems: "center", gap: 7, alignSelf: "center", maxWidth: "100%", paddingHorizontal: 13, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  pillEmoji: { fontSize: 15 },
  pillText: { fontSize: 13.5, lineHeight: 18, fontWeight: "600", flexShrink: 1 },
});
