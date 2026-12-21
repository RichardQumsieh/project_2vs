import React, { useEffect, useRef } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { AMBIENT_ENGINE_HTML, ambientEngineCommand } from "./ambient-engine";
import { bindAmbientEngine, dispatchAmbientEngine, pauseAmbientEngine, resumeAmbientEngine } from "./ambient-audio";

const NativeWebView: any = WebView;
type WebViewHandle = { injectJavaScript: (script: string) => void };

/** Invisible Web Audio host. Mount once near the app root so Stay can keep playing. */
export function AmbientHost() {
  const ref = useRef<WebViewHandle | null>(null);
  const ready = useRef(false);
  const queue = useRef<Record<string, unknown>[]>([]);

  useEffect(() => {
    bindAmbientEngine((payload) => {
      if (!ready.current || !ref.current) {
        queue.current.push(payload);
        return;
      }
      ref.current.injectJavaScript(ambientEngineCommand(payload));
    });
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") resumeAmbientEngine();
      else pauseAmbientEngine();
    });
    return () => {
      bindAmbientEngine(null);
      sub.remove();
    };
  }, []);

  function flush() {
    ready.current = true;
    const pending = queue.current.splice(0);
    for (const payload of pending) ref.current?.injectJavaScript(ambientEngineCommand(payload));
    ref.current?.injectJavaScript(ambientEngineCommand({ type: "unlock" }));
  }

  return (
    <View pointerEvents="none" style={styles.host} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <NativeWebView
        ref={ref}
        originWhitelist={["*"]}
        source={{ html: AMBIENT_ENGINE_HTML }}
        onLoadEnd={flush}
        onError={() => { ready.current = false; }}
        onMessage={(event: { nativeEvent: { data: unknown } }) => {
          const raw = event.nativeEvent.data;
          if (typeof raw !== "string") return;
          try { dispatchAmbientEngine(JSON.parse(raw) as Record<string, unknown>); } catch { /* ignore malformed engine posts */ }
        }}
        javaScriptEnabled
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback
        mixedContentMode="always"
        setSupportMultipleWindows={false}
        androidLayerType="none"
        style={styles.web}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden" },
  web: { width: 1, height: 1, backgroundColor: "transparent" },
});
