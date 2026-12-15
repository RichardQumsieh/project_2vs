import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import React, { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, Switch, Text, TextInput, View, type TextStyle, type ViewStyle } from "react-native";
import Animated, { FadeIn, FadeInDown, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Circle, Polyline } from "react-native-svg";
import type { Tone, UiAction, UiNode, UiScreen } from "../../frontend/lib/living/ui-spec";
import { PressableScale } from "./motion";
import { useColors, type Palette } from "./theme";
import { t, dirIcon } from "./i18n";

/**
 * The native renderer for Sophia's UI spec. Every part maps to a polished component in the app's
 * neon dark language; nothing in a spec can run code, load a script or open an arbitrary URL.
 */

export type LivingInputs = { [id: string]: string | boolean };
export type LivingActionHandler = (action: UiAction, inputs: LivingInputs) => void;

type Ctx = {
  colors: Palette;
  inputs: LivingInputs;
  setInput: (id: string, value: string | boolean) => void;
  fire: (action: UiAction) => void;
};

const NEON = { accent: "#67E8F9", violet: "#A78BFA", success: "#86EFAC", warning: "#FDE68A", danger: "#FB7185" };

function toneColor(tone: Tone | undefined, colors: Palette) {
  switch (tone) {
    case "muted": return colors.muted;
    case "accent": return colors.scheme === "dark" ? NEON.accent : colors.purple;
    case "success": return colors.scheme === "dark" ? NEON.success : "#15803D";
    case "warning": return colors.scheme === "dark" ? NEON.warning : "#B45309";
    case "danger": return colors.scheme === "dark" ? NEON.danger : "#B42318";
    default: return colors.ink;
  }
}

function iconName(name: string | undefined): keyof typeof Ionicons.glyphMap | null {
  if (!name) return null;
  return name in Ionicons.glyphMap ? name as keyof typeof Ionicons.glyphMap : null;
}

function initialInputs(node: UiNode, out: LivingInputs = {}): LivingInputs {
  if (node.type === "input") out[node.id] = node.value ?? "";
  if (node.type === "toggle") out[node.id] = node.value;
  if ("children" in node) node.children.forEach((child) => initialInputs(child, out));
  if (node.type === "tabs") node.tabs.forEach((tab) => tab.children.forEach((child) => initialInputs(child, out)));
  return out;
}

export function LivingView({ screen, onAction, showTitle = true }: { screen: UiScreen; onAction: LivingActionHandler; showTitle?: boolean }) {
  const colors = useColors();
  const seeded = useMemo(() => initialInputs(screen.root), [screen]);
  const [typed, setTyped] = useState<LivingInputs>({});
  // A new screen (after an event) starts from its own values again.
  useEffect(() => { setTyped({}); }, [screen]);
  const inputs = useMemo(() => ({ ...seeded, ...typed }), [seeded, typed]);
  const ctx: Ctx = {
    colors,
    inputs,
    setInput: (id, value) => setTyped((current) => ({ ...current, [id]: value })),
    fire: (action) => onAction(action, inputs),
  };
  return <Animated.View entering={FadeIn.duration(260)} style={styles.screen}>
    {showTitle && screen.title ? <Text style={[styles.screenTitle, { color: colors.ink }]}>{screen.title}</Text> : null}
    {renderNode(screen.root, "root", ctx)}
  </Animated.View>;
}

function kids(children: UiNode[], key: string, ctx: Ctx) {
  return children.map((child, index) => renderNode(child, key + "." + index, ctx));
}

