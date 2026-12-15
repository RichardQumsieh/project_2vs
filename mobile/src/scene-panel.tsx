/**
 * Avatar Studio scene editor: presets plus every custom parameter Sophia can
 * set, applied live to the 3D stage and saved to the account on Done.
 */

import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import React, { useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown, ReduceMotion } from "react-native-reanimated";
import {
  normalizeScene,
  SCENE_MOODS,
  SCENE_PRESET_IDS,
  SCENE_PRESETS,
  SCENE_WEATHER,
  type StudioScene,
} from "../../frontend/lib/sophia/studio-scene";
import { withAlpha } from "./color";
import { useColors, type Palette } from "./theme";
import { t } from "./i18n";

type NumericKey = "intensity" | "wind" | "fogDensity" | "wetness" | "clouds" | "lightning" | "lightIntensity";

const STEPPERS: Array<{ key: NumericKey; label: string; min: number; max: number; step: number; format: (value: number) => string }> = [
  { key: "intensity", label: t("scenePanel.weatherAmount"), min: 0, max: 1, step: 0.1, format: (v) => `${Math.round(v * 100)}%` },
  { key: "wind", label: t("scenePanel.wind"), min: -1, max: 1, step: 0.1, format: (v) => (v === 0 ? "Calm" : `${v > 0 ? "→" : "←"} ${Math.round(Math.abs(v) * 100)}%`) },
  { key: "fogDensity", label: t("scenePanel.fog"), min: 0, max: 1, step: 0.1, format: (v) => `${Math.round(v * 100)}%` },
  { key: "clouds", label: t("scenePanel.clouds"), min: 0, max: 1, step: 0.1, format: (v) => `${Math.round(v * 100)}%` },
  { key: "wetness", label: t("scenePanel.wetFloor"), min: 0, max: 1, step: 0.1, format: (v) => `${Math.round(v * 100)}%` },
  { key: "lightning", label: t("scenePanel.lightning"), min: 0, max: 12, step: 1, format: (v) => (v === 0 ? "Off" : `${v}/min`) },
  { key: "lightIntensity", label: t("app.light"), min: 0.2, max: 2, step: 0.1, format: (v) => `${Math.round(v * 100)}%` },
];

const WEATHER_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  none: "remove-circle-outline", rain: "rainy-outline", snow: "snow-outline", fireflies: "sparkles-outline", stars: "star-outline", dust: "partly-sunny-outline",
};

const tap = () => void Haptics.selectionAsync().catch(() => undefined);

