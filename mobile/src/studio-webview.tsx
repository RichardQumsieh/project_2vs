import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { WebView } from "react-native-webview";
import type { StudioCapability, StudioFiles } from "../../frontend/lib/studio/spec";
import { createStudioBridge, studioReplyScript, type StudioLog } from "./studio-bridge";
import { askStudioPermission, nativeStudioCapabilities } from "./studio-bridge-native";
import { buildStudioHtml, isStudioNavigationAllowed, studioOrigin } from "./studio-html";
import type { StudioFs, StudioPermissions } from "./studio-store";

// react-native-webview's class typings do not match this React version (App.tsx does the same).
const NativeWebView: any = WebView;
type WebViewHandle = { injectJavaScript: (script: string) => void };
type WebViewMessageEvent = { nativeEvent: { data: unknown } };

export type StudioRunnerData = {
  fs: StudioFs;
  kvRead: () => Promise<Record<string, unknown>>;
  kvWrite: (data: Record<string, unknown>) => Promise<void>;
  permissions: StudioPermissions;
  grant: (capability: StudioCapability) => Promise<void>;
};

/**
 * Runs one Studio app in a locked-down WebView: its own throwaway origin, no file access, no
 * cookies, no popups, no navigation, a strict CSP with no network, and the camera/microphone only
 * after this app's own permission prompt.
 */
export function StudioRunner({ appId, name, version, files, data, reloadKey, onLog, style, transparent }: {
  appId: string;
  name: string;
  version: number;
  files: StudioFiles;
  data: StudioRunnerData;
  reloadKey?: number;
  onLog?: (log: StudioLog) => void;
  style?: StyleProp<ViewStyle>;
  /** Sketch → 3D scenes: no background of their own, so the screen behind shows through. */
  transparent?: boolean;
}) {
  const ref = useRef<WebViewHandle | null>(null);
  const [crashed, setCrashed] = useState(0);
  const [loading, setLoading] = useState(true);
  const origin = studioOrigin(appId);
  const html = useMemo(() => buildStudioHtml(files, { appId, name, version }, transparent ? { transparent: "full" } : undefined), [files, appId, name, version, transparent]);
  const granted = useRef<StudioPermissions>(data.permissions);
  granted.current = data.permissions;
  const logRef = useRef(onLog);
  logRef.current = onLog;

  const bridge = useMemo(() => createStudioBridge({
    appId,
    appName: name,
    isGranted: (capability) => granted.current[capability] === "granted",
    grant: async (capability) => { granted.current = { ...granted.current, [capability]: "granted" }; await data.grant(capability); },
    ask: (capability) => askStudioPermission(name, capability),
    fs: data.fs,
    kvRead: data.kvRead,
    kvWrite: data.kvWrite,
    onLog: (log) => logRef.current?.(log),
    ...nativeStudioCapabilities,
  }), [appId, name, data]);

  useEffect(() => { setLoading(true); }, [html, reloadKey]);

  function onMessage(event: WebViewMessageEvent) {
    const raw = event.nativeEvent.data;
    if (typeof raw !== "string" || raw.length > 80_000_000) return;
    void bridge.handle(raw).then((reply) => {
      if (reply) ref.current?.injectJavaScript(studioReplyScript(reply));
    });
  }

  return <View style={[styles.wrap, transparent && styles.clear, style]}>
    <NativeWebView
      key={String(reloadKey ?? 0) + ":" + crashed}
      ref={ref}
      source={{ html, baseUrl: origin + "/" }}
      originWhitelist={[origin + "/*", origin, "about:*"]}
      onShouldStartLoadWithRequest={(request: { url: string }) => isStudioNavigationAllowed(request.url, origin)}
      onMessage={onMessage}
      onLoadEnd={() => setLoading(false)}
      onContentProcessDidTerminate={() => setCrashed((n) => n + 1)}
      onRenderProcessGone={() => setCrashed((n) => n + 1)}
      javaScriptEnabled
      domStorageEnabled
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
      mediaPlaybackRequiresUserAction={false}
      mediaCapturePermissionGrantType="prompt"
      allowsBackForwardNavigationGestures={false}
      bounces={false}
      overScrollMode="never"
      setBuiltInZoomControls={false}
      textZoom={100}
      webviewDebuggingEnabled={__DEV__}
      applicationNameForUserAgent="SophiaStudio/1.0"
      opaque={!transparent}
      style={[styles.web, transparent && styles.clear]}
    />
    {loading ? <View pointerEvents="none" style={styles.loading}><ActivityIndicator color="#67E8F9" /></View> : null}
    {crashed > 3 ? <View style={styles.loading}><Text style={styles.crash}>This app keeps crashing. Ask Sophia to fix it or restore an older version.</Text></View> : null}
  </View>;
}

const styles = StyleSheet.create({
  wrap: { flex: 1, overflow: "hidden", backgroundColor: "#05060F" },
  web: { flex: 1, backgroundColor: "#05060F" },
  clear: { backgroundColor: "transparent" },
  loading: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", padding: 24 },
  crash: { color: "#FB7185", textAlign: "center", fontWeight: "700" },
});