function renderNode(node: UiNode, key: string, ctx: Ctx): React.ReactNode {
  const { colors } = ctx;
  switch (node.type) {
    case "stack": {
      const align: ViewStyle["alignItems"] = node.align === "center" ? "center" : node.align === "end" ? "flex-end" : node.align === "start" ? "flex-start" : "stretch";
      return <View key={key} style={{ gap: node.gap ?? 10, padding: node.padding ?? 0, alignItems: align }}>{kids(node.children, key, ctx)}</View>;
    }
    case "row": {
      const justify: ViewStyle["justifyContent"] = node.justify === "center" ? "center" : node.justify === "end" ? "flex-end" : node.justify === "between" ? "space-between" : "flex-start";
      const align: ViewStyle["alignItems"] = node.align === "start" ? "flex-start" : node.align === "end" ? "flex-end" : "center";
      return <View key={key} style={{ flexDirection: "row", gap: node.gap ?? 8, justifyContent: justify, alignItems: align, flexWrap: node.wrap ? "wrap" : "nowrap" }}>
        {node.children.map((child, index) => <View key={index} style={child.type === "input" || child.type === "progress" ? { flex: 1 } : undefined}>{renderNode(child, key + "." + index, ctx)}</View>)}
      </View>;
    }
    case "grid": {
      const width = (100 / node.columns) + "%";
      return <View key={key} style={{ flexDirection: "row", flexWrap: "wrap", marginHorizontal: -(node.gap ?? 8) / 2 }}>
        {node.children.map((child, index) => <View key={index} style={{ width: width as ViewStyle["width"], padding: (node.gap ?? 8) / 2 }}>{renderNode(child, key + "." + index, ctx)}</View>)}
      </View>;
    }
    case "card": {
      const body = <View style={[styles.card, { backgroundColor: colors.paper, borderColor: node.glow ? withGlow(colors) : colors.line }, node.glow && styles.cardGlow, node.glow && { shadowColor: NEON.accent }]}>
        {node.title || node.emoji ? <View style={styles.cardHead}>
          {node.emoji ? <Text style={styles.cardEmoji}>{node.emoji}</Text> : null}
          <View style={{ flex: 1 }}>
            {node.title ? <Text style={[styles.cardTitle, { color: colors.ink }]}>{node.title}</Text> : null}
            {node.subtitle ? <Text style={[styles.cardSubtitle, { color: colors.muted }]}>{node.subtitle}</Text> : null}
          </View>
          {node.action ? <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.muted} /> : null}
        </View> : null}
        {node.children.length ? <View style={{ gap: 8 }}>{kids(node.children, key, ctx)}</View> : null}
      </View>;
      const action = node.action;
      return <Animated.View key={key} entering={FadeInDown.duration(240)}>
        {action ? <PressableScale accessibilityRole="button" accessibilityLabel={node.title ?? t("livingRenderer.card")} pressedScale={0.97} onPress={() => ctx.fire(action)}>{body}</PressableScale> : body}
      </Animated.View>;
    }
    case "tabs": return <LivingTabs key={key} node={node} ctx={ctx} path={key} />;
    case "sheet": return <LivingSheet key={key} node={node} ctx={ctx} path={key} />;
    case "text": {
      const variant: TextStyle = node.variant === "display" ? styles.display : node.variant === "title" ? styles.title : node.variant === "caption" ? styles.caption : node.variant === "mono" ? styles.mono : styles.body;
      const color = node.variant === "caption" && !node.tone ? colors.muted : toneColor(node.tone, colors);
      return <Text key={key} selectable style={[variant, { color, textAlign: node.align === "center" ? "center" : node.align === "end" ? "right" : "left" }]}>{node.value}</Text>;
    }
    case "button": {
      const icon = iconName(node.icon);
      const variant = node.variant ?? "primary";
      const dark = colors.scheme === "dark";
      const bg = variant === "primary" ? (dark ? NEON.accent : colors.purple) : variant === "danger" ? (dark ? "rgba(251,113,133,0.16)" : "#FDECEC") : variant === "secondary" ? colors.lilac : "transparent";
      const ink = variant === "primary" ? (dark ? "#061018" : "#FFFFFF") : variant === "danger" ? toneColor("danger", colors) : variant === "ghost" ? toneColor("accent", colors) : colors.ink;
      return <PressableScale key={key} accessibilityRole="button" accessibilityLabel={node.label} accessibilityState={{ disabled: Boolean(node.disabled) }} disabled={node.disabled} pressedScale={0.94} haptic onPress={() => ctx.fire(node.action)}
        style={[styles.button, { backgroundColor: bg, borderColor: variant === "ghost" ? toneColor("accent", colors) : "transparent" }, variant === "primary" && dark && styles.buttonGlow, node.disabled && { opacity: 0.45 }]}>
        {icon ? <Ionicons name={icon} size={16} color={ink} /> : null}
        <Text numberOfLines={1} style={[styles.buttonText, { color: ink }]}>{node.label}</Text>
      </PressableScale>;
    }
    case "input": {
      const value = ctx.inputs[node.id];
      const submit = node.submit;
      return <View key={key} style={{ gap: 4, minWidth: 90 }}>
        {node.label ? <Text style={[styles.caption, { color: colors.muted }]}>{node.label}</Text> : null}
        <TextInput
          value={typeof value === "string" ? value : ""}
          onChangeText={(text) => ctx.setInput(node.id, text)}
          placeholder={node.placeholder}
          placeholderTextColor={colors.faint}
          keyboardType={node.kind === "number" ? "decimal-pad" : "default"}
          returnKeyType={submit ? "done" : "default"}
          onSubmitEditing={submit ? () => ctx.fire(submit) : undefined}
          style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.05)" : colors.bg }]}
          maxLength={500}
        />
      </View>;
    }
    case "toggle": {
      const action = node.action;
      const on = ctx.inputs[node.id] === true;
      return <View key={key} style={styles.toggleRow}>
        <Text style={[styles.body, { color: colors.ink, flex: 1 }]}>{node.label}</Text>
        <Switch value={on} onValueChange={(next) => { ctx.setInput(node.id, next); if (action) ctx.fire(action.type === "event" ? { ...action, value: next } : action); }} trackColor={{ true: NEON.accent, false: colors.line }} />
      </View>;
    }
    case "list": return <View key={key} style={[styles.list, { borderColor: colors.line }]}>
      {node.items.map((item, index) => {
        const icon = iconName(item.icon);
        const content = <View style={[styles.listRow, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }]}>
          {item.emoji ? <Text style={styles.listEmoji}>{item.emoji}</Text> : icon ? <Ionicons name={icon} size={18} color={toneColor("accent", colors)} /> : null}
          <View style={{ flex: 1 }}>
            <Text style={[styles.body, { color: colors.ink }]}>{item.title}</Text>
            {item.subtitle ? <Text style={[styles.caption, { color: colors.muted }]}>{item.subtitle}</Text> : null}
          </View>
          {item.trailing ? <Text style={[styles.caption, { color: toneColor("accent", colors) }]}>{item.trailing}</Text> : null}
        </View>;
        const action = item.action;
        return <Animated.View key={item.id ?? index} entering={FadeInDown.delay(Math.min(index, 8) * 30).duration(220)}>
          {action ? <PressableScale accessibilityRole="button" accessibilityLabel={item.title} pressedScale={0.98} onPress={() => ctx.fire(action)}>{content}</PressableScale> : content}
        </Animated.View>;
      })}
    </View>;
    case "progress": return <LivingProgress key={key} value={node.value} label={node.label} color={node.tone && node.tone !== "default" ? toneColor(node.tone, colors) : toneColor("accent", colors)} colors={colors} />;
    case "chart": return <LivingChart key={key} node={node} colors={colors} />;
    case "image": return <Image key={key} source={{ uri: node.uri }} accessibilityLabel={node.alt} style={[styles.image, { aspectRatio: node.aspect ?? 1.6 }]} contentFit="cover" />;
    case "emoji": return <Text key={key} style={{ fontSize: node.size ?? 36, textAlign: "center" }}>{node.value}</Text>;
    case "badge": {
      const color = toneColor(node.tone ?? "accent", colors);
      return <View key={key} style={[styles.badge, { borderColor: color }]}><Text style={[styles.badgeText, { color }]}>{node.label}</Text></View>;
    }
    case "divider": return <View key={key} style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: 4 }} />;
    case "spacer": return <View key={key} style={{ height: node.size ?? 8 }} />;
  }
}