export function ScenePanel({
  scene,
  onPreview,
  onDone,
  onCancel,
  bottom,
}: {
  scene: StudioScene;
  /** Live preview on the stage while editing. */
  onPreview: (scene: StudioScene) => void;
  /** Keep and save. */
  onDone: (scene: StudioScene) => void;
  /** Put the scene back to what it was when the panel opened. */
  onCancel: () => void;
  bottom: number;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tint = colors.scheme === "dark" ? "dark" : "light";

  function change(patch: Partial<StudioScene>) {
    tap();
    // Any tweak makes it a custom scene built on the current one.
    onPreview(normalizeScene({ ...scene, ...patch }));
  }

  function choosePreset(id: string) {
    tap();
    onPreview(SCENE_PRESETS[id]!);
  }

  function step(key: NumericKey, direction: 1 | -1) {
    const spec = STEPPERS.find((item) => item.key === key)!;
    const next = Math.round((scene[key] + direction * spec.step) / spec.step) * spec.step;
    change({ [key]: Math.min(spec.max, Math.max(spec.min, Number(next.toFixed(2)))) } as Partial<StudioScene>);
  }

  return (
    <Animated.View
      entering={FadeInDown.duration(220).reduceMotion(ReduceMotion.System)}
      exiting={FadeOutDown.duration(160).reduceMotion(ReduceMotion.System)}
      style={[styles.sheet, { bottom }]}
    >
      <BlurView pointerEvents="none" intensity={60} tint={tint} style={StyleSheet.absoluteFill} />
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>{t("scenePanel.studioScene")}</Text>
        <Text numberOfLines={1} style={styles.subtitle}>{scene.label}</Text>
      </View>
      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} showsVerticalScrollIndicator={false}>
        <Text style={styles.section}>{t("scenePanel.presets")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {SCENE_PRESET_IDS.map((id) => {
            const preset = SCENE_PRESETS[id]!;
            const selected = scene.preset === id;
            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={`${preset.label} scene`}
                onPress={() => choosePreset(id)}
                style={({ pressed }) => [styles.preset, selected && styles.selected, pressed && styles.pressed]}
              >
                <View style={[styles.swatch, { backgroundColor: preset.skyHorizon, borderColor: preset.skyTop }]}>
                  <View style={[styles.swatchGround, { backgroundColor: preset.groundColor }]} />
                </View>
                <Text style={styles.chipText}>{preset.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <Text style={styles.section}>{t("scenePanel.weather")}</Text>
        <View style={styles.wrap}>
          {SCENE_WEATHER.map((weather) => (
            <Pressable
              key={weather}
              accessibilityRole="button"
              accessibilityState={{ selected: scene.weather === weather }}
              onPress={() => change({ weather, intensity: weather === "none" ? 0 : Math.max(scene.intensity, 0.5) })}
              style={({ pressed }) => [styles.chip, scene.weather === weather && styles.selected, pressed && styles.pressed]}
            >
              <Ionicons name={WEATHER_ICON[weather]!} size={14} color={colors.purple} />
              <Text style={styles.chipText}>{weather === "none" ? t("dateTimePicker.clear") : weather[0]!.toUpperCase() + weather.slice(1)}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.section}>{t("app.light")}</Text>
        <View style={styles.wrap}>
          {SCENE_MOODS.map((mood) => (
            <Pressable
              key={mood}
              accessibilityRole="button"
              accessibilityState={{ selected: scene.mood === mood }}
              onPress={() => change({ mood })}
              style={({ pressed }) => [styles.chip, scene.mood === mood && styles.selected, pressed && styles.pressed]}
            >
              <Text style={styles.chipText}>{mood[0]!.toUpperCase() + mood.slice(1)}</Text>
            </Pressable>
          ))}
        </View>

        {STEPPERS.map((spec) => (
          <View key={spec.key} style={styles.stepper}>
            <Text style={styles.stepLabel}>{spec.label}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Less ${spec.label.toLowerCase()}`}
              disabled={scene[spec.key] <= spec.min}
              onPress={() => step(spec.key, -1)}
              hitSlop={6}
              style={({ pressed }) => [styles.stepButton, scene[spec.key] <= spec.min && styles.disabled, pressed && styles.pressed]}
            >
              <Ionicons name="remove" size={16} color={colors.ink} />
            </Pressable>
            <Text accessibilityLiveRegion="polite" style={styles.stepValue}>{spec.format(scene[spec.key])}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`More ${spec.label.toLowerCase()}`}
              disabled={scene[spec.key] >= spec.max}
              onPress={() => step(spec.key, 1)}
              hitSlop={6}
              style={({ pressed }) => [styles.stepButton, scene[spec.key] >= spec.max && styles.disabled, pressed && styles.pressed]}
            >
              <Ionicons name="add" size={16} color={colors.ink} />
            </Pressable>
          </View>
        ))}
      </ScrollView>
      <View style={styles.footer}>
        <Pressable accessibilityRole="button" onPress={() => { tap(); onCancel(); }} style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}>
          <Text style={styles.secondaryText}>{t("app.cancel")}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => { tap(); onDone(scene); }} style={({ pressed }) => [styles.primary, pressed && styles.pressed]}>
          <Text style={styles.primaryText}>{t("dateTimePicker.done")}</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

function makeStyles(colors: Palette) {
  const glass = withAlpha(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF", colors.scheme === "dark" ? 0.62 : 0.72);
  const line = withAlpha(colors.scheme === "dark" ? "#FFFFFF" : colors.ink, colors.scheme === "dark" ? 0.14 : 0.08);
  const field = withAlpha(colors.scheme === "dark" ? "#FFFFFF" : colors.ink, colors.scheme === "dark" ? 0.08 : 0.05);
  return StyleSheet.create({
    sheet: {
      position: "absolute",
      left: 12,
      right: 12,
      maxHeight: "62%",
      borderRadius: 24,
      overflow: "hidden",
      backgroundColor: glass,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: line,
    },
    header: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
    title: { color: colors.ink, fontSize: 16, fontWeight: "700" },
    subtitle: { color: colors.muted, fontSize: 12, marginTop: 2 },
    body: { flexGrow: 0 },
    bodyContent: { paddingHorizontal: 16, paddingBottom: 8, gap: 8 },
    section: { color: colors.muted, fontSize: 11, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase", marginTop: 6 },
    row: { gap: 8 },
    wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    preset: { width: 92, gap: 6, padding: 6, borderRadius: 14, backgroundColor: field, borderWidth: StyleSheet.hairlineWidth, borderColor: "transparent" },
    swatch: { height: 44, borderRadius: 10, overflow: "hidden", borderTopWidth: 14, justifyContent: "flex-end" },
    swatchGround: { height: 10 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 32,
      paddingHorizontal: 12,
      borderRadius: 16,
      backgroundColor: field,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "transparent",
    },
    selected: { borderColor: withAlpha(colors.purple, 0.8), backgroundColor: withAlpha(colors.purple, 0.16) },
    chipText: { color: colors.ink, fontSize: 12, fontWeight: "600" },
    stepper: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 },
    stepLabel: { flex: 1, color: colors.ink, fontSize: 14 },
    stepButton: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: field },
    stepValue: { width: 64, textAlign: "center", color: colors.ink, fontSize: 13, fontVariant: ["tabular-nums"] },
    disabled: { opacity: 0.35 },
    footer: { flexDirection: "row", justifyContent: "flex-end", gap: 8, padding: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: line },
    secondary: { minHeight: 40, justifyContent: "center", paddingHorizontal: 16 },
    secondaryText: { color: colors.muted, fontWeight: "700" },
    primary: { minHeight: 40, justifyContent: "center", paddingHorizontal: 20, borderRadius: 20, backgroundColor: colors.purple },
    primaryText: { color: colors.mineInk, fontWeight: "700" },
    pressed: { opacity: 0.75 },
  });
}
