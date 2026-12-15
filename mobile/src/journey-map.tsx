/**
 * Journeys maps: a MapLibre WebView (see journey-map-html.ts for the approach), the map card on the
 * timeline, the full-screen map, the "pick a place" map and small map previews for stops.
 *
 * Overlays are drawn inside the Journeys host (no nested Modals), so they always sit on top. Every
 * animation is a timing curve; nothing springs.
 */
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { scheduleOnRN } from "react-native-worklets";
import { appLocale, dirIcon, t } from "./i18n";
import {
  ATTRIBUTION, MAP_LOADING_BG, MAP_ORIGIN, buildMapHtml, isMapNavigationAllowed, mapCommandScript, mapUpdateScript, parseMapEvent, snapshotKey, snapshotScript, zoomFor,
  type LatLng, type MapCommand, type MapEvent, type MapState, type MapTheme, type SnapshotJob,
} from "./journey-map-html";
import { hasMapContent, journeyMapState, personColor, updateTrails } from "./journey-map-model";
import { personName, type JourneyDetail, type JourneyPerson } from "./journey-model";
import { MAPLIBRE_CSS, MAPLIBRE_JS, MAP_RTL_PLUGIN_JS } from "./map-libs.generated";
import { PressableScale, useReduceMotion } from "./motion";
import { PersonBadge } from "./person-badge";
import { useColors } from "./theme";

// react-native-webview's class typings do not match this React version (App.tsx does the same).
const NativeWebView: any = WebView;
type WebViewHandle = { injectJavaScript: (script: string) => void };
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const EASE_IN = Easing.bezier(0.4, 0, 1, 1);
const LIBS = { js: MAPLIBRE_JS, css: MAPLIBRE_CSS, rtl: MAP_RTL_PLUGIN_JS };
const mapLang = () => (appLocale().startsWith("ar") ? "ar" : "en") as "ar" | "en";

// ---------- Back button for overlays inside the Journeys host ----------

const backStack: (() => void)[] = [];
/** Lets the host's back button close the top-most overlay first. */
export function useOverlayBack(active: boolean, onBack: () => void) {
  const ref = useRef(onBack);
  ref.current = onBack;
  useEffect(() => {
    if (!active) return;
    const entry = () => ref.current();
    backStack.push(entry);
    return () => { const i = backStack.lastIndexOf(entry); if (i >= 0) backStack.splice(i, 1); };
  }, [active]);
}
/** Called by the host's onRequestClose. Returns true when an overlay handled it. */
export function runOverlayBack() {
  const top = backStack[backStack.length - 1];
  if (!top) return false;
  top();
  return true;
}

export function useMapTheme(): MapTheme {
  return useColors().scheme === "dark" ? "dark" : "light";
}

/** Fades and lifts an overlay in and out (timing only). Calls onClosed after the exit. */
export function useOverlayMotion(open: boolean) {
  const reduce = useReduceMotion();
  const [mounted, setMounted] = useState(open);
  const shown = useSharedValue(0);
  useEffect(() => {
    if (open) {
      setMounted(true);
      shown.value = withTiming(1, { duration: reduce ? 120 : 300, easing: EASE_OUT });
    } else if (mounted) {
      shown.value = withTiming(0, { duration: reduce ? 90 : 220, easing: EASE_IN }, (done) => { if (done) scheduleOnRN(setMounted, false); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const style = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ scale: reduce ? 1 : 0.985 + 0.015 * shown.value }] }));
  return { mounted, style };
}

// ---------- The WebView ----------

export type MapHandle = { command: (command: MapCommand) => void };

