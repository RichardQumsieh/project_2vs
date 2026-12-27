import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useMemo, useState } from "react";
import { I18nManager, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { WebView } from "react-native-webview";
import { CollapsibleText } from "./collapsible-text";
import { appLocale } from "./i18n";
import { buildMathHtml } from "./math-render";
import { hasMath, mathPlainText } from "./math-text";
import { useColors } from "./theme";

// react-native-webview's class typings do not match this React version (see studio-webview.tsx).
const NativeWebView: any = WebView;

/** Last measured height per rendered document, so a remounted bubble starts at its real height. */
const heightCache = new Map<string, number>();
const HEIGHT_LIMIT = 300;

type Props = {
  text: string;
  style?: StyleProp<TextStyle>;
  toggleColor: string;
  selectable?: boolean;
  /** Shown instead of plain text when the message has no math (for example Sophia's word-by-word reveal). */
  children?: React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  onCopied?: (tex: string) => void;
};

/**
 * Chat text that renders LaTeX ($...$ inline, $$...$$ display) with KaTeX in one auto-height,
 * transparent WebView per message. Messages without math render exactly as before.
 */
export const MathText = memo(function MathText(props: Props) {
  const math = useMemo(() => hasMath(props.text), [props.text]);
  if (!math) {
    if (props.children) return <>{props.children}</>;
    return <CollapsibleText text={props.text} style={props.style} toggleColor={props.toggleColor} selectable={props.selectable} />;
  }
  return <MathWebView {...props} />;
});

function MathWebView({ text, style, containerStyle, onCopied }: Props) {
  const colors = useColors();
  const flat = StyleSheet.flatten(style) ?? {};
  const ink = typeof flat.color === "string" ? flat.color : colors.ink;
  const fontSize = typeof flat.fontSize === "number" ? flat.fontSize : 15;
  const lineHeight = typeof flat.lineHeight === "number" ? flat.lineHeight : Math.round(fontSize * 1.34);
  const html = useMemo(
    () => buildMathHtml(text, { ink, muted: colors.muted, accent: colors.purple, errorInk: colors.red, fontSize, lineHeight }, I18nManager.isRTL),
    [text, ink, colors.muted, colors.purple, colors.red, fontSize, lineHeight],
  );
  const cacheKey = html.length + ":" + text + ":" + ink;
  const [height, setHeight] = useState(() => heightCache.get(cacheKey) ?? Math.max(lineHeight, estimateHeight(text, lineHeight)));
  const [copied, setCopied] = useState(false);

  const onMessage = useCallback((event: { nativeEvent: { data: unknown } }) => {
    let data: { type?: string; height?: number; tex?: string } | null = null;
    try { data = JSON.parse(String(event.nativeEvent.data)); } catch { return; }
    if (!data) return;
    if (data.type === "height" && typeof data.height === "number" && data.height > 0) {
      const next = Math.ceil(data.height);
      heightCache.set(cacheKey, next);
      if (heightCache.size > HEIGHT_LIMIT) heightCache.delete(heightCache.keys().next().value as string);
      setHeight((current) => (Math.abs(current - next) > 1 ? next : current));
    } else if (data.type === "copy" && typeof data.tex === "string") {
      const tex = data.tex;
      void Clipboard.setStringAsync(tex).then(() => {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
        onCopied?.(tex);
      }).catch(() => undefined);
    }
  }, [cacheKey, onCopied]);

  const label = useMemo(() => mathPlainText(text), [text]);
  return <View style={[styles.wrap, containerStyle]} accessible accessibilityLabel={label}>
    <NativeWebView
      originWhitelist={["*"]}
      source={{ html, baseUrl: "about:blank" }}
      onMessage={onMessage}
      style={[styles.web, { height }]}
      containerStyle={styles.webContainer}
      scrollEnabled={false}
      nestedScrollEnabled
      showsVerticalScrollIndicator={false}
      showsHorizontalScrollIndicator={false}
      overScrollMode="never"
      bounces={false}
      androidLayerType="hardware"
      setSupportMultipleWindows={false}
      javaScriptEnabled
      domStorageEnabled={false}
      allowFileAccess={false}
      textZoom={100}
      onShouldStartLoadWithRequest={(request: { url: string }) => request.url === "about:blank" || request.url.startsWith("about:blank")}
    />
    {copied ? <View pointerEvents="none" style={[styles.copied, { backgroundColor: colors.scheme === "dark" ? "rgba(16,22,42,0.92)" : "rgba(39,36,51,0.88)" }]}>
      <CopiedLabel />
    </View> : null}
  </View>;
}

function CopiedLabel() {
  return <Text style={styles.copiedText}>{appLocale() === "ar" ? "تم نسخ الصيغة" : "LaTeX copied"}</Text>;
}

/** Rough first height before the WebView reports its own, to avoid a visible jump. */
export function estimateHeight(text: string, lineHeight: number): number {
  const lines = text.split("\n").length;
  const display = (text.match(/\$\$|\\\[/g) ?? []).length / 2;
  return Math.ceil(lines * lineHeight + display * lineHeight * 1.6);
}

const styles = StyleSheet.create({
  wrap: { alignSelf: "stretch", minWidth: 120 },
  web: { backgroundColor: "transparent", width: "100%" },
  webContainer: { backgroundColor: "transparent" },
  copied: { position: "absolute", top: -6, alignSelf: "center", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  copiedText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
});
