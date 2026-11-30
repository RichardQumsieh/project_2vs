/**
 * Sophia mobile — avatar bubble.
 *
 * Renders a user's avatar as a 3D Filament model when a blendshape .glb model
 * URL is available, falling back to the flat initials avatar otherwise. Shows a
 * live presence dot (talking / speaking / idle / offline) and can perform a
 * \"hop\" transition bounce when navigating between screens.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Avatar, C } from "../ui";
import { Avatar3D } from "./Avatar3D";
import {
  onPresenceChange,
  subscribeToPresence,
  unsubscribeFromPresence,
  type Presence,
} from "../presence";

export type AvatarBubbleProps = {
  title: string;
  /** 3D GLB model URL (bundled require or remote uri). */
  modelUrl?: string | null;
  size?: number;
  group?: boolean;
  userId?: string;
  presence?: Presence | null;
  /** When true, the avatar performs a hop bounce (used on page transitions). */
  hopping?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
};

export function AvatarBubble({
  title,
  modelUrl,
  size = 50,
  group = false,
  userId,
  presence: presenceProp,
  hopping = false,
  onPress,
  accessibilityLabel,
}: AvatarBubbleProps) {
  const [presence, setPresence] = useState<Presence | null>(presenceProp ?? null);
  const pulse = useRef(new Animated.Value(0)).current;
  const hop = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    setPresence(presenceProp ?? null);
  }, [presenceProp]);

  // Subscribe to live presence updates for this user.
  useEffect(() => {
    if (!userId) return;
    subscribeToPresence(userId);
    const stop = onPresenceChange((id, p) => {
      if (id === userId) setPresence(p);
    });
    return () => {
      unsubscribeFromPresence(userId);
      stop();
    };
  }, [userId]);

  // Pulse when talking/speaking; hop bounce when transitioning.
  useEffect(() => {
    const talking = presence?.avatarState === "talking" || presence?.avatarState === "speaking";
    if (talking) {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulse, { toValue: 1.06, duration: 700, useNativeDriver: true }),
          Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
        ]),
      ).start();
    } else {
      pulse.setValue(1);
    }
  }, [presence?.avatarState, pulse]);

  useEffect(() => {
    if (!hopping) return;
    Animated.sequence([
      Animated.timing(hop, { toValue: -14, duration: 180, useNativeDriver: true }),
      Animated.timing(hop, { toValue: 8, duration: 160, useNativeDriver: true }),
      Animated.timing(hop, { toValue: 0, duration: 160, useNativeDriver: true }),
    ]).start();
  }, [hopping, hop]);

  const transforms: any[] = [{ scale: pulse }];
  if (hopping) transforms.push({ translateY: hop });
  const avatarScale = { transform: transforms };

  const talking =
    presence?.avatarState === "talking" ||
    presence?.avatarState === "speaking" ||
    presence?.speaking === true;
  const online = presence?.status !== "offline";
  const dotColor = talking ? C.amber : online ? C.green : C.faint;

  const modelSource = modelUrl ? { uri: modelUrl } : undefined;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      onPress={onPress}
      style={styles.container}
    >
      <View style={[styles.wrap, avatarScale]}>
        {modelSource ? (
          <Avatar3D source={modelSource} size={size} animationIndex={talking ? 1 : 0} />
        ) : (
          <Avatar title={title} size={size} group={group} />
        )}
        <View style={[styles.presenceDot, { backgroundColor: dotColor }]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: "center", justifyContent: "center" },
  wrap: { position: "relative", alignItems: "center", justifyContent: "center" },
  presenceDot: {
    position: "absolute",
    right: -4,
    bottom: -4,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: C.green,
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
});
