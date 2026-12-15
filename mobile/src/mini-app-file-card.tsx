import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import type { MiniAppDefinition, MiniAppFileRef } from "../../frontend/lib/living/ui-spec";
import { MiniAppCard } from "./mini-app-card";
import { nativeLoadMiniApp } from "./mini-app-transfer-native";
import { useColors } from "./theme";
import { t } from "./i18n";

/**
 * A mini-app that arrived as an encrypted attachment. Your own load straight away; one from
 * someone else downloads and starts only after a tap, like an inline mini-app from them.
 */
export function MiniAppFileCard({ conversationId, fileRef, fromMe, width }: { conversationId: string; fileRef: MiniAppFileRef; fromMe: boolean; width: number }) {
  const colors = useColors();
  const [app, setApp] = useState<MiniAppDefinition | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setState("loading");
    nativeLoadMiniApp(conversationId, fileRef).then((loaded) => { setApp(loaded); setState("idle"); }, (failure: unknown) => {
      setError(failure instanceof Error ? failure.message : t("miniAppFileCard.couldnTOpenThis"));
      setState("failed");
    });
  }, [conversationId, fileRef]);
  useEffect(() => { if (fromMe || fileRef.author === "builtin") load(); }, [fromMe, fileRef.author, load]);
  if (app) return <MiniAppCard app={app} conversationId={conversationId} autoStart width={width} />;
  return <View style={[styles.card, { width, borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
    <View style={styles.head}>
      <Text style={styles.emoji}>{fileRef.emoji}</Text>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={[styles.name, { color: colors.ink }]}>{fileRef.name}</Text>
        {fileRef.description ? <Text numberOfLines={2} style={[styles.desc, { color: colors.muted }]}>{fileRef.description}</Text> : null}
      </View>
    </View>
    <View style={styles.meta}>
      <Ionicons name="lock-closed" size={12} color={colors.green} />
      <Text style={[styles.metaText, { color: colors.muted }]}>{t("miniAppFileCard.encryptedMiniApp")}{" "}{Math.max(1, Math.round(fileRef.file.bytes / 1024))}{" "}{t("miniAppFileCard.kb")}</Text>
    </View>
    {state === "failed" ? <Text style={[styles.error, { color: colors.red }]}>{error}</Text> : null}
    <Pressable accessibilityRole="button" accessibilityLabel={"Open " + fileRef.name} disabled={state === "loading"} onPress={load}
      style={({ pressed }) => [styles.open, { backgroundColor: colors.purple }, pressed && { opacity: 0.8 }]}>
      {state === "loading" ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.openText}>{state === "failed" ? t("app.tryAgain") : t("miniAppCard.openMiniApp")}</Text>}
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, padding: 12, gap: 8 },
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
  emoji: { fontSize: 26 },
  name: { fontSize: 15, fontWeight: "800" },
  desc: { fontSize: 12, marginTop: 2 },
  meta: { flexDirection: "row", alignItems: "center", gap: 4 },
  metaText: { fontSize: 11, fontWeight: "600" },
  error: { fontSize: 12 },
  open: { minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  openText: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
});
