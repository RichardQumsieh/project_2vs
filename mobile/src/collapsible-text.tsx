import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import { I18nManager, Pressable, StyleSheet, Text, View, type LayoutChangeEvent, type StyleProp, type TextLayoutEvent, type TextStyle } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { bidiText, contentDirection, directionStyle } from "./bidi";
import { COLLAPSED_LINES, collapsedHeight, collapsePlan, mightCollapse } from "./collapsible-text-model";
import { t } from "./i18n";
import { useReduceMotion } from "./motion";

type Props = {
  text: string;
  style?: StyleProp<TextStyle>;
  /** Colour of the See more / See less toggle. */
  toggleColor: string;
  selectable?: boolean;
  /** What to show instead of a plain Text (for example Sophia's word-by-word reveal). Measured with the same style. */
  children?: React.ReactNode;
};

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

/**
 * A message body that folds long text behind "See more" and unfolds it with a smooth height animation.
 * Short messages render a plain Text and never pay for measuring.
 */
export function CollapsibleText(props: Props) {
  if (!mightCollapse(props.text)) {
    if (props.children) return <>{props.children}</>;
    return <PlainBody text={props.text} selectable={props.selectable} style={props.style} />;
  }
  return <Folding {...props} />;
}

/** Plain message text with Arabic direction marks and content-based alignment. */
function PlainBody({ text, selectable, style }: { text: string; selectable?: boolean; style?: StyleProp<TextStyle> }) {
  return <Text selectable={selectable} style={[style, directionStyle(text, I18nManager.isRTL)]}>{bidiText(text)}</Text>;
}

type Measure = { collapsible: boolean; collapsed: number; full: number };

function Folding({ text, style, toggleColor, selectable, children }: Props) {
  const reduceMotion = useReduceMotion();
  const [measure, setMeasure] = useState<Measure | null>(null);
  const [expanded, setExpanded] = useState(false);
  const lines = useRef<{ y: number; height: number }[] | null>(null);
  const fullHeight = useRef(0);
  const height = useSharedValue(0);
  const flat = StyleSheet.flatten(style) ?? {};
  const lineHeight = typeof flat.lineHeight === "number" ? flat.lineHeight : Math.round((typeof flat.fontSize === "number" ? flat.fontSize : 16) * 1.4);

  function settle() {
    const measured = lines.current;
    if (!measured || fullHeight.current <= 0) return;
    const plan = collapsePlan(measured.length, text.length);
    const next: Measure = { collapsible: plan.collapsible, collapsed: plan.collapsible ? collapsedHeight(measured, plan.visibleLines) : fullHeight.current, full: fullHeight.current };
    setMeasure((current) => current && current.collapsible === next.collapsible && current.collapsed === next.collapsed && current.full === next.full ? current : next);
  }
  const onTextLayout = (event: TextLayoutEvent) => {
    lines.current = event.nativeEvent.lines.map((line) => ({ y: line.y, height: line.height }));
    settle();
  };
  const onLayout = (event: LayoutChangeEvent) => {
    fullHeight.current = Math.ceil(event.nativeEvent.layout.height);
    settle();
  };

  // A new measurement (first layout, rotation) jumps straight to the right height; only taps animate.
  useEffect(() => {
    if (!measure) return;
    height.value = !measure.collapsible || expanded ? measure.full : measure.collapsed;
  }, [measure?.collapsible, measure?.collapsed, measure?.full]);

  function toggle() {
    if (!measure) return;
    const next = !expanded;
    setExpanded(next);
    height.value = withTiming(next ? measure.full : measure.collapsed, { duration: reduceMotion ? 0 : 320, easing: EASE });
  }

  const clipStyle = useAnimatedStyle(() => ({ height: height.value }));
  const content = children ?? <PlainBody text={text} selectable={selectable} style={style} />;
  const measurer = <Text
    style={[style, styles.measure]}
    onTextLayout={onTextLayout}
    onLayout={onLayout}
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
    pointerEvents="none"
  >{bidiText(text)}</Text>;

  return <View>
    {measure ? <Animated.View style={[styles.clip, clipStyle]}>{content}</Animated.View>
      // Until the lines are measured, show the folded height so long messages never jump open then shut.
      : <View style={[styles.clip, { maxHeight: lineHeight * COLLAPSED_LINES }]}>{content}</View>}
    {measurer}
    {measure?.collapsible ? <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityHint={expanded ? t("message.seeLessHint") : t("message.seeMoreHint")}
      hitSlop={8}
      onPress={toggle}
      style={({ pressed }) => [styles.toggle, (contentDirection(text, I18nManager.isRTL) === "rtl") !== I18nManager.isRTL && styles.toggleEnd, pressed && { opacity: 0.6 }]}
    >
      <Text style={[styles.toggleText, { color: toggleColor }]}>{expanded ? t("message.seeLess") : t("message.seeMore")}</Text>
      <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={toggleColor} />
    </Pressable> : null}
  </View>;
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  // Same width as the visible text, laid out off to the side so it never shows or takes space.
  measure: { position: "absolute", left: 0, right: 0, top: 0, opacity: 0 },
  toggle: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 3, marginTop: 6, minHeight: 24 },
  toggleEnd: { alignSelf: "flex-end" },
  toggleText: { fontSize: 13.5, fontWeight: "700" },
});
