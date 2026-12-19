/**
 * Places Map: reuses Sophia's existing MapLibre + OpenFreeMap WebView engine
 * (journey-map-html.ts + map-libs.generated.ts) with zero API keys and full Arabic RTL labels.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { appLocale } from "./i18n";
import {
  ATTRIBUTION,
  MAP_LOADING_BG,
  MAP_ORIGIN,
  buildMapHtml,
  isMapNavigationAllowed,
  mapCommandScript,
  mapUpdateScript,
  parseMapEvent,
  type LatLng,
  type MapMarker,
  type MapState,
} from "./journey-map-html";
import { MAPLIBRE_CSS, MAPLIBRE_JS, MAP_RTL_PLUGIN_JS } from "./map-libs.generated";
import { useColors } from "./theme";
import type { PlaceResult } from "./horizon-model";

const NativeWebView: any = WebView;
type WebViewHandle = { injectJavaScript: (script: string) => void };

export function PlacesMap({
  center,
  places,
  selectedId,
  onSelectPlace,
  height = 240,
}: {
  center: LatLng | null;
  places: PlaceResult[];
  selectedId: string | null;
  onSelectPlace: (place: PlaceResult) => void;
  height?: number;
}) {
  const colors = useColors();
  const webRef = useRef<WebViewHandle | null>(null);
  const [ready, setReady] = useState(false);
  const mapTheme = colors.scheme === "dark" ? "dark" : "light";

  const html = useMemo(
    () =>
      buildMapHtml(
        { js: MAPLIBRE_JS, css: MAPLIBRE_CSS, rtl: MAP_RTL_PLUGIN_JS },
        {
          theme: mapTheme,
          mode: "view",
          interactive: true,
          accent: colors.purple,
          center: center ?? { lat: 31.9539, lng: 35.9106 },
          zoom: 13,
          lang: appLocale(),
          fitOnFirst: true,
        },
      ),
    // Keep the WebView mounted; updates flow via mapUpdateScript
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mapTheme],
  );

  const state: MapState = useMemo(() => {
    const markers: MapMarker[] = places.map((p, i) => ({
      id: p.id,
      kind: "stop",
      lat: p.lat,
      lng: p.lng,
      color: p.id === selectedId ? colors.amber : colors.purple,
      label: String(i + 1),
      current: p.id === selectedId,
    }));
    if (center) {
      markers.unshift({
        id: "__center__",
        kind: "live",
        lat: center.lat,
        lng: center.lng,
        color: colors.green,
        label: "•",
      });
    }
    return { markers, route: [], planned: [], trails: [] };
  }, [places, selectedId, center, colors.amber, colors.purple, colors.green]);

  useEffect(() => {
    if (!ready) return;
    webRef.current?.injectJavaScript(mapUpdateScript(state));
  }, [ready, state]);

  useEffect(() => {
    if (!ready || !selectedId) return;
    webRef.current?.injectJavaScript(mapCommandScript({ type: "focus", id: selectedId, zoom: 15 }));
  }, [ready, selectedId]);

  useEffect(() => {
    if (!ready || !center) return;
    if (places.length > 0) {
      webRef.current?.injectJavaScript(mapCommandScript({ type: "fit", animate: true }));
    } else {
      webRef.current?.injectJavaScript(mapCommandScript({ type: "center", lat: center.lat, lng: center.lng, zoom: 13, animate: true }));
    }
  }, [ready, center?.lat, center?.lng, places.length]);

  const byId = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);

  return (
    <View style={[styles.frame, { height, borderColor: colors.line, backgroundColor: MAP_LOADING_BG }]}>
      <NativeWebView
        ref={webRef}
        originWhitelist={["https://*", "about:*"]}
        source={{ html, baseUrl: MAP_ORIGIN }}
        javaScriptEnabled
        domStorageEnabled
        geolocationEnabled={false}
        scrollEnabled={false}
        onShouldStartLoadWithRequest={(req: { url?: string }) => isMapNavigationAllowed(req.url ?? "")}
        onMessage={(event: { nativeEvent?: { data?: string } }) => {
          const parsed = parseMapEvent(event.nativeEvent?.data ?? "");
          if (!parsed) return;
          if (parsed.type === "ready") {
            setReady(true);
            webRef.current?.injectJavaScript(mapUpdateScript(state));
          } else if (parsed.type === "marker") {
            const hit = byId.get(parsed.id);
            if (hit) onSelectPlace(hit);
          }
        }}
        style={styles.web}
      />
      {!ready ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.loading]}>
          <ActivityIndicator color={colors.purple} />
        </View>
      ) : null}
      <View pointerEvents="none" style={[styles.attrib, { backgroundColor: colors.scheme === "dark" ? "rgba(12,14,26,0.72)" : "rgba(255,255,255,0.82)" }]}>
        <Text style={[styles.attribText, { color: colors.muted }]}>{ATTRIBUTION}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { borderRadius: 20, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth },
  web: { flex: 1, backgroundColor: "transparent" },
  loading: { alignItems: "center", justifyContent: "center" },
  attrib: { position: "absolute", bottom: 6, right: 8, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  attribText: { fontSize: 9.5, fontWeight: "600" },
});
