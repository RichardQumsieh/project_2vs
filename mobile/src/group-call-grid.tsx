import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { RTCView } from "react-native-webrtc";
import { groupGridLayout, personName, resolveCallAvatar } from "./group-call-logic";
import { API_URL } from "./api";
import { t } from "./i18n";

export type GroupTile = {
  id: string;
  person: { displayName: string | null; username: string; avatarUrl?: string | null } | null;
  url: string | null;
  self?: boolean;
  muted: boolean;
  cameraOff: boolean;
  speaking: boolean;
  ringing?: boolean;
};

function TileAvatar({ tile, size }: { tile: GroupTile; size: number }) {
  const [failed, setFailed] = useState(false);
  const uri = resolveCallAvatar(tile.person?.avatarUrl, API_URL);
  const name = personName(tile.person) || "?";
  if (uri && !failed) {
    return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" onError={() => setFailed(true)} accessibilityIgnoresInvertColors />;
  }
  return (
    <View style={[styles.initialsWrap, { width: size, height: size, borderRadius: size / 2 }]}>
      <Text style={[styles.initials, { fontSize: size * 0.38 }]}>{name.charAt(0).toUpperCase()}</Text>
    </View>
  );
}

/**
 * Group call grid for 1 to 8 tiles. Video tiles render only while the call is on screen and the app
 * is in the foreground (renderVideo), which saves battery and CPU when minimized or backgrounded.
 */
export function GroupCallGrid({ tiles, video, renderVideo }: { tiles: GroupTile[]; video: boolean; renderVideo: boolean }) {
  const shown = tiles.slice(0, 8);
  const layout = groupGridLayout(shown.length);
  return (
    <View style={styles.grid}>
      {shown.map((tile, index) => {
        const lastOdd = layout.columns === 2 && shown.length % 2 === 1 && index === shown.length - 1 && shown.length > 2;
        const width = lastOdd || layout.columns === 1 ? "100%" : "50%";
        const showVideo = video && Boolean(tile.url) && !tile.cameraOff && renderVideo;
        const name = tile.self ? t("callSession.you") : personName(tile.person) || t("callSession.participant");
        return (
          <View
            key={tile.id}
            style={[styles.cell, { width, height: `${100 / layout.rows}%` }]}
            accessibilityLabel={`${name}${tile.muted ? ", " + t("callSession.muted") : ""}${tile.speaking ? ", " + t("callSession.speaking") : ""}`}
          >
            <View style={[styles.tile, tile.speaking && styles.speaking]}>
              {showVideo ? (
                <RTCView streamURL={tile.url!} style={StyleSheet.absoluteFill} objectFit="cover" mirror={Boolean(tile.self)} zOrder={tile.self ? 1 : 0} />
              ) : (
                <View style={styles.avatarCenter}>
                  <TileAvatar tile={tile} size={layout.rows >= 3 ? 52 : 76} />
                  {video && tile.cameraOff ? <Ionicons name="videocam-off" size={16} color="#E0F2FE" style={styles.cameraOff} /> : null}
                </View>
              )}
              <View style={styles.caption}>
                {tile.muted ? <Ionicons name="mic-off" size={12} color="#FCA5A5" /> : null}
                <Text numberOfLines={1} style={styles.name}>{name}</Text>
                {tile.ringing ? <Text style={styles.ringing}>{t("callSession.ringingShort")}</Text> : null}
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flex: 1, flexDirection: "row", flexWrap: "wrap" },
  cell: { padding: 3 },
  tile: { flex: 1, borderRadius: 16, overflow: "hidden", backgroundColor: "rgba(16,22,42,0.85)", borderWidth: 2, borderColor: "rgba(103,232,249,0.25)", alignItems: "stretch", justifyContent: "center" },
  speaking: { borderColor: "#34D399" },
  avatarCenter: { alignItems: "center", justifyContent: "center", flex: 1 },
  initialsWrap: { backgroundColor: "rgba(30,24,58,0.95)", alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: "rgba(103,232,249,0.7)" },
  initials: { color: "#F4F7FF", fontFamily: "Georgia" },
  cameraOff: { position: "absolute", bottom: 10 },
  caption: { position: "absolute", left: 6, right: 6, bottom: 6, flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(5,6,15,0.55)", borderRadius: 10, paddingHorizontal: 6, paddingVertical: 2 },
  name: { color: "#FFFFFF", fontSize: 12, fontWeight: "600", flexShrink: 1 },
  ringing: { color: "#A5F3FC", fontSize: 10 },
});
