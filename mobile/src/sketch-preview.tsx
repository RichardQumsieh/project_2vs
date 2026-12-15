import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppState, Image, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { WebView } from "react-native-webview";
import type { StudioFiles } from "../../frontend/lib/studio/spec";
import { parseSketchPreviewMessage, SKETCH_PAN_ACTIVE_X, SKETCH_PAN_FAIL_Y } from "./sketch-preview-html";
import { buildStudioHtml, isStudioNavigationAllowed, studioOrigin } from "./studio-html";
import { t } from "./i18n";

// react-native-webview's class typings do not match this React version (studio-webview.tsx does the same).
const NativeWebView: any = WebView;
type WebViewHandle = { injectJavaScript: (script: string) => void };

/**
 * A small live 3D view of a Sketch → 3D scene, with no background, shown right in a chat bubble.
 * The WebView never receives touches (pointerEvents none): a native pan gesture turns the model by
 * sending the drag into the page, and a tap opens the full viewer. It renders only while mounted
 * (the card mounts it only while visible and within the live cap) and pauses while paused or backgrounded.
 */
export function SketchPreview({ files, appId, name, version, size, paused, onOpen, onSnapshot, onStatic, onReady }: {
  files: StudioFiles;
  appId: string;
  name: string;
  version: number;
  size: number;
  paused: boolean;
  onOpen: () => void;
  onSnapshot: (url: string) => void;
  /** The scene has no orbit controls or failed: the card keeps just a snapshot. */
  onStatic: () => void;
  onReady?: () => void;
}) {
  const ref = useRef<WebViewHandle | null>(null);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const [crashed, setCrashed] = useState(0);
  const origin = studioOrigin("sketch-" + appId);
  const html = useMemo(() => buildStudioHtml(files, { appId: "sketch-" + appId, name, version }, { transparent: "preview" }), [files, appId, name, version]);
  const run = (code: string) => ref.current?.injectJavaScript("try{" + code + "}catch(e){}true;");
  const last = useRef({ x: 0, y: 0 });
  const handlers = useRef({ onOpen, onSnapshot, onStatic, onReady });
  handlers.current = { onOpen, onSnapshot, onStatic, onReady };

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setAppActive(state === "active"));
    return () => sub.remove();
  }, []);
  const stopped = paused || !appActive;
  const stoppedRef = useRef(stopped);
  stoppedRef.current = stopped;
  useEffect(() => { run("window.__sp&&window.__sp.pause(" + stopped + ")"); }, [stopped]);

  const gesture = useMemo(() => {
    const pan = Gesture.Pan().runOnJS(true).maxPointers(1)
      .activeOffsetX([-SKETCH_PAN_ACTIVE_X, SKETCH_PAN_ACTIVE_X])
      .failOffsetY([-SKETCH_PAN_FAIL_Y, SKETCH_PAN_FAIL_Y])
      .onStart(() => { last.current = { x: 0, y: 0 }; })
      .onUpdate((event) => {
        const dx = event.translationX - last.current.x, dy = event.translationY - last.current.y;
        last.current = { x: event.translationX, y: event.translationY };
        run("window.__sp&&window.__sp.drag(" + dx.toFixed(1) + "," + dy.toFixed(1) + ")");
      })
      .onFinalize(() => run("window.__sp&&window.__sp.end()"));
    const tap = Gesture.Tap().runOnJS(true).maxDuration(350).maxDistance(12)
      .onEnd((_event, success) => { if (success) handlers.current.onOpen(); });
    return Gesture.Race(pan, tap);
  }, []);

  function onMessage(event: { nativeEvent: { data: unknown } }) {
    const message = parseSketchPreviewMessage(event.nativeEvent.data);
    if (!message) return;
    if (message.k === "snap") handlers.current.onSnapshot(message.url);
    else if (message.k === "ready") handlers.current.onReady?.();
    else if (message.k === "noorbit" || message.k === "error") handlers.current.onStatic();
  }

  return <GestureDetector gesture={gesture}>
    <View collapsable={false} style={{ width: size, height: size }} accessible accessibilityRole="adjustable"
      accessibilityLabel={name + ", 3D sketch. Drag sideways to rotate. Double tap to open full size."}
      accessibilityActions={[{ name: "activate", label: t("sketchPreview.openFullSize") }]} onAccessibilityAction={() => handlers.current.onOpen()}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <NativeWebView
          key={String(crashed)}
          ref={ref}
          source={{ html, baseUrl: origin + "/" }}
          originWhitelist={[origin + "/*", origin, "about:*"]}
          onShouldStartLoadWithRequest={(request: { url: string }) => isStudioNavigationAllowed(request.url, origin)}
          onMessage={onMessage}
          onLoadEnd={() => { if (stoppedRef.current) run("window.__sp&&window.__sp.pause(true)"); }}
          onContentProcessDidTerminate={() => setCrashed((n) => (n < 3 ? n + 1 : n))}
          onRenderProcessGone={() => setCrashed((n) => (n < 3 ? n + 1 : n))}
          javaScriptEnabled
          domStorageEnabled={false}
          javaScriptCanOpenWindowsAutomatically={false}
          setSupportMultipleWindows={false}
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          allowsLinkPreview={false}
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled={false}
          cacheEnabled={false}
          geolocationEnabled={false}
          mixedContentMode="never"
          saveFormDataDisabled
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction
          allowsBackForwardNavigationGestures={false}
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          setBuiltInZoomControls={false}
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          opaque={false}
          textZoom={100}
          applicationNameForUserAgent="SophiaStudio/1.0"
          style={styles.clear}
        />
      </View>
    </View>
  </GestureDetector>;
}

/** The still version of a sketch card's model: the last snapshot of the live view, or the scene's emoji. */
export function SketchStill({ size, snapshot, emoji, onOpen, label }: { size: number; snapshot: string | null; emoji: string; onOpen: () => void; label: string }) {
  const gesture = useMemo(() => Gesture.Tap().runOnJS(true).maxDuration(350).maxDistance(12).onEnd((_event, success) => { if (success) onOpen(); }), [onOpen]);
  return <GestureDetector gesture={gesture}>
    <View collapsable={false} accessible accessibilityRole="button" accessibilityLabel={label} style={[styles.still, { width: size, height: size }]}>
      {snapshot ? <Image source={{ uri: snapshot }} resizeMode="contain" style={StyleSheet.absoluteFill} /> : <Text style={[styles.stillEmoji, { fontSize: Math.round(size * 0.4) }]}>{emoji}</Text>}
    </View>
  </GestureDetector>;
}

export function SketchHint({ color }: { color: string }) {
  return <View pointerEvents="none" style={styles.hint}>
    <Ionicons name="sync-outline" size={12} color={color} />
    <Text numberOfLines={1} style={[styles.hintText, { color }]}>{t("sketchPreview.dragToRotateTap")}</Text>
  </View>;
}

const styles = StyleSheet.create({
  clear: { flex: 1, backgroundColor: "transparent" },
  still: { alignItems: "center", justifyContent: "center", alignSelf: "center" },
  stillEmoji: { textAlign: "center" },
  hint: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingTop: 2 },
  hintText: { fontSize: 11, fontWeight: "600", flexShrink: 1 },
});
