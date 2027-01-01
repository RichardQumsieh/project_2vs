import { Image } from "expo-image";
import React, { useEffect, useState } from "react";
import { Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { API_URL } from "./api";
import { glowAvatarInitial, resolveGlowAvatarUrl, type GlowPerson } from "./glows-model";

/** A person's current profile photo in any Glow screen; initials when there is no photo to show. */
export function GlowAvatar({ person, size, radius, dim, style, textStyle }: {
  person: Pick<GlowPerson, "username" | "displayName" | "avatarUrl">;
  size: number;
  radius: number;
  dim?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}) {
  const uri = resolveGlowAvatarUrl(person.avatarUrl, API_URL);
  return <View style={[style, { overflow: "hidden" }, dim ? { opacity: 0.85 } : null]}>
    {uri
      ? <GlowPhoto key={person.username + "|" + uri} uri={uri} size={size} radius={radius} fallback={glowAvatarInitial(person)} textStyle={textStyle} />
      : <Text style={textStyle}>{glowAvatarInitial(person)}</Text>}
  </View>;
}

function GlowPhoto({ uri, size, radius, fallback, textStyle }: {
  uri: string; size: number; radius: number; fallback: string; textStyle?: StyleProp<TextStyle>;
}) {
  const [attempts, setAttempts] = useState(0);
  const [retry, setRetry] = useState(false);
  useEffect(() => {
    if (attempts !== 1 || retry) return;
    // A brief network failure gets one more try before initials replace the photo.
    const timer = setTimeout(() => setRetry(true), 800);
    return () => clearTimeout(timer);
  }, [attempts, retry]);

  if (attempts >= 2) return <Text style={textStyle}>{fallback}</Text>;
  return <Image
    key={retry ? "retry" : "first"}
    source={{ uri }}
    recyclingKey={uri}
    style={{ position: "absolute", top: 0, left: 0, width: size, height: size, borderRadius: radius }}
    contentFit="cover"
    cachePolicy="memory-disk"
    transition={150}
    onError={() => setAttempts(retry ? 2 : 1)}
    accessibilityIgnoresInvertColors
  />;
}
