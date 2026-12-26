import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React from "react";
import { StyleSheet, View } from "react-native";
import { useColors } from "./theme";

/**
 * Auto-generated mosaic cover from up to 4 track artworks.
 * - 0 artworks: calm glass icon tile
 * - 1 artwork: full bleed cover
 * - 2-3 artworks: clean split tiles
 * - 4 artworks: crisp 2x2 mosaic grid
 */
export function PlaylistMosaic({
  artworks,
  size = 56,
  radius = 14,
}: {
  artworks: ReadonlyArray<string>;
  size?: number;
  radius?: number;
}) {
  const colors = useColors();
  const valid = artworks.filter((u) => typeof u === "string" && u.trim().length > 0).slice(0, 4);
  const half = size / 2;

  if (valid.length === 0) {
    return (
      <View
        style={[
          styles.frame,
          styles.empty,
          {
            width: size,
            height: size,
            borderRadius: radius,
            backgroundColor: colors.lilac,
            borderColor: colors.line,
          },
        ]}
      >
        <Ionicons name="musical-notes" size={Math.max(18, Math.round(size * 0.42))} color={colors.purple} />
      </View>
    );
  }

  if (valid.length === 1) {
    return (
      <View
        style={[
          styles.frame,
          { width: size, height: size, borderRadius: radius, borderColor: colors.line },
        ]}
      >
        <Image source={{ uri: valid[0] }} style={{ width: size, height: size }} contentFit="cover" />
      </View>
    );
  }

  if (valid.length === 2) {
    return (
      <View
        style={[
          styles.frame,
          styles.row,
          { width: size, height: size, borderRadius: radius, borderColor: colors.line },
        ]}
      >
        <Image source={{ uri: valid[0] }} style={{ width: half, height: size }} contentFit="cover" />
        <Image source={{ uri: valid[1] }} style={{ width: half, height: size }} contentFit="cover" />
      </View>
    );
  }

  const cells = valid.length === 3 ? [valid[0], valid[1], valid[2], valid[0]] : valid;

  return (
    <View
      style={[
        styles.frame,
        { width: size, height: size, borderRadius: radius, borderColor: colors.line },
      ]}
    >
      <View style={styles.row}>
        <Image source={{ uri: cells[0] }} style={{ width: half, height: half }} contentFit="cover" />
        <Image source={{ uri: cells[1] }} style={{ width: half, height: half }} contentFit="cover" />
      </View>
      <View style={styles.row}>
        <Image source={{ uri: cells[2] }} style={{ width: half, height: half }} contentFit="cover" />
        <Image source={{ uri: cells[3] }} style={{ width: half, height: half }} contentFit="cover" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
  },
  empty: {
    alignItems: "center",
    justifyContent: "center",
  },
  row: {
    flexDirection: "row",
  },
});
