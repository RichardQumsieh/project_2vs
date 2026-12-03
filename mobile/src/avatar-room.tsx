import React from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import type { AvatarAction } from "./avatar-director";
import { C } from "./ui";

const ACTIONS: Array<{ action: AvatarAction; label: string }> = [
  { action: "idle", label: "Idle" },
  { action: "walking", label: "Walk" },
  { action: "wave", label: "Wave" },
  { action: "listening", label: "Listen" },
  { action: "talking", label: "Talk gesture" },
  { action: "dance", label: "Dance" },
  { action: "hop", label: "Hop" },
  { action: "thinking", label: "Think" },
  { action: "calm", label: "Breathe" },
];

export function AvatarRoom({
  action,
  automatic,
  onAction,
  onAutomaticChange,
}: {
  action: AvatarAction;
  automatic: boolean;
  onAction: (action: AvatarAction) => void;
  onAutomaticChange: (enabled: boolean) => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.title}>A little life, on your terms</Text>
      <Text style={styles.description}>
        The movement director runs on this device. It uses app navigation and your chosen actions, not the contents of private chats.
      </Text>
      <View style={styles.toggleRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.toggleTitle}>Automatic movement</Text>
          <Text style={styles.description}>Walks during app transitions and reacts to the current screen.</Text>
        </View>
        <Switch value={automatic} onValueChange={onAutomaticChange} />
      </View>
      <Text style={styles.label}>Choose a movement</Text>
      <View style={styles.actions}>
        {ACTIONS.map((item) => (
          <Pressable
            key={item.action}
            accessibilityRole="button"
            accessibilityState={{ selected: action === item.action }}
            onPress={() => onAction(item.action)}
            style={[styles.action, action === item.action && styles.actionSelected]}
          >
            <Text style={[styles.actionText, action === item.action && styles.actionTextSelected]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.note}>
        This character has body-motion clips, including walking, jumping, waving, dancing, and a talking gesture. The supplied rig has no facial animation data, so it cannot lip-sync or blink yet.
      </Text>
      <Text style={styles.note}>
        If 3D cannot initialize, the app falls back to the profile photo or initials. The avatar is kept out of the message list and composer.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 18, gap: 16, paddingBottom: 36 },
  title: { color: C.ink, fontFamily: "Georgia", fontSize: 24 },
  description: { color: C.muted, fontSize: 13, lineHeight: 19 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 },
  toggleTitle: { color: C.ink, fontSize: 15, fontWeight: "700" },
  label: { color: C.muted, fontSize: 11, fontWeight: "700", letterSpacing: 0.8, textTransform: "uppercase" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  action: { minHeight: 40, justifyContent: "center", borderRadius: 20, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14 },
  actionSelected: { backgroundColor: C.purple, borderColor: C.purple },
  actionText: { color: C.ink, fontSize: 13 },
  actionTextSelected: { color: "white", fontWeight: "700" },
  note: { color: C.muted, fontSize: 12, lineHeight: 18 },
});
