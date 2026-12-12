import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { WebView } from "react-native-webview";
import { buildHtmlDocPage, buildPdfPage } from "../../frontend/lib/docs/doc-pages";
import { bytesToBase64 } from "../../frontend/lib/docs/base64";
import { safeLinkUrl } from "../../frontend/lib/docs/sanitize-html";
import { docText, type DocStringKey } from "../../frontend/lib/docs/strings";
import type { SheetData, Slide } from "../../frontend/lib/docs/types";
import { withExternalActivity } from "./app-lock";
import { appLocale } from "./i18n";
import { useColors, type Palette } from "./theme";

// react-native-webview's class typings do not match this React version (studio-webview does the same).
const NativeWebView: any = WebView;

export function useDocText() {
  const locale = appLocale();
  return (key: DocStringKey, vars?: Record<string, string | number>) => docText(locale, key, vars);
}

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

/** Settings shared by both viewer WebViews: no files, no cookies, no storage, no windows, no zoom UI. */
const LOCKED_WEBVIEW = {
  allowFileAccess: false,
  allowFileAccessFromFileURLs: false,
  allowUniversalAccessFromFileURLs: false,
  allowsLinkPreview: false,
  sharedCookiesEnabled: false,
  thirdPartyCookiesEnabled: false,
  domStorageEnabled: false,
  cacheEnabled: false,
  incognito: true,
  geolocationEnabled: false,
  mixedContentMode: "never",
  saveFormDataDisabled: true,
  javaScriptCanOpenWindowsAutomatically: false,
  setSupportMultipleWindows: false,
  allowsInlineMediaPlayback: false,
  allowsFullscreenVideo: false,
  allowsBackForwardNavigationGestures: false,
  setBuiltInZoomControls: false,
  textZoom: 100,
  overScrollMode: "never",
  originWhitelist: ["about:*"],
} as const;

function isInitialDocumentUrl(url: string) {
  return url === "about:blank" || url === "about:srcdoc";
}

/* ------------------------------------------------------------------ text */

type Row = string;

function toRows(text: string): Row[] {
  const rows: Row[] = [];
  for (const line of text.split("\n")) {
    if (line.length <= 1200) rows.push(line);
    else for (let i = 0; i < line.length; i += 1200) rows.push(line.slice(i, i + 1200));
  }
  return rows;
}

export function TextPreview({ text, finding, onCloseFind }: { text: string; finding: boolean; onCloseFind: () => void }) {
  const colors = useColors();
  const L = useDocText();
  const rows = useMemo(() => toRows(text), [text]);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(0);
  const listRef = useRef<FlatList<Row> | null>(null);

  const found = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const byRow = new Map<number, { start: number; g: number }[]>();
    const order: number[] = [];
    if (!finding || needle.length === 0) return { byRow, order };
    for (let i = 0; i < rows.length && order.length < 3000; i++) {
      const hay = rows[i]!.toLowerCase();
      let at = hay.indexOf(needle);
      while (at !== -1 && order.length < 3000) {
        const list = byRow.get(i) ?? [];
        list.push({ start: at, g: order.length });
        byRow.set(i, list);
        order.push(i);
        at = hay.indexOf(needle, at + needle.length);
      }
    }
    return { byRow, order };
  }, [finding, query, rows]);

  useEffect(() => { setCurrent(0); }, [query]);
  useEffect(() => {
    const row = found.order[current];
    if (row === undefined) return;
    listRef.current?.scrollToIndex({ index: row, viewPosition: 0.3, animated: false });
  }, [current, found]);

  const needleLength = query.trim().length;
  function renderItem({ item, index }: { item: Row; index: number }) {
    const hits = found.byRow.get(index);
    if (!hits) return <Text selectable style={[styles.mono, { color: colors.ink }]}>{item || " "}</Text>;
    const parts: React.ReactNode[] = [];
    let last = 0;
    for (const hit of hits) {
      if (hit.start > last) parts.push(item.slice(last, hit.start));
      parts.push(<Text key={hit.g} style={{ backgroundColor: hit.g === current ? colors.amber : colors.amberWash, color: hit.g === current ? "#000000" : colors.ink }}>{item.slice(hit.start, hit.start + needleLength)}</Text>);
      last = hit.start + needleLength;
    }
    if (last < item.length) parts.push(item.slice(last));
    return <Text selectable style={[styles.mono, { color: colors.ink }]}>{parts}</Text>;
  }

  return (
    <View style={styles.fill}>
      {finding ? (
        <View style={[styles.findBar, { backgroundColor: colors.lilac, borderColor: colors.line }]}>
          <TextInput
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder={L("searchPlaceholder")}
            placeholderTextColor={colors.faint}
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
            style={[styles.findInput, { color: colors.ink }]}
            accessibilityLabel={L("search")}
          />
          <Text style={[styles.findCount, { color: colors.muted }]}>
            {query.trim() ? (found.order.length ? L("matchOf", { n: current + 1, total: found.order.length }) : L("noMatches")) : ""}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel={L("previous")} disabled={!found.order.length} onPress={() => setCurrent((c) => (c - 1 + found.order.length) % found.order.length)} style={styles.smallBtn}>
            <Ionicons name="chevron-up" size={20} color={colors.purple} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={L("next")} disabled={!found.order.length} onPress={() => setCurrent((c) => (c + 1) % found.order.length)} style={styles.smallBtn}>
            <Ionicons name="chevron-down" size={20} color={colors.purple} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={L("close")} onPress={() => { setQuery(""); onCloseFind(); }} style={styles.smallBtn}>
            <Ionicons name="close" size={20} color={colors.muted} />
          </Pressable>
        </View>
      ) : null}
      <FlatList
        ref={listRef}
        data={rows}
        keyExtractor={(_, i) => String(i)}
        renderItem={renderItem}
        initialNumToRender={40}
        windowSize={9}
        maxToRenderPerBatch={40}
        contentContainerStyle={styles.textPad}
        keyboardShouldPersistTaps="handled"
        onScrollToIndexFailed={(info) => {
          listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
          setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.3, animated: false }), 80);
        }}
      />
    </View>
  );
}