export function JourneyMapView({ state, accent, interactive, mode = "view", center, zoom, fitOnFirst, onEvent, onFailed, handleRef, style }: {
  state: MapState | null;
  accent: string;
  interactive: boolean;
  mode?: "view" | "pick" | "snapshot";
  center?: LatLng | null;
  zoom?: number;
  fitOnFirst?: boolean;
  onEvent?: (event: MapEvent) => void;
  onFailed?: () => void;
  handleRef?: React.MutableRefObject<MapHandle | null>;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const theme = useMapTheme();
  const reduce = useReduceMotion();
  const ref = useRef<WebViewHandle | null>(null);
  const ready = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const fade = useSharedValue(0);
  const initial = useRef({ center, zoom });
  const html = useMemo(() => buildMapHtml(LIBS, { theme, mode, interactive, accent, lang: mapLang(), center: initial.current.center ?? null, zoom: initial.current.zoom, fitOnFirst }), [theme, mode, interactive, accent, fitOnFirst]);
  const stateRef = useRef(state);
  stateRef.current = state;
  const eventRef = useRef(onEvent);
  eventRef.current = onEvent;

  useEffect(() => { ready.current = false; setLoaded(false); fade.value = 0; }, [html, fade]);
  useEffect(() => { if (ready.current && state) ref.current?.injectJavaScript(mapUpdateScript(state)); }, [state]);
  useEffect(() => {
    if (!handleRef) return;
    handleRef.current = { command: (command) => ref.current?.injectJavaScript(mapCommandScript(command)) };
    return () => { handleRef.current = null; };
  }, [handleRef]);

  const onMessage = (event: { nativeEvent: { data: unknown } }) => {
    const parsed = parseMapEvent(event.nativeEvent.data);
    if (!parsed) return;
    if (parsed.type === "ready") {
      ready.current = true;
      if (stateRef.current) ref.current?.injectJavaScript(mapUpdateScript(stateRef.current));
      setLoaded(true);
      fade.value = withTiming(1, { duration: reduce ? 0 : 380, easing: EASE_OUT });
    }
    if (parsed.type === "error") onFailed?.();
    eventRef.current?.(parsed);
  };
  const webStyle = useAnimatedStyle(() => ({ opacity: mode === "snapshot" ? 1 : fade.value }));

  return <View style={[{ overflow: "hidden", backgroundColor: MAP_LOADING_BG }, style]}>
    <Animated.View style={[StyleSheet.absoluteFill, webStyle]}>
      <NativeWebView
        ref={ref}
        source={{ html, baseUrl: MAP_ORIGIN + "/" }}
        originWhitelist={[MAP_ORIGIN + "/*", MAP_ORIGIN, "about:*"]}
        onShouldStartLoadWithRequest={(request: { url: string }) => isMapNavigationAllowed(request.url)}
        onMessage={onMessage}
        onRenderProcessGone={() => onFailed?.()}
        onContentProcessDidTerminate={() => onFailed?.()}
        onError={() => onFailed?.()}
        javaScriptEnabled
        domStorageEnabled={false}
        geolocationEnabled={false}
        javaScriptCanOpenWindowsAutomatically={false}
        setSupportMultipleWindows={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        mixedContentMode="never"
        allowsLinkPreview={false}
        bounces={false}
        overScrollMode="never"
        scrollEnabled={false}
        setBuiltInZoomControls={false}
        textZoom={100}
        androidLayerType="hardware"
        applicationNameForUserAgent="SophiaJourneys/1.0"
        webviewDebuggingEnabled={__DEV__}
        style={{ flex: 1, backgroundColor: "transparent" }}
      />
    </Animated.View>
    {!loaded && mode !== "snapshot" ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center]}><ActivityIndicator color={colors.purple} /></View> : null}
  </View>;
}

export function Attribution({ dark }: { dark?: boolean }) {
  return <Text numberOfLines={1} style={[styles.attribution, { color: dark ? "rgba(255,255,255,0.78)" : "rgba(0,0,0,0.6)" }]}>{ATTRIBUTION}</Text>;
}

/** Live trails kept in memory while the timeline is open. */
export function useLiveTrails(live: JourneyDetail["live"] | undefined) {
  const [trails, setTrails] = useState<Record<string, LatLng[]>>({});
  useEffect(() => { if (live) setTrails((current) => updateTrails(current, live)); }, [live]);
  return trails;
}

// ---------- Card on the timeline ----------

export function JourneyMapCard({ journey, people, accent, trails, onOpen, fallback }: {
  journey: JourneyDetail; people: Record<string, JourneyPerson>; accent: string; trails: Record<string, LatLng[]>; onOpen: () => void; fallback: React.ReactNode;
}) {
  const colors = useColors();
  const theme = useMapTheme();
  const [failed, setFailed] = useState(false);
  const state = useMemo(() => journeyMapState(journey, people, accent, trails), [journey, people, accent, trails]);
  if (!hasMapContent(state)) return null;
  if (failed) return <>{fallback}</>;
  const live = journey.live.filter((share) => share.position);
  return <View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.paper }]}>
    <JourneyMapView state={state} accent={accent} interactive={false} fitOnFirst onFailed={() => setFailed(true)} style={styles.cardMap} />
    <Pressable accessibilityRole="button" accessibilityLabel={t("jmap.open")} onPress={onOpen} style={StyleSheet.absoluteFill} />
    <View pointerEvents="none" style={styles.cardTop}>
      {live.length ? <View style={styles.cardPill}><View style={[styles.dot, { backgroundColor: "#22C55E" }]} /><Text style={styles.cardPillText} numberOfLines={1}>{live.map((share) => personName(people[share.userId], "")).join(", ")}</Text></View> : <View />}
      <View style={styles.expand}><Ionicons name="expand-outline" size={16} color="#fff" /></View>
    </View>
    <View pointerEvents="none" style={styles.cardBottom}><Attribution dark={theme === "dark"} /></View>
  </View>;
}

