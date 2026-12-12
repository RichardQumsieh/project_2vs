import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { buildDocPreview, DOC_LIMITS, DocError, previewPlainText, type DocPreview } from "../../frontend/lib/docs/preview";
import { docErrorKey, formatBytes, type DocStringKey } from "../../frontend/lib/docs/strings";
import { createTempFileTracker } from "./doc-source";
import { HtmlPreview, PdfPreview, SheetsPreview, SlidesPreview, TextPreview, useDocText } from "./doc-views";
import { useColors } from "./theme";
import { useViewerChrome } from "./viewer-chrome";

type Props = {
  visible: boolean;
  name: string;
  mime: string;
  /** Plaintext size in bytes, known before anything is downloaded. */
  size: number;
  /** Fetches and decrypts the file in memory. Called at most once per open. */
  load: () => Promise<Uint8Array>;
  onClose: () => void;
};

type Phase = { kind: "loading"; step: "decrypting" | "rendering" } | { kind: "ready"; preview: DocPreview } | { kind: "error"; key: DocStringKey };

const COPY_LIMIT = 400_000;

/**
 * Full-screen secure document viewer. The file is decrypted into memory, parsed on this device,
 * and drawn natively or in a locked-down WebView. A decrypted copy only touches disk if the user
 * confirms "Open in another app", and it is deleted when this closes.
 */
