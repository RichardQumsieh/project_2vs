import React, { useEffect, useState } from "react";
import { ActivityIndicator, SafeAreaView, StyleSheet, Text, View } from "react-native";
import { AvatarStage } from "./avatar-stage";
import type { AvatarAction } from "./avatar-director";
import { C } from "./ui";

const MOVEMENTS: AvatarAction[] = ["wave", "thinking", "hop", "dance", "listening", "calm"];
const HINTS = [
  "A curious question is often the first step to a clearer answer.",
  "Privacy gives trust the room it needs to grow.",
  "A thoughtful pause can be smarter than a hurried reply.",
  "Share your kindness freely; keep your private keys close.",
  "Rest is not wasted time. A rested mind sees more clearly.",
  "Listening well is one of intelligence’s gentlest superpowers.",
  "Good ideas grow stronger when we make space to think.",
];

export function LoadingExperience() {
  const [movementIndex, setMovementIndex] = useState(0);
  const [hintIndex, setHintIndex] = useState(0);

  useEffect(() => {
    const movementTimer = setInterval(
      () => setMovementIndex((current) => (current + 1) % MOVEMENTS.length),
      5000,
    );
    const hintTimer = setInterval(
      () => setHintIndex((current) => (current + 1) % HINTS.length),
      7200,
    );
    return () => {
      clearInterval(movementTimer);
      clearInterval(hintTimer);
    };
  }, []);

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.content}>
        <Text style={styles.eyebrow}>A MOMENT TO ARRIVE</Text>
        <View style={styles.stage}>
          <AvatarStage person={null} size={280} action={MOVEMENTS[movementIndex]} />
        </View>
        <Text accessibilityRole="header" style={styles.title}>Sophia</Text>
        <Text style={styles.subtitle}>A little wisdom, thoughtfully kept.</Text>
        <View style={styles.hintCard} accessibilityLiveRegion="polite">
          <Text style={styles.hintLabel}>A friendly thought</Text>
          <Text style={styles.hint}>{HINTS[hintIndex]}</Text>
        </View>
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={C.purple} />
          <Text style={styles.loading}>Preparing your private space</Text>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg, justifyContent: "center" },
  content: { alignItems: "center", paddingHorizontal: 26, paddingVertical: 20 },
  eyebrow: { color: C.muted, fontSize: 10, fontWeight: "700", letterSpacing: 2 },
  stage: {
    width: 280,
    height: 280,
    overflow: "hidden",
    borderRadius: 140,
    backgroundColor: C.lilac,
    marginTop: 16,
  },
  title: { color: C.ink, fontFamily: "Georgia", fontSize: 38, letterSpacing: 0.3, marginTop: 10 },
  subtitle: { color: C.muted, fontSize: 13, marginTop: 5 },
  hintCard: {
    width: "100%",
    minHeight: 88,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 18,
    backgroundColor: C.paper,
    paddingHorizontal: 18,
    paddingVertical: 14,
    marginTop: 24,
  },
  hintLabel: { color: C.purple, fontSize: 10, fontWeight: "700", letterSpacing: 1.1, textTransform: "uppercase" },
  hint: { color: C.ink, fontFamily: "Georgia", fontSize: 15, lineHeight: 22, textAlign: "center", marginTop: 6 },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: 9, marginTop: 22 },
  loading: { color: C.muted, fontSize: 12 },
});
