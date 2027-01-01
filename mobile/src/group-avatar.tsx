import { Image } from "expo-image";
import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { memberColor } from "../../frontend/lib/group-presentation";
import { groupInitials } from "./group-create-model";

/**
 * Group profile photo, or a colored initials avatar when the group has no photo
 * (or the photo can't be loaded).
 */
export function GroupAvatar({ conversationId, title, photoUrl, size }: {
  conversationId: string;
  title: string | null | undefined;
  photoUrl?: string | null;
  size: number;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [photoUrl]);
  if (photoUrl && !failed) {
    return (
      <Image
        accessibilityElementsHidden
        source={{ uri: photoUrl }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        contentFit="cover"
        transition={120}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <View style={[styles.fallback, { width: size, height: size, borderRadius: size / 2, backgroundColor: memberColor(conversationId) }]}>
      <Text style={[styles.initials, { fontSize: Math.max(11, Math.round(size * 0.36)) }]}>{groupInitials(title)}</Text>
    </View>
  );
}

/** Preview of a photo that was picked but not uploaded yet (local file uri). */
export function LocalGroupPhoto({ uri, size }: { uri: string; size: number }) {
  return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" />;
}

const styles = StyleSheet.create({
  fallback: { alignItems: "center", justifyContent: "center" },
  initials: { color: "#FFFFFF", fontWeight: "700" },
});
