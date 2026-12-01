import React, { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { SvgXml } from "react-native-svg";
import type { ThemeWallpaper as Wallpaper } from "../../frontend/lib/themes/tokens";
import { wallpaperSvg } from "../../frontend/lib/themes/wallpaper";

export function ThemeWallpaper({ wallpaper, scrim }: { wallpaper: Wallpaper; scrim: string }) {
  const [size, setSize] = useState({ width: 360, height: 720 });
  const xml = useMemo(
    () => wallpaperSvg(wallpaper, Math.max(1, Math.round(size.width)), Math.max(1, Math.round(size.height))),
    [size.height, size.width, wallpaper],
  );
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((current) => (current.width === width && current.height === height ? current : { width, height }));
      }}
    >
      <SvgXml xml={xml} width={size.width} height={size.height} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: scrim, opacity: 0.62 }]} />
    </View>
  );
}