export function DocViewerModal({ visible, name, mime, size, load, onClose }: Props) {
  const colors = useColors();
  const chrome = useViewerChrome();
  const L = useDocText();
  const [phase, setPhase] = useState<Phase>({ kind: "loading", step: "decrypting" });
  const [attempt, setAttempt] = useState(0);
  const [finding, setFinding] = useState(false);
  const [notice, setNotice] = useState("");
  const bytesRef = useRef<Uint8Array | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const temp = useRef(createTempFileTracker());

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    setPhase({ kind: "loading", step: "decrypting" });
    setFinding(false);
    setNotice("");
    bytesRef.current = null;
    void (async () => {
      try {
        if (size > DOC_LIMITS.maxFileBytes) throw new DocError("too_large");
        const bytes = await loadRef.current();
        if (!alive) return;
        bytesRef.current = bytes;
        setPhase({ kind: "loading", step: "rendering" });
        await new Promise((resolve) => setTimeout(resolve, 30));
        const preview = await buildDocPreview(bytes, { name, mime });
        if (alive) setPhase({ kind: "ready", preview });
      } catch (error) {
        if (!alive) return;
        // Log the kind of failure only, never file content.
        console.warn("[sophia-mobile] document preview failed", error instanceof DocError ? error.code : "error");
        setPhase({ kind: "error", key: error instanceof DocError ? docErrorKey(error.code) : "failed" });
      }
    })();
    return () => {
      alive = false;
    };
  }, [visible, attempt, name, mime, size]);

  const close = useCallback(() => {
    bytesRef.current = null;
    void temp.current.cleanup();
    onClose();
  }, [onClose]);

  useEffect(() => {
    const tracker = temp.current;
    return () => { void tracker.cleanup(); };
  }, []);

  function confirmShare() {
    Alert.alert(L("shareTitle"), L("shareBody", { name }), [
      { text: L("cancel"), style: "cancel" },
      { text: L("shareConfirm"), onPress: () => void share() },
    ]);
  }

  async function share() {
    setNotice("");
    try {
      const bytes = bytesRef.current ?? (await loadRef.current());
      await temp.current.shareDecrypted(bytes, name, mime || "application/octet-stream");
    } catch {
      setNotice(L("failed"));
    }
  }

  async function copy() {
    if (phase.kind !== "ready") return;
    const text = previewPlainText(phase.preview, COPY_LIMIT);
    if (!text) return;
    await Clipboard.setStringAsync(text);
    setNotice(L("copied"));
    setTimeout(() => setNotice(""), 1800);
  }

  const preview = phase.kind === "ready" ? phase.preview : null;
  const canCopy = preview !== null && preview.kind !== "pdf" && preview.kind !== "unsupported";
  const canFind = preview?.kind === "text";

  function body() {
    if (phase.kind === "loading") {
      return (
        <View style={styles.center}>
          <ActivityIndicator color={colors.purple} />
          <Text style={[styles.centerText, { color: colors.muted }]}>{phase.step === "decrypting" ? L("decrypting") : L("loading")}</Text>
        </View>
      );
    }
    if (phase.kind === "error") {
      return <Problem title={L("cantPreview")} message={L(phase.key)} onRetry={phase.key === "failed" ? () => setAttempt((v) => v + 1) : undefined} onShare={confirmShare} />;
    }
    const p = phase.preview;
    switch (p.kind) {
      case "pdf":
        return (
          <>
            <PdfPreview bytes={p.bytes} onError={(code) => setPhase({ kind: "error", key: docErrorKey(code) })} onInfo={() => setNotice(L("tooManyPages"))} />
          </>
        );
      case "text":
        return (
          <>
            {p.truncated ? <Banner text={L("truncatedText")} /> : null}
            <TextPreview text={p.text} finding={finding} onCloseFind={() => setFinding(false)} />
          </>
        );
      case "html":
        return (
          <>
            {p.truncated ? <Banner text={L("truncatedText")} /> : null}
            <HtmlPreview html={p.html} onFailed={() => setPhase({ kind: "error", key: "failed" })} />
          </>
        );
      case "slides":
        return (
          <>
            {p.truncated ? <Banner text={L("truncatedSlides")} /> : null}
            <SlidesPreview slides={p.slides} />
          </>
        );
      case "sheets":
        return <SheetsPreview sheets={p.sheets} truncated={p.truncated} />;
      case "unsupported":
        return (
          <Problem
            title={L("cantPreview")}
            message={p.reason === "legacy_office" ? L("legacyOffice") : L("unsupported")}
            details={[[L("name"), name], [L("type"), p.typeLabel], [L("size"), formatBytes(size)]]}
            onShare={confirmShare}
          />
        );
    }
  }

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <View style={[styles.root, { backgroundColor: colors.bg }]}>
        <View style={[styles.header, { paddingTop: chrome.paddingTop, paddingLeft: chrome.paddingLeft, paddingRight: chrome.paddingRight, backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={L("close")} onPress={close} style={styles.iconBtn}>
            <Ionicons name="close" size={24} color={colors.ink} />
          </Pressable>
          <View style={styles.titleWrap}>
            <Text style={[styles.title, { color: colors.ink }]} numberOfLines={1}>{name}</Text>
            <Text style={[styles.sub, { color: colors.muted }]} numberOfLines={1}>{formatBytes(size)} · {L("secureBadge")}</Text>
          </View>
          {canFind ? (
            <Pressable accessibilityRole="button" accessibilityLabel={L("search")} onPress={() => setFinding((v) => !v)} style={styles.iconBtn}>
              <Ionicons name="search" size={21} color={colors.purple} />
            </Pressable>
          ) : null}
          {canCopy ? (
            <Pressable accessibilityRole="button" accessibilityLabel={L("copy")} onPress={() => void copy()} style={styles.iconBtn}>
              <Ionicons name="copy-outline" size={21} color={colors.purple} />
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel={L("share")} onPress={confirmShare} style={styles.iconBtn}>
            <Ionicons name="share-outline" size={22} color={colors.purple} />
          </Pressable>
        </View>
        <View style={styles.body}>{body()}</View>
        {notice ? <Text style={[styles.notice, { backgroundColor: colors.paper, color: colors.muted, borderColor: colors.line, marginBottom: chrome.paddingBottom }]}>{notice}</Text> : null}
        <View style={{ height: phase.kind === "ready" && phase.preview.kind === "pdf" ? 0 : chrome.paddingBottom - 6 }} />
      </View>
    </Modal>
  );
}

function Banner({ text }: { text: string }) {
  const colors = useColors();
  return <Text style={[styles.banner, { backgroundColor: colors.amberWash, color: colors.ink }]}>{text}</Text>;
}

function Problem({ title, message, details, onRetry, onShare }: { title: string; message: string; details?: string[][]; onRetry?: () => void; onShare: () => void }) {
  const colors = useColors();
  const L = useDocText();
  return (
    <View style={styles.center}>
      <View style={[styles.problemIcon, { backgroundColor: colors.lilac }]}>
        <Ionicons name="document-outline" size={30} color={colors.purple} />
      </View>
      <Text style={[styles.problemTitle, { color: colors.ink }]}>{title}</Text>
      <Text style={[styles.centerText, { color: colors.muted }]}>{message}</Text>
      {details ? (
        <View style={[styles.details, { borderColor: colors.line, backgroundColor: colors.paper }]}>
          {details.map(([k, v]) => (
            <View key={k} style={styles.detailRow}>
              <Text style={[styles.detailKey, { color: colors.faint }]}>{k}</Text>
              <Text style={[styles.detailVal, { color: colors.ink }]} numberOfLines={2}>{v}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.actions}>
        {onRetry ? (
          <Pressable accessibilityRole="button" onPress={onRetry} style={[styles.primary, { backgroundColor: colors.purple }]}>
            <Text style={styles.primaryText}>{L("retry")}</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" onPress={onShare} style={[styles.secondary, { borderColor: colors.purple }]}>
          <Text style={[styles.secondaryText, { color: colors.purple }]}>{L("share")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", paddingBottom: 8, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  titleWrap: { flex: 1, paddingHorizontal: 4 },
  title: { fontSize: 16, fontWeight: "700" },
  sub: { fontSize: 11, marginTop: 1 },
  body: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 10 },
  centerText: { fontSize: 14, lineHeight: 20, textAlign: "center" },
  banner: { fontSize: 12, textAlign: "center", paddingVertical: 6, paddingHorizontal: 12 },
  notice: { alignSelf: "center", fontSize: 12, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 14, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, position: "absolute", bottom: 24 },
  problemIcon: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", marginBottom: 4 },
  problemTitle: { fontSize: 18, fontWeight: "800" },
  details: { alignSelf: "stretch", borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 12, gap: 6, marginTop: 6 },
  detailRow: { flexDirection: "row", gap: 10 },
  detailKey: { width: 56, fontSize: 12 },
  detailVal: { flex: 1, fontSize: 13, fontWeight: "600" },
  actions: { flexDirection: "row", gap: 10, marginTop: 10 },
  primary: { minHeight: 44, paddingHorizontal: 20, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  primaryText: { color: "#FFFFFF", fontWeight: "700" },
  secondary: { minHeight: 44, paddingHorizontal: 18, borderRadius: 22, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  secondaryText: { fontWeight: "700" },
});