/* ---------------------------------------------------------------- slides */

export function SlidesPreview({ slides }: { slides: Slide[] }) {
  const colors = useColors();
  const L = useDocText();
  return (
    <ScrollView contentContainerStyle={styles.cardsPad}>
      {slides.map((slide) => (
        <View key={slide.index} style={[styles.slide, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Text style={[styles.slideNo, { color: colors.faint }]}>{L("slide")} {slide.index}</Text>
          <Text selectable style={[styles.slideTitle, { color: slide.title ? colors.ink : colors.faint }]}>{slide.title || L("untitledSlide")}</Text>
          {slide.blocks.map((block, i) => (
            <View key={i} style={[styles.bulletRow, { paddingStart: block.level * 16 }]}>
              {block.bullet ? <Text style={[styles.bullet, { color: colors.purple }]}>{block.level % 2 ? "–" : "•"}</Text> : null}
              <Text selectable style={[styles.slideText, { color: colors.ink }]}>{block.text}</Text>
            </View>
          ))}
          {slide.tables.map((table, ti) => (
            <ScrollView key={ti} horizontal style={styles.tableScroll}>
              <View style={[styles.slideTable, { borderColor: colors.line }]}>
                {table.map((row, ri) => (
                  <View key={ri} style={styles.tableRow}>
                    {row.map((cell, ci) => (
                      <Text key={ci} selectable style={[styles.tableCell, { borderColor: colors.line, color: colors.ink, backgroundColor: ri === 0 ? colors.lilac : "transparent" }]}>{cell}</Text>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
          ))}
          {slide.images.map((uri, i) => (
            <Image key={i} source={{ uri }} style={styles.slideImage} contentFit="contain" accessibilityIgnoresInvertColors />
          ))}
          {slide.notes ? (
            <View style={[styles.notes, { backgroundColor: colors.lilac, borderColor: colors.line }]}>
              <Text style={[styles.notesLabel, { color: colors.muted }]}>{L("notes")}</Text>
              <Text selectable style={[styles.slideText, { color: colors.ink }]}>{slide.notes}</Text>
            </View>
          ) : null}
        </View>
      ))}
    </ScrollView>
  );
}

/* ---------------------------------------------------------------- sheets */

function columnLabel(index: number): string {
  let s = "";
  let n = index;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

function SheetTable({ sheet, colors }: { sheet: SheetData; colors: Palette }) {
  const widths = useMemo(() => {
    const cols = Math.min(Math.max(sheet.totalCols, ...sheet.rows.slice(0, 200).map((r) => r.length), 1), 120);
    const out: number[] = [];
    for (let c = 0; c < cols; c++) {
      let longest = columnLabel(c).length;
      for (let r = 0; r < Math.min(sheet.rows.length, 100); r++) longest = Math.max(longest, Math.min(sheet.rows[r]?.[c]?.length ?? 0, 36));
      out.push(Math.max(56, Math.min(240, longest * 8 + 18)));
    }
    return out;
  }, [sheet]);
  const total = widths.reduce((a, b) => a + b, 0) + 44;
  return (
    <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator>
      <View style={{ width: total, flex: 1 }}>
        <View style={[styles.sheetRow, { backgroundColor: colors.lilac }]}>
          <Text style={[styles.rowNo, { color: colors.faint, borderColor: colors.line }]} />
          {widths.map((w, c) => (
            <Text key={c} style={[styles.sheetHead, { width: w, color: colors.muted, borderColor: colors.line }]}>{columnLabel(c)}</Text>
          ))}
        </View>
        <FlatList
          data={sheet.rows}
          keyExtractor={(_, i) => String(i)}
          nestedScrollEnabled
          initialNumToRender={30}
          windowSize={9}
          renderItem={({ item, index }) => (
            <View style={styles.sheetRow}>
              <Text style={[styles.rowNo, { color: colors.faint, borderColor: colors.line, backgroundColor: colors.lilac }]}>{index + 1}</Text>
              {widths.map((w, c) => (
                <Text key={c} selectable numberOfLines={3} style={[styles.sheetCell, { width: w, color: colors.ink, borderColor: colors.line }]}>{item[c] ?? ""}</Text>
              ))}
            </View>
          )}
        />
      </View>
    </ScrollView>
  );
}

export function SheetsPreview({ sheets, truncated }: { sheets: SheetData[]; truncated: boolean }) {
  const colors = useColors();
  const L = useDocText();
  const [active, setActive] = useState(0);
  const sheet = sheets[Math.min(active, sheets.length - 1)]!;
  return (
    <View style={styles.fill}>
      {sheets.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabsScroll} contentContainerStyle={styles.tabs} accessibilityLabel={L("sheet")}>
          {sheets.map((s, i) => (
            <Pressable key={i} accessibilityRole="tab" accessibilityState={{ selected: i === active }} onPress={() => setActive(i)} style={[styles.tab, { backgroundColor: i === active ? colors.purple : colors.lilac, borderColor: colors.line }]}>
              <Text style={{ color: i === active ? "#FFFFFF" : colors.ink, fontWeight: "600" }} numberOfLines={1}>{s.name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      <SheetTable key={active} sheet={sheet} colors={colors} />
      <Text style={[styles.footer, { color: colors.muted }]}>
        {L("rows", { n: sheet.totalRows.toLocaleString() })}{sheet.truncated || truncated ? " · " + L("truncatedSheet") : ""}
      </Text>
    </View>
  );
}

/* ------------------------------------------------------- DOCX/ODT (HTML) */

function confirmOpenLink(url: string, L: ReturnType<typeof useDocText>) {
  const safe = safeLinkUrl(url);
  if (!safe) return;
  Alert.alert(L("linkTitle"), L("linkBody", { url: safe.length > 200 ? safe.slice(0, 200) + "…" : safe }), [
    { text: L("cancel"), style: "cancel" },
    { text: L("linkConfirm"), onPress: () => void withExternalActivity(() => Linking.openURL(safe)).catch(() => undefined) },
  ]);
}

export function HtmlPreview({ html, onFailed }: { html: string; onFailed: () => void }) {
  const colors = useColors();
  const L = useDocText();
  const page = useMemo(() => buildHtmlDocPage(html, { dark: colors.scheme === "dark", rtl: appLocale() === "ar" }), [html, colors.scheme]);
  return (
    <NativeWebView
      {...LOCKED_WEBVIEW}
      source={{ html: page, baseUrl: "about:blank" }}
      // The page has no script and its CSP forbids it; the host switch is the second lock.
      javaScriptEnabled={false}
      onShouldStartLoadWithRequest={(request: { url: string }) => {
        if (isInitialDocumentUrl(request.url)) return true;
        confirmOpenLink(request.url, L);
        return false;
      }}
      onRenderProcessGone={onFailed}
      onContentProcessDidTerminate={onFailed}
      style={[styles.fill, { backgroundColor: colors.bg }]}
    />
  );
}

/* ------------------------------------------------------------------- PDF */

type PdfMessage = { t: "ready" } | { t: "ready-doc"; pages: number } | { t: "page"; page: number; pages: number } | { t: "error"; code: string } | { t: "info"; code: string };

function parsePdfMessage(raw: unknown): PdfMessage | null {
  if (typeof raw !== "string" || raw.length > 500) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    switch (value.t) {
      case "ready": return { t: "ready" };
      case "ready-doc": return typeof value.pages === "number" ? { t: "ready-doc", pages: value.pages } : null;
      case "page": return typeof value.page === "number" && typeof value.pages === "number" ? { t: "page", page: value.page, pages: value.pages } : null;
      case "error": return typeof value.code === "string" ? { t: "error", code: value.code.slice(0, 40) } : null;
      case "info": return typeof value.code === "string" ? { t: "info", code: value.code.slice(0, 40) } : null;
      default: return null;
    }
  } catch {
    return null;
  }
}

const RAW_CHUNK = 3 * 128 * 1024;

export function PdfPreview({ bytes, onError, onInfo }: { bytes: Uint8Array; onError: (code: string) => void; onInfo: (code: string) => void }) {
  const colors = useColors();
  const L = useDocText();
  const ref = useRef<{ injectJavaScript: (script: string) => void } | null>(null);
  const sent = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const page = useMemo(() => buildPdfPage({ dark: colors.scheme === "dark", rtl: appLocale() === "ar" }, {
    page: L("page"), of: L("of"), prev: L("previous"), next: L("next"), zoomIn: L("zoomIn"), zoomOut: L("zoomOut"), loading: L("loading"), tooManyPages: L("tooManyPages"),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [colors.scheme]);

  async function sendBytes() {
    if (sent.current) return;
    sent.current = true;
    for (let at = 0; at < bytes.length && alive.current; at += RAW_CHUNK) {
      const end = Math.min(bytes.length, at + RAW_CHUNK);
      const piece = bytesToBase64(bytes.subarray(at, end));
      ref.current?.injectJavaScript("window.__sophiaChunk(" + JSON.stringify(piece) + "," + (end >= bytes.length ? "true" : "false") + ");true;");
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  return (
    <NativeWebView
      {...LOCKED_WEBVIEW}
      ref={ref}
      source={{ html: page, baseUrl: "about:blank" }}
      javaScriptEnabled
      onMessage={(event: { nativeEvent: { data: unknown } }) => {
        const message = parsePdfMessage(event.nativeEvent.data);
        if (!message) return;
        if (message.t === "ready") void sendBytes();
        else if (message.t === "error") onError(message.code);
        else if (message.t === "info") onInfo(message.code);
      }}
      // The pdf.js page has no links and may not navigate anywhere.
      onShouldStartLoadWithRequest={(request: { url: string }) => isInitialDocumentUrl(request.url)}
      onRenderProcessGone={() => onError("corrupt")}
      onContentProcessDidTerminate={() => onError("corrupt")}
      style={[styles.fill, { backgroundColor: colors.bg }]}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  mono: { fontFamily: MONO, fontSize: 13, lineHeight: 19 },
  textPad: { padding: 14, paddingBottom: 40 },
  findBar: { flexDirection: "row", alignItems: "center", marginHorizontal: 10, marginTop: 8, paddingStart: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  findInput: { flex: 1, minHeight: 42, fontSize: 15 },
  findCount: { fontSize: 12, marginHorizontal: 4 },
  smallBtn: { width: 38, height: 42, alignItems: "center", justifyContent: "center" },
  cardsPad: { padding: 12, gap: 12, paddingBottom: 40 },
  slide: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 8 },
  slideNo: { fontSize: 11, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase" },
  slideTitle: { fontSize: 20, fontWeight: "800", lineHeight: 26 },
  bulletRow: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  bullet: { fontSize: 16, lineHeight: 22, width: 12, textAlign: "center" },
  slideText: { flex: 1, fontSize: 15, lineHeight: 22 },
  tableScroll: { marginTop: 4 },
  slideTable: { borderWidth: StyleSheet.hairlineWidth },
  tableRow: { flexDirection: "row" },
  tableCell: { minWidth: 90, maxWidth: 200, padding: 7, fontSize: 13, borderWidth: StyleSheet.hairlineWidth },
  slideImage: { width: "100%", height: 190, borderRadius: 10 },
  notes: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, padding: 10, gap: 4, marginTop: 4 },
  notesLabel: { fontSize: 11, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 },
  tabsScroll: { flexGrow: 0 },
  tabs: { padding: 8, gap: 8 },
  tab: { maxWidth: 180, paddingHorizontal: 14, minHeight: 36, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  sheetRow: { flexDirection: "row" },
  rowNo: { width: 44, fontSize: 11, textAlign: "center", paddingVertical: 8, borderWidth: StyleSheet.hairlineWidth },
  sheetHead: { fontSize: 12, fontWeight: "700", textAlign: "center", paddingVertical: 8, borderWidth: StyleSheet.hairlineWidth },
  sheetCell: { fontSize: 13, paddingHorizontal: 8, paddingVertical: 7, borderWidth: StyleSheet.hairlineWidth },
  footer: { fontSize: 12, textAlign: "center", paddingVertical: 8 },
});