function withGlow(colors: Palette) {
  return colors.scheme === "dark" ? "rgba(103,232,249,0.55)" : colors.purple;
}

function LivingTabs({ node, ctx, path }: { node: Extract<UiNode, { type: "tabs" }>; ctx: Ctx; path: string }) {
  const [index, setIndex] = useState(0);
  const active = node.tabs[Math.min(index, node.tabs.length - 1)]!;
  const { colors } = ctx;
  return <View style={{ gap: 10 }}>
    <View style={[styles.tabs, { backgroundColor: colors.lilac }]}>
      {node.tabs.map((tab, i) => <PressableScale key={tab.label + i} accessibilityRole="tab" accessibilityState={{ selected: i === index }} pressedScale={0.94} onPress={() => setIndex(i)} style={[styles.tab, i === index && { backgroundColor: colors.scheme === "dark" ? "rgba(103,232,249,0.18)" : colors.paper }]}>
        <Text style={[styles.tabText, { color: i === index ? toneColor("accent", colors) : colors.muted }]}>{tab.label}</Text>
      </PressableScale>)}
    </View>
    <Animated.View key={index} entering={FadeIn.duration(200)} style={{ gap: 10 }}>{kids(active.children, path + ".t" + index, ctx)}</Animated.View>
  </View>;
}

