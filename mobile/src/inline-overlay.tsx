/**
 * Overlays drawn inside the screen that owns them (no nested Modal, no system Alert), so they
 * always sit on top of that screen. Android draws a full-screen Modal's window over a system
 * alert or a child Modal when the parent re-renders, which put the deal room's "Mark complete"
 * prompt behind the room. Timing curves only: a soft fade and a short rise, no springs.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useColors } from "./theme";
import { t } from "./i18n";

const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const EASE_IN = Easing.bezier(0.4, 0, 1, 1);

/** Mounts children over the parent screen while visible, fading/rising in and out. */
export function InScreenOverlay({ visible, onRequestClose, children, z = 100 }: { visible: boolean; onRequestClose?: () => void; children: React.ReactNode; z?: number }) {
  const [mounted, setMounted] = useState(visible);
  const shown = useSharedValue(visible ? 1 : 0);
  useEffect(() => {
    if (visible) { setMounted(true); shown.value = withTiming(1, { duration: 240, easing: EASE_OUT }); }
    else shown.value = withTiming(0, { duration: 180, easing: EASE_IN }, (done) => { if (done) scheduleOnRN(setMounted, false); });
  }, [visible, shown]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ translateY: (1 - shown.value) * 24 }] }));
  if (!mounted) return null;
  return <Animated.View pointerEvents={visible ? "box-none" : "none"} style={[StyleSheet.absoluteFill, { zIndex: z, elevation: z }, fade]} accessibilityViewIsModal onAccessibilityEscape={onRequestClose}>
    {children}
  </Animated.View>;
}

export type ConfirmAction = { id: string; label: string; tone?: "cancel" | "primary" | "destructive" };
export type ConfirmRequest = { title: string; message?: string; actions: ConfirmAction[] };

/**
 * An in-screen replacement for Alert.alert. Render 'node' as the last child of the screen.
 * 'ask' resolves with the chosen action id, or null when dismissed.
 */
export function useInlineConfirm() {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const resolver = useRef<((value: string | null) => void) | null>(null);
  const settle = useCallback((value: string | null) => {
    const resolve = resolver.current;
    resolver.current = null;
    setRequest(null);
    resolve?.(value);
  }, []);
  const ask = useCallback((next: ConfirmRequest) => new Promise<string | null>((resolve) => {
    resolver.current?.(null);
    resolver.current = resolve;
    setRequest(next);
  }), []);
  useEffect(() => () => { resolver.current?.(null); }, []);
  const node = <ConfirmCard request={request} onPick={settle} />;
  return { ask, node, open: request !== null, dismiss: () => settle(null) };
}

function ConfirmCard({ request, onPick }: { request: ConfirmRequest | null; onPick: (id: string | null) => void }) {
  const colors = useColors();
  const [shown, setShown] = useState<ConfirmRequest | null>(request);
  useEffect(() => { if (request) setShown(request); }, [request]);
  const current = request ?? shown;
  return <InScreenOverlay visible={Boolean(request)} onRequestClose={() => onPick(null)} z={200}>
    <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={() => onPick(null)} />
    <View pointerEvents="box-none" style={styles.center}>
      {current ? <View accessibilityRole="alert" style={[styles.card, { backgroundColor: colors.bg, borderColor: colors.line }]}>
        <Text style={[styles.title, { color: colors.ink }]}>{current.title}</Text>
        {current.message ? <Text style={[styles.message, { color: colors.muted }]}>{current.message}</Text> : null}
        <View style={styles.actions}>
          {current.actions.map((action) => <Pressable key={action.id} accessibilityRole="button" onPress={() => onPick(action.tone === "cancel" ? null : action.id)}
            style={({ pressed }) => [styles.action, action.tone === "primary" ? { backgroundColor: colors.purple } : action.tone === "destructive" ? { backgroundColor: colors.red } : { borderWidth: 1, borderColor: colors.line }, pressed && { opacity: 0.8 }]}>
            <Text style={[styles.actionText, { color: action.tone === "primary" || action.tone === "destructive" ? "#FFFFFF" : colors.ink }]}>{action.label}</Text>
          </Pressable>)}
        </View>
      </View> : null}
    </View>
  </InScreenOverlay>;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  card: { width: "100%", maxWidth: 380, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, padding: 18, gap: 10 },
  title: { fontSize: 17, fontWeight: "800", textAlign: "left" },
  message: { fontSize: 14, lineHeight: 20, textAlign: "left" },
  actions: { gap: 8, marginTop: 6 },
  action: { minHeight: 46, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  actionText: { fontSize: 15, fontWeight: "700" },
});
