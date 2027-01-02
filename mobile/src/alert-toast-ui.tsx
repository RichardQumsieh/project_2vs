import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Animated, BackHandler, Keyboard, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text,
  useWindowDimensions, View,
  I18nManager,
} from "react-native";
import { bidiText, directionStyle } from "./bidi";
import * as ReactNative from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  closeAlert, currentAlert, installAlertOverride, subscribeAlerts, swipeDismisses, type AlertRequest, type CloseReason,
} from "./alert-toast";
import { useColors } from "./theme";
import { t } from "./i18n";

/**
 * Shows Alert.alert calls as a card at the bottom of the screen that never blocks the rest of the UI.
 *
 * Native Modal windows sit above the app window, so a card drawn at the root would be hidden behind an
 * open Modal (sketch composer, studio sheets, viewers…). Every <Modal> therefore also gets a host, and
 * only the top-most mounted host draws the card. Hosts are plain views with pointerEvents="box-none".
 */

// ---- which host draws ---------------------------------------------------------------------------

let hostSeq = 0;
let hostStack: number[] = [];
const hostListeners = new Set<() => void>();
function emitHosts() { for (const l of [...hostListeners]) l(); }
function subscribeHosts(l: () => void) { hostListeners.add(l); return () => { hostListeners.delete(l); }; }
function topHost() { return hostStack.length ? hostStack[hostStack.length - 1]! : 0; }

function useIsTopHost(): boolean {
  const id = useRef(0);
  if (!id.current) id.current = ++hostSeq;
  useEffect(() => {
    hostStack.push(id.current);
    emitHosts();
    return () => { hostStack = hostStack.filter((h) => h !== id.current); emitHosts(); };
  }, []);
  return useSyncExternalStore(subscribeHosts, topHost, topHost) === id.current;
}

function useCurrentAlert(): AlertRequest | null {
  return useSyncExternalStore(subscribeAlerts, currentAlert, currentAlert);
}

// ---- keyboard -----------------------------------------------------------------------------------

function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const show = Keyboard.addListener(showEvent, (e) => setHeight(e.endCoordinates?.height ?? 0));
    const hide = Keyboard.addListener(hideEvent, () => setHeight(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return height;
}

// ---- host ---------------------------------------------------------------------------------------

type BackController = { dismiss: (() => void) | null };
const BackContext = React.createContext<{ controller: BackController } | null>(null);

function isConfirmation(alert: AlertRequest): boolean {
  return alert.buttons.length > 1 || alert.buttons.some((b) => b.style === "destructive");
}

export function AlertToastHost({ insideModal = false }: { insideModal?: boolean }) {
  const isTop = useIsTopHost();
  const alert = useCurrentAlert();
  const back = React.useContext(BackContext);
  const [controller] = useState<BackController>(() => ({ dismiss: null }));
  const localBack = useMemo(() => ({ controller: back?.controller ?? controller }), [back, controller]);
  if (!isTop || !alert) return null;

  // A confirmation opened on the main screen gets its own window above every screen.
  // Inside an existing native Modal, draw in that same window: Android can put a nested
  // Modal behind its parent when the parent re-renders (see inline-overlay.tsx).
  if (!insideModal && isConfirmation(alert)) {
    return <BackContext.Provider value={localBack}>
      <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent
        presentationStyle="overFullScreen" onRequestClose={() => localBack.controller.dismiss?.()}>
        <View pointerEvents="auto" style={[StyleSheet.absoluteFill, s.host]} collapsable={false} accessibilityViewIsModal>
          <Pressable style={[StyleSheet.absoluteFill, s.scrim]} accessible={false}
            onPress={() => localBack.controller.dismiss?.()} />
          <AlertCard key={alert.id} alert={alert} />
        </View>
      </Modal>
    </BackContext.Provider>;
  }

  return <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, s.host]} collapsable={false}>
    <AlertCard key={alert.id} alert={alert} />
  </View>;
}