function LivingSheet({ node, ctx, path }: { node: Extract<UiNode, { type: "sheet" }>; ctx: Ctx; path: string }) {
  const [open, setOpen] = useState(false);
  const { colors } = ctx;
  const icon = iconName(node.icon) ?? "chevron-up";
  return <>
    <PressableScale accessibilityRole="button" accessibilityLabel={node.label} onPress={() => setOpen(true)} style={[styles.button, { backgroundColor: colors.lilac }]}>
      <Ionicons name={icon} size={16} color={colors.ink} />
      <Text style={[styles.buttonText, { color: colors.ink }]}>{node.label}</Text>
    </PressableScale>
    <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={() => setOpen(false)} accessibilityLabel={t("app.close")} />
      <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "rgba(10,14,30,0.94)" : colors.paper }]}>
        <BlurView pointerEvents="none" intensity={40} tint={colors.scheme === "dark" ? "dark" : "light"} style={StyleSheet.absoluteFill} />
        <View style={[styles.sheetHandle, { backgroundColor: colors.line }]} />
        {node.title ? <Text style={[styles.title, { color: colors.ink }]}>{node.title}</Text> : null}
        <View style={{ gap: 10 }}>{kids(node.children, path + ".s", { ...ctx, fire: (action) => { setOpen(false); ctx.fire(action); } })}</View>
      </View>
    </Modal>
  </>;
}

function LivingProgress({ value, label, color, colors }: { value: number; label?: string; color: string; colors: Palette }) {
  const width = useSharedValue(0);
  useEffect(() => { width.value = withTiming(value, { duration: 520 }); }, [value, width]);
  const fill = useAnimatedStyle(() => ({ width: ((width.value * 100) + "%") as `${number}%` }));
  return <View style={{ gap: 5 }}>
    {label ? <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
      <Text style={[styles.caption, { color: colors.muted }]}>{label}</Text>
      <Text style={[styles.caption, { color }]}>{Math.round(value * 100)}%</Text>
    </View> : null}
    <View style={[styles.track, { backgroundColor: colors.lilac }]}>
      <Animated.View style={[styles.fill, { backgroundColor: color, shadowColor: color }, fill]} />
    </View>
  </View>;
}

function LivingChart({ node, colors }: { node: Extract<UiNode, { type: "chart" }>; colors: Palette }) {
  const accent = toneColor("accent", colors);
  const max = Math.max(node.max ?? 0, ...node.data.map((point) => point.value), 1);
  const palette = [accent, NEON.violet, NEON.success, NEON.warning, NEON.danger, "#60A5FA"];
  if (node.kind === "ring") {
    const total = node.data.reduce((sum, point) => sum + Math.max(0, point.value), 0) || 1;
    const r = 42; const c = 2 * Math.PI * r;
    let offset = 0;
    return <View style={{ alignItems: "center", gap: 8 }}>
      {node.label ? <Text style={[styles.caption, { color: colors.muted }]}>{node.label}</Text> : null}
      <Svg width={120} height={120} viewBox="0 0 120 120">
        <Circle cx={60} cy={60} r={r} stroke={colors.line} strokeWidth={12} fill="none" />
        {node.data.map((point, index) => {
          const length = (Math.max(0, point.value) / total) * c;
          const el = <Circle key={index} cx={60} cy={60} r={r} stroke={palette[index % palette.length]} strokeWidth={12} fill="none" strokeDasharray={length + " " + (c - length)} strokeDashoffset={-offset} rotation={-90} origin="60, 60" strokeLinecap="round" />;
          offset += length;
          return el;
        })}
      </Svg>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
        {node.data.map((point, index) => <Text key={index} style={[styles.caption, { color: palette[index % palette.length] }]}>● {point.label} {point.value}</Text>)}
      </View>
    </View>;
  }
  if (node.kind === "line") {
    const w = 280; const h = 90;
    const points = node.data.map((point, index) => (node.data.length === 1 ? w / 2 : (index / (node.data.length - 1)) * w) + "," + (h - (Math.max(0, point.value) / max) * (h - 8) - 4)).join(" ");
    return <View style={{ gap: 6 }}>
      {node.label ? <Text style={[styles.caption, { color: colors.muted }]}>{node.label}</Text> : null}
      <Svg width="100%" height={h} viewBox={"0 0 " + w + " " + h} preserveAspectRatio="none">
        <Polyline points={points} fill="none" stroke={accent} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
      </Svg>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {node.data.map((point, index) => <Text key={index} style={[styles.chartLabel, { color: colors.muted }]}>{point.label}</Text>)}
      </View>
    </View>;
  }
  return <View style={{ gap: 6 }}>
    {node.label ? <Text style={[styles.caption, { color: colors.muted }]}>{node.label}</Text> : null}
    <View style={styles.bars}>
      {node.data.map((point, index) => <View key={index} style={styles.barCol}>
        <Bar ratio={Math.max(0, point.value) / max} color={accent} delay={index * 40} />
        <Text numberOfLines={1} style={[styles.chartLabel, { color: colors.muted }]}>{point.label}</Text>
      </View>)}
    </View>
  </View>;
}