// ---------- Full-screen map ----------

export function JourneyMapScreen({ open, journey, people, accent, viewerId, trails, focusId, onClose }: {
  open: boolean; journey: JourneyDetail; people: Record<string, JourneyPerson>; accent: string; viewerId: string; trails: Record<string, LatLng[]>; focusId: string | null; onClose: () => void;
}) {
  const colors = useColors();
  const theme = useMapTheme();
  const insets = useSafeAreaInsets();
  const { mounted, style } = useOverlayMotion(open);
  useOverlayBack(open, onClose);
  const handle = useRef<MapHandle | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const state = useMemo(() => journeyMapState(journey, people, accent, trails), [journey, people, accent, trails]);
  useEffect(() => { if (!open) setReady(false); }, [open]);
  useEffect(() => {
    if (ready && focusId) handle.current?.command({ type: "focus", id: focusId, zoom: 15 });
  }, [ready, focusId]);
  if (!mounted) return null;
  const live = journey.live.filter((share) => share.position);
  const stops = journey.stops.filter((stop) => stop.location);
  const mine = live.find((share) => share.userId === viewerId);
  const dark = theme === "dark";
  const chipBg = dark ? "rgba(20,18,28,0.86)" : "rgba(255,255,255,0.94)";
  const chipInk = dark ? "#fff" : "#1b1b1f";
  return <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, zIndex: 50 }, style]}>
    {failed ? <View style={[StyleSheet.absoluteFill, styles.center, { padding: 30 }]}><Ionicons name="map-outline" size={30} color={colors.muted} /><Text style={{ color: colors.muted, textAlign: "center", marginTop: 10 }}>{t("jmap.unavailable")}</Text></View>
      : <JourneyMapView state={state} accent={accent} interactive fitOnFirst={!focusId} handleRef={handle} onFailed={() => setFailed(true)} onEvent={(event) => {
        if (event.type === "ready") setReady(true);
      }} style={StyleSheet.absoluteFill} />}
    {!hasMapContent(state) ? <View pointerEvents="none" style={[styles.emptyNote, { top: insets.top + 70, backgroundColor: chipBg }]}><Text style={{ color: chipInk, fontSize: 12.5, textAlign: "center" }}>{t("jmap.noPlaces")}</Text></View> : null}
    <View style={[styles.screenTop, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
      <PressableScale accessibilityRole="button" accessibilityLabel={t("journeys.back")} pressedScale={0.9} haptic onPress={onClose} style={[styles.roundBtn, { backgroundColor: chipBg }]}>
        <Ionicons name={dirIcon("chevron-back")} size={21} color={chipInk} />
      </PressableScale>
      <View style={[styles.titlePill, { backgroundColor: chipBg }]}>
        <Text numberOfLines={1} style={{ color: chipInk, fontWeight: "800", fontSize: 14, textAlign: "center" }}>{journey.title}</Text>
        {live.length ? <Text style={{ color: chipInk, opacity: 0.7, fontSize: 11, textAlign: "center", marginTop: 1 }}>{t("jmap.liveCount", { count: live.length })}</Text> : null}
      </View>
      <View style={{ width: 42 }} />
    </View>
    <View style={[styles.sideButtons, { top: insets.top + 70 }]} pointerEvents="box-none">
      <PressableScale accessibilityRole="button" accessibilityLabel={t("jmap.fit")} pressedScale={0.9} haptic onPress={() => handle.current?.command({ type: "fit" })} style={[styles.roundBtn, { backgroundColor: chipBg }]}>
        <Ionicons name="scan-outline" size={19} color={chipInk} />
      </PressableScale>
      {mine ? <PressableScale accessibilityRole="button" accessibilityLabel={t("jmap.me")} pressedScale={0.9} haptic onPress={() => handle.current?.command({ type: "focus", id: "live:" + viewerId })} style={[styles.roundBtn, { backgroundColor: chipBg }]}>
        <Ionicons name="locate" size={19} color={accent} />
      </PressableScale> : null}
    </View>
    <View style={[styles.screenBottom, { paddingBottom: insets.bottom + 10 }]} pointerEvents="box-none">
      {live.length || stops.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 14 }}>
        {live.map((share) => <PressableScale key={share.userId} accessibilityRole="button" pressedScale={0.95} onPress={() => handle.current?.command({ type: "focus", id: "live:" + share.userId })} style={[styles.chip, { backgroundColor: chipBg, borderColor: personColor(share.userId) }]}>
          <PersonBadge person={people[share.userId]} size={22} title={personName(people[share.userId], "?")} />
          <Text numberOfLines={1} style={[styles.chipText, { color: chipInk }]}>{share.userId === viewerId ? t("journeys.you") : personName(people[share.userId], "")}</Text>
          <View style={[styles.dot, { backgroundColor: "#22C55E" }]} />
        </PressableScale>)}
        {stops.map((stop, index) => <PressableScale key={stop.id} accessibilityRole="button" pressedScale={0.95} onPress={() => handle.current?.command({ type: "focus", id: "stop:" + stop.id })} style={[styles.chip, { backgroundColor: chipBg, borderColor: "transparent" }]}>
          <View style={[styles.num, { backgroundColor: stop.planned ? "transparent" : accent, borderColor: accent }]}><Text style={{ color: stop.planned ? accent : "#fff", fontSize: 10, fontWeight: "800" }}>{index + 1}</Text></View>
          <Text numberOfLines={1} style={[styles.chipText, { color: chipInk }]}>{stop.place}</Text>
        </PressableScale>)}
      </ScrollView> : null}
      <View style={{ paddingHorizontal: 14, marginTop: 8 }}><Attribution dark={dark} /></View>
    </View>
  </Animated.View>;
}

