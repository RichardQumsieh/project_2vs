import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { api, type Conversation } from "./api";
import { useCallControls, useInCall } from "./call-session";
import { parseIds, parsePeople } from "./group-call-logic";
import { useColors } from "./theme";
import { t } from "./i18n";

type OngoingCall = {
  callId: string;
  mode: "audio" | "video";
  participants: ReturnType<typeof parsePeople>;
  joinedIds: string[];
  joined: boolean;
};

/** Shows "Group call in progress · Join" in a group chat while a call is live, for late join and rejoin. */
export function GroupCallBanner({ conversation, enabled }: { conversation: Conversation; enabled: boolean }) {
  const colors = useColors();
  const calls = useCallControls();
  const inCall = useInCall();
  const [ongoing, setOngoing] = useState<OngoingCall | null>(null);
  const [joining, setJoining] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const result = await api.groupCall(conversation.id);
      const call = result.call;
      if (!call) { setOngoing(null); return; }
      setOngoing({
        callId: call.callId,
        mode: call.mode === "video" ? "video" : "audio",
        participants: parsePeople(call.participants),
        joinedIds: parseIds(call.joinedIds) ?? [],
        joined: Boolean(call.joined),
      });
    } catch {
      // Older servers don't have this route; just show nothing.
      setOngoing(null);
    }
  }, [conversation.id]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const timer = setInterval(() => { if (AppState.currentState === "active") void refresh(); }, 8000);
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") void refresh(); });
    return () => { clearInterval(timer); sub.remove(); };
  }, [enabled, refresh, inCall]);

  if (!enabled || !ongoing || ongoing.joinedIds.length === 0) return null;
  if (ongoing.joined && inCall) return null;
  const label = t("groupCallBanner.ongoing", {
    mode: t(ongoing.mode === "video" ? "groupCallBanner.video" : "groupCallBanner.voice"),
    count: ongoing.joinedIds.length,
  });
  return (
    <View style={[styles.banner, { backgroundColor: colors.lilac, borderColor: colors.line }]} accessibilityLiveRegion="polite">
      <Ionicons name={ongoing.mode === "video" ? "videocam" : "call"} size={18} color={colors.purple} />
      <Text numberOfLines={2} style={[styles.text, { color: colors.ink }]}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("groupCallBanner.join")}
        disabled={joining || inCall}
        onPress={() => {
          setJoining(true);
          void calls.joinGroupCall(conversation, ongoing).catch(() => undefined).finally(() => { setJoining(false); void refresh(); });
        }}
        style={[styles.join, { backgroundColor: colors.purple, opacity: inCall ? 0.5 : 1 }]}
      >
        <Text style={styles.joinText}>{t("groupCallBanner.join")}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 12, marginTop: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  text: { flex: 1, fontSize: 13, fontWeight: "600" },
  join: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 14 },
  joinText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
});