function Bar({ ratio, color, delay }: { ratio: number; color: string; delay: number }) {
  const height = useSharedValue(0);
  useEffect(() => { const t = setTimeout(() => { height.value = withTiming(ratio, { duration: 480 }); }, delay); return () => clearTimeout(t); }, [ratio, delay, height]);
  const style = useAnimatedStyle(() => ({ height: Math.max(3, height.value * 86) }));
  return <View style={styles.barTrack}><Animated.View style={[styles.bar, { backgroundColor: color, shadowColor: color }, style]} /></View>;
}

const styles = StyleSheet.create({
  screen: { gap: 12 },
  screenTitle: { fontSize: 22, fontWeight: "800", letterSpacing: 0.2 },
  display: { fontSize: 32, lineHeight: 38, fontWeight: "800", letterSpacing: 0.3 },
  title: { fontSize: 18, lineHeight: 24, fontWeight: "700" },
  body: { fontSize: 15, lineHeight: 21 },
  caption: { fontSize: 12, lineHeight: 16 },
  mono: { fontSize: 13, lineHeight: 18, fontFamily: "monospace" },
  card: { borderRadius: 20, borderWidth: 1, padding: 14, gap: 10 },
  cardGlow: { shadowOpacity: 0.45, shadowRadius: 14, shadowOffset: { width: 0, height: 0 }, elevation: 6 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  cardEmoji: { fontSize: 26 },
  cardTitle: { fontSize: 16, fontWeight: "700" },
  cardSubtitle: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  button: { minHeight: 44, borderRadius: 14, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1 },
  buttonGlow: { shadowColor: "#67E8F9", shadowOpacity: 0.5, shadowRadius: 12, shadowOffset: { width: 0, height: 0 }, elevation: 5 },
  buttonText: { fontSize: 14, fontWeight: "700" },
  input: { minHeight: 44, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, fontSize: 15 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
  list: { borderRadius: 16, borderWidth: 1, overflow: "hidden" },
  listRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 11, minHeight: 48 },
  listEmoji: { fontSize: 20 },
  track: { height: 10, borderRadius: 5, overflow: "hidden" },
  fill: { height: 10, borderRadius: 5, shadowOpacity: 0.7, shadowRadius: 8, shadowOffset: { width: 0, height: 0 } },
  bars: { flexDirection: "row", alignItems: "flex-end", gap: 6, height: 110 },
  barCol: { flex: 1, alignItems: "center", gap: 4 },
  barTrack: { height: 86, width: "70%", justifyContent: "flex-end" },
  bar: { width: "100%", borderRadius: 6, shadowOpacity: 0.6, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } },
  chartLabel: { fontSize: 10 },
  image: { width: "100%", borderRadius: 16 },
  badge: { alignSelf: "flex-start", borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { fontSize: 12, fontWeight: "700" },
  tabs: { flexDirection: "row", borderRadius: 14, padding: 4, gap: 4 },
  tab: { flex: 1, minHeight: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  tabText: { fontSize: 13, fontWeight: "700" },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopStartRadius: 24, borderTopEndRadius: 24, padding: 18, paddingBottom: 34, gap: 12, overflow: "hidden" },
  sheetHandle: { width: 38, height: 4, borderRadius: 2, alignSelf: "center" },
});