// ---------- Pick a place ----------

export function MapPicker({ open, initial, accent, onCancel, onPick, onLocateMe }: {
  open: boolean; initial: LatLng | null; accent: string; onCancel: () => void; onPick: (point: LatLng) => void; onLocateMe?: () => Promise<LatLng | null>;
}) {
  const colors = useColors();
  const theme = useMapTheme();
  const insets = useSafeAreaInsets();
  const { mounted, style } = useOverlayMotion(open);
  useOverlayBack(open, onCancel);
  const handle = useRef<MapHandle | null>(null);
  const [center, setCenter] = useState<LatLng | null>(initial);
  const [failed, setFailed] = useState(false);
  const [locating, setLocating] = useState(false);
  useEffect(() => { if (open) setCenter(initial); }, [open, initial]);
  if (!mounted) return null;
  const dark = theme === "dark";
  const chipBg = dark ? "rgba(20,18,28,0.86)" : "rgba(255,255,255,0.94)";
  const chipInk = dark ? "#fff" : "#1b1b1f";
  const locate = async () => {
    if (!onLocateMe || locating) return;
    setLocating(true);
    try { const point = await onLocateMe(); if (point) handle.current?.command({ type: "center", lat: point.lat, lng: point.lng, zoom: 15 }); } finally { setLocating(false); }
  };
  return <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, zIndex: 60 }, style]}>
    {failed ? <View style={[StyleSheet.absoluteFill, styles.center, { padding: 30 }]}><Text style={{ color: colors.muted, textAlign: "center" }}>{t("jmap.unavailable")}</Text></View>
      : <JourneyMapView state={null} accent={accent} interactive mode="pick" center={initial ?? undefined} zoom={initial ? 14 : 6.5} handleRef={handle} onFailed={() => setFailed(true)}
        onEvent={(event) => { if (event.type === "center") setCenter({ lat: event.lat, lng: event.lng }); }} style={StyleSheet.absoluteFill} />}
    <View style={[styles.screenTop, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
      <PressableScale accessibilityRole="button" accessibilityLabel={t("app.close")} pressedScale={0.9} onPress={onCancel} style={[styles.roundBtn, { backgroundColor: chipBg }]}><Ionicons name="close" size={20} color={chipInk} /></PressableScale>
      <View style={[styles.titlePill, { backgroundColor: chipBg }]}>
        <Text style={{ color: chipInk, fontWeight: "800", fontSize: 14, textAlign: "center" }}>{t("jmap.pickTitle")}</Text>
        <Text style={{ color: chipInk, opacity: 0.7, fontSize: 11, textAlign: "center", marginTop: 1 }} numberOfLines={2}>{t("jmap.pickHint")}</Text>
      </View>
      {onLocateMe ? <PressableScale accessibilityRole="button" accessibilityLabel={t("jmap.myLocation")} pressedScale={0.9} onPress={() => void locate()} style={[styles.roundBtn, { backgroundColor: chipBg }]}>
        {locating ? <ActivityIndicator size="small" color={accent} /> : <Ionicons name="locate" size={19} color={accent} />}
      </PressableScale> : <View style={{ width: 42 }} />}
    </View>
    <View style={[styles.screenBottom, { paddingBottom: insets.bottom + 14, paddingHorizontal: 18 }]} pointerEvents="box-none">
      <PressableScale accessibilityRole="button" pressedScale={0.97} haptic disabled={!center} onPress={() => center && onPick(center)} style={[styles.confirm, { backgroundColor: accent, opacity: center ? 1 : 0.5 }]}>
        <Ionicons name="checkmark" size={18} color="#fff" /><Text style={{ color: "#fff", fontWeight: "800", fontSize: 15 }}>{t("jmap.useThis")}</Text>
      </PressableScale>
      <View style={{ marginTop: 8 }}><Attribution dark={dark} /></View>
    </View>
  </Animated.View>;
}

// ---------- Map previews for stops (one shared offscreen renderer) ----------

type SnapshotRequest = (job: { lat: number; lng: number; zoom: number }) => Promise<string | null>;
const SnapshotContext = createContext<SnapshotRequest | null>(null);
const snapshotCache = new Map<string, string | null>();

/** Renders map snapshots one by one in a single hidden WebView (one WebGL context for all previews). */
export function MapSnapshotHost({ accent, children }: { accent: string; children: React.ReactNode }) {
  const theme = useMapTheme();
  const handle = useRef<{ inject: (script: string) => void } | null>(null);
  const [active, setActive] = useState(false);
  const [failed, setFailed] = useState(false);
  const queue = useRef<{ job: SnapshotJob; key: string; resolve: (value: string | null) => void }[]>([]);
  const busy = useRef<string | null>(null);
  const ready = useRef(false);
  const view = useRef<WebViewHandle | null>(null);

  const pump = useCallback(() => {
    if (!ready.current || busy.current) return;
    const next = queue.current[0];
    if (!next) return;
    busy.current = next.job.id;
    view.current?.injectJavaScript(snapshotScript(next.job));
  }, []);
  handle.current = { inject: (script) => view.current?.injectJavaScript(script) };

  const request = useCallback<SnapshotRequest>((job) => {
    const key = snapshotKey(job, theme);
    if (snapshotCache.has(key)) return Promise.resolve(snapshotCache.get(key) ?? null);
    if (failed) return Promise.resolve(null);
    setActive(true);
    return new Promise((resolve) => {
      queue.current.push({ job: { ...job, id: key }, key, resolve });
      pump();
    });
  }, [theme, failed, pump]);

  const finish = (id: string, data: string | null) => {
    const index = queue.current.findIndex((entry) => entry.job.id === id);
    if (index >= 0) {
      const [entry] = queue.current.splice(index, 1);
      snapshotCache.set(entry!.key, data);
      if (snapshotCache.size > 80) snapshotCache.delete(snapshotCache.keys().next().value!);
      entry!.resolve(data);
    }
    busy.current = null;
    pump();
  };
  const fail = () => {
    setFailed(true);
    for (const entry of queue.current.splice(0)) entry.resolve(null);
    busy.current = null;
  };
  const html = useMemo(() => buildMapHtml(LIBS, { theme, mode: "snapshot", interactive: false, accent, lang: mapLang() }), [theme, accent]);

  return <SnapshotContext.Provider value={request}>
    {children}
    {active && !failed ? <View pointerEvents="none" style={styles.snapHost}>
      <NativeWebView
        ref={view}
        source={{ html, baseUrl: MAP_ORIGIN + "/" }}
        originWhitelist={[MAP_ORIGIN + "/*", MAP_ORIGIN, "about:*"]}
        onShouldStartLoadWithRequest={(r: { url: string }) => isMapNavigationAllowed(r.url)}
        onMessage={(event: { nativeEvent: { data: unknown } }) => {
          const parsed = parseMapEvent(event.nativeEvent.data);
          if (!parsed) return;
          if (parsed.type === "ready") { ready.current = true; pump(); }
          if (parsed.type === "snapshot") finish(parsed.id, parsed.data);
          if (parsed.type === "error") fail();
        }}
        onRenderProcessGone={fail}
        onContentProcessDidTerminate={fail}
        javaScriptEnabled
        geolocationEnabled={false}
        allowFileAccess={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        mixedContentMode="never"
        scrollEnabled={false}
        androidLayerType="hardware"
        style={{ width: 360, height: 180, backgroundColor: "transparent" }}
      />
    </View> : null}
  </SnapshotContext.Provider>;
}

/** A small static map of one place with a pin, for a stop on the timeline. Tap opens the full map there. */
export function MiniMapPreview({ lat, lng, precision, accent, onPress }: { lat: number; lng: number; precision: "coarse" | "precise"; accent: string; onPress: () => void }) {
  const colors = useColors();
  const theme = useMapTheme();
  const request = useContext(SnapshotContext);
  const zoom = zoomFor(precision);
  const [uri, setUri] = useState<string | null | undefined>(() => snapshotCache.get(snapshotKey({ lat, lng, zoom }, theme)));
  useEffect(() => {
    if (!request || uri) return;
    let live = true;
    void request({ lat, lng, zoom }).then((data) => { if (live) setUri(data); });
    return () => { live = false; };
  }, [request, lat, lng, zoom, uri]);
  if (uri === null || !request) return null;
  return <PressableScale accessibilityRole="button" accessibilityLabel={t("jmap.viewOnMap")} pressedScale={0.98} onPress={onPress} style={[styles.preview, { borderColor: colors.line, backgroundColor: theme === "dark" ? "#141414" : "#ecebe8" }]}>
    {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" transition={260} /> : <View style={[StyleSheet.absoluteFill, styles.center]}><ActivityIndicator size="small" color={colors.faint} /></View>}
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center]}>
      {precision === "coarse" ? <View style={[styles.area, { borderColor: accent, backgroundColor: accent + "22" }]} /> : <Ionicons name="location" size={28} color={accent} style={styles.pinShadow} />}
    </View>
    <View pointerEvents="none" style={styles.previewAttr}><Text style={[styles.attribution, { color: theme === "dark" ? "rgba(255,255,255,0.7)" : "rgba(0,0,0,0.55)" }]}>© OpenStreetMap</Text></View>
  </PressableScale>;
}

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center" },
  attribution: { fontSize: 9.5, textAlign: "left" },
  card: { height: 200, borderRadius: 22, borderWidth: 1, overflow: "hidden", marginBottom: 14 },
  cardMap: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  cardTop: { position: "absolute", top: 10, start: 10, end: 10, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardPill: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: "rgba(10,8,20,0.62)", maxWidth: "75%" },
  cardPillText: { color: "#fff", fontSize: 11.5, fontWeight: "700" },
  expand: { width: 32, height: 32, borderRadius: 16, backgroundColor: "rgba(10,8,20,0.55)", alignItems: "center", justifyContent: "center" },
  cardBottom: { position: "absolute", bottom: 6, start: 10, end: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  screenTop: { position: "absolute", top: 0, start: 0, end: 0, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 },
  titlePill: { flex: 1, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18 },
  roundBtn: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4 },
  sideButtons: { position: "absolute", end: 14, gap: 10 },
  screenBottom: { position: "absolute", bottom: 0, start: 0, end: 0 },
  emptyNote: { position: "absolute", start: 30, end: 30, padding: 12, borderRadius: 16 },
  chip: { flexDirection: "row", alignItems: "center", gap: 7, paddingStart: 6, paddingEnd: 12, paddingVertical: 6, borderRadius: 18, borderWidth: 1.5, maxWidth: 220 },
  chipText: { fontSize: 12.5, fontWeight: "700", flexShrink: 1 },
  num: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  confirm: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 52, borderRadius: 18 },
  snapHost: { position: "absolute", top: 0, left: 0, width: 360, height: 180, opacity: 0.01, zIndex: -1 },
  preview: { height: 112, borderRadius: 16, borderWidth: 1, overflow: "hidden", marginTop: 10 },
  previewAttr: { position: "absolute", bottom: 3, end: 6 },
  area: { width: 54, height: 54, borderRadius: 27, borderWidth: 1.5 },
  pinShadow: { marginTop: -24, textShadowColor: "rgba(0,0,0,0.35)", textShadowRadius: 6 },
});