function AlertCard({ alert }: { alert: AlertRequest }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const { height: windowHeight } = useWindowDimensions();
  const translate = useRef(new Animated.ValueXY({ x: 0, y: 40 })).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const closing = useRef(false);
  const dark = colors.scheme === "dark";

  const close = (reason: CloseReason, buttonIndex?: number) => {
    if (closing.current) return;
    closing.current = true;
    Animated.parallel([
      Animated.timing(opacity, { toValue: 0, duration: 160, useNativeDriver: true }),
      Animated.timing(translate.y, { toValue: 40, duration: 160, useNativeDriver: true }),
    ]).start(() => closeAlert(alert.id, reason, buttonIndex));
    // If the animation is interrupted, still close.
    setTimeout(() => closeAlert(alert.id, reason, buttonIndex), 400);
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
      Animated.spring(translate.y, { toValue: 0, damping: 18, stiffness: 180, useNativeDriver: true }),
    ]).start();
  }, [opacity, translate]);

  useEffect(() => {
    if (alert.autoDismissMs == null) return;
    const timer = setTimeout(() => closeRef.current("auto"), alert.autoDismissMs);
    return () => clearTimeout(timer);
  }, [alert.autoDismissMs]);

  const back = React.useContext(BackContext);
  useEffect(() => {
    if (!back) return;
    const dismiss = () => {
      if (alert.cancelable) closeRef.current("back");
    };
    back.controller.dismiss = dismiss;
    return () => {
      if (back.controller.dismiss === dismiss) back.controller.dismiss = null;
    };
  }, [back, alert.cancelable]);

  // Android Back closes the card, like it closed the native dialog.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!alert.cancelable) return true;
      closeRef.current("back");
      return true;
    });
    return () => sub.remove();
  }, [alert.cancelable]);

  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => alert.cancelable && (Math.abs(g.dx) > 8 || g.dy > 8) && !(g.dy < -8),
    onPanResponderMove: (_e, g) => {
      translate.setValue({ x: g.dx, y: Math.max(0, g.dy) });
    },
    onPanResponderRelease: (_e, g) => {
      if (swipeDismisses(g.dx, g.dy, g.vx, g.vy)) {
        const sideways = Math.abs(g.dx) > Math.abs(g.dy);
        closing.current = true;
        Animated.parallel([
          Animated.timing(opacity, { toValue: 0, duration: 160, useNativeDriver: true }),
          Animated.timing(translate, { toValue: sideways ? { x: g.dx < 0 ? -400 : 400, y: Math.max(0, g.dy) } : { x: g.dx, y: 300 }, duration: 160, useNativeDriver: true }),
        ]).start(() => closeAlert(alert.id, "swipe"));
        setTimeout(() => closeAlert(alert.id, "swipe"), 400);
      } else {
        Animated.spring(translate, { toValue: { x: 0, y: 0 }, damping: 18, stiffness: 200, useNativeDriver: true }).start();
      }
    },
    onPanResponderTerminate: () => {
      Animated.spring(translate, { toValue: { x: 0, y: 0 }, damping: 18, stiffness: 200, useNativeDriver: true }).start();
    },
  }), [alert.cancelable, alert.id, opacity, translate]);

  // Above the home indicator / navigation bar, and above the chat input or tab bar when the keyboard is closed.
  const bottom = keyboard > 0 ? keyboard + 12 : insets.bottom + 76;
  const maxHeight = Math.max(160, Math.min(windowHeight * 0.5, windowHeight - bottom - insets.top - 24));
  const toneColor = alert.tone === "error" ? colors.red : colors.purple;
  const surface = dark ? colors.paper : "#FFFEFC";
  const scrollMax = Math.max(72, maxHeight - (alert.buttons.length > 1 || (alert.buttons.length === 1 && alert.buttons[0]!.text !== "OK") ? 70 : 16));
  const showButtons = alert.buttons.length > 1 || (alert.buttons.length === 1 && alert.buttons[0]!.text !== "OK");

  return <Animated.View
    {...pan.panHandlers}
    accessibilityLiveRegion="polite"
    style={[s.card, {
      bottom, maxHeight, opacity, backgroundColor: surface, borderColor: colors.line,
      transform: [{ translateX: translate.x }, { translateY: translate.y }],
    }]}
  >
    <View style={s.row}>
      <Ionicons name={alert.tone === "error" ? "alert-circle-outline" : "information-circle-outline"} size={22} color={toneColor} style={{ marginTop: 11 }} />
      <ScrollView style={[s.textScroll, { maxHeight: scrollMax }]} contentContainerStyle={s.textContent} bounces={false} nestedScrollEnabled>
        {!!alert.title && <Text accessibilityRole="header" style={[s.title, { color: colors.ink }, directionStyle(alert.title, I18nManager.isRTL)]}>{bidiText(alert.title)}</Text>}
        {!!alert.message && <Text style={[s.message, { color: colors.muted }, directionStyle(alert.message, I18nManager.isRTL)]} selectable>{bidiText(alert.message)}</Text>}
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("alertToastUi.dismiss")}
        hitSlop={6}
        onPress={() => close("close")}
        style={({ pressed }) => [s.close, { backgroundColor: pressed ? colors.lilac2 : colors.lilac }]}
      >
        <Ionicons name="close" size={22} color={colors.ink} />
      </Pressable>
    </View>
    {showButtons ? <View style={s.buttons}>
      {alert.buttons.map((button, index) => {
        const cancel = button.style === "cancel";
        const destructive = button.style === "destructive";
        return <Pressable
          key={index}
          accessibilityRole="button"
          onPress={() => close("button", index)}
          style={({ pressed }) => [s.button, cancel ? { borderColor: colors.line, borderWidth: StyleSheet.hairlineWidth } : { backgroundColor: destructive ? colors.red : colors.purple }, pressed && { opacity: 0.8 }]}
        >
          <Text numberOfLines={1} style={[s.buttonText, { color: cancel ? colors.ink : "#FFFFFF" }]}>{button.text ?? t("alertToastUi.ok")}</Text>
        </Pressable>;
      })}
    </View> : null}
  </Animated.View>;
}

// ---- install ------------------------------------------------------------------------------------

let patched = false;

/** Call once, before the app renders: replaces Alert.alert and adds a host inside every Modal. */
export function installAlertToasts() {
  if (patched) return;
  patched = true;
  installAlertOverride(ReactNative.Alert as unknown as { alert: (...args: any[]) => void });
  const Original = Modal as unknown as React.ComponentType<any>;
  const Wrapped = React.forwardRef<unknown, any>(function ModalWithAlertHost(props, ref) {
    const [value] = useState(() => ({ controller: { dismiss: null } as BackController }));
    const onRequestClose = (...args: unknown[]) => {
      if (value.controller.dismiss) {
        value.controller.dismiss();
        return;
      }
      props.onRequestClose?.(...args);
    };
    return <Original {...props} ref={ref} onRequestClose={onRequestClose}>
      {props.children}
      <BackContext.Provider value={value}><AlertToastHost insideModal /></BackContext.Provider>
    </Original>;
  });
  Wrapped.displayName = "Modal";
  const Context = (Original as unknown as { Context?: unknown }).Context;
  if (Context) (Wrapped as unknown as { Context?: unknown }).Context = Context;
  try {
    // Babel copies React Native's CommonJS exports into a separate namespace for
    // import * as ReactNative. Patch the actual module that every screen reads.
    const actualReactNative = require("react-native") as typeof ReactNative;
    Object.defineProperty(actualReactNative, "Modal", { configurable: true, enumerable: true, get: () => Wrapped });
  } catch {
    // If Modal can't be replaced, alerts inside modals still work through the root host after the modal closes.
  }
}

const s = StyleSheet.create({
  // The outer container determines the order among screens and sheets; the card's own
  // zIndex and elevation only apply within this container.
  host: { zIndex: 10000, elevation: 10000 },
  scrim: { backgroundColor: "rgba(0,0,0,0.55)" },
  card: {
    position: "absolute", left: 12, right: 12, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: 14, paddingRight: 6, paddingVertical: 6,
    elevation: 12, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 16, shadowOffset: { width: 0, height: 6 },
    zIndex: 10000,
  },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 10, flexShrink: 1 },
  textScroll: { flex: 1, flexGrow: 1 },
  textContent: { paddingVertical: 10, paddingRight: 4 },
  title: { fontSize: 16, fontWeight: "700", lineHeight: 21 },
  message: { fontSize: 14, lineHeight: 20, marginTop: 3 },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", marginTop: 1 },
  buttons: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, paddingRight: 8, paddingBottom: 8, paddingTop: 2 },
  button: { minHeight: 44, minWidth: 72, paddingHorizontal: 16, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 15, fontWeight: "700" },
});
