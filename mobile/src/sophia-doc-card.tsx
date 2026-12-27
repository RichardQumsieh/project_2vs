/**
 * Calm, premium glassmorphic result card rendered in the Avatar Studio chat
 * when Sophia or Oscar creates a presentation (.pptx) or living document (.docx/.pdf).
 */

import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { GlassOrbs } from "./chat-glass";
import { isRTL, t } from "./i18n";
import { bidiDocText, getDocPalette, sophiaDocsApi, type DocFileFormat, type SophiaDocSummary } from "./sophia-docs-api";
import { requestOpenMyFiles } from "./sophia-library-nav";
import { useColors } from "./theme";

type Props = {
  doc: SophiaDocSummary;
  cookie: string;
  onOpen: (doc: SophiaDocSummary, presentMode?: boolean) => void;
  onDismiss?: () => void;
};

export function DocResultCard({ doc, cookie, onOpen, onDismiss }: Props) {
  const [minimized, setMinimized] = useState(false);
  const colors = useColors();
  const rtl = isRTL();
  const [busyFmt, setBusyFmt] = useState<DocFileFormat | null>(null);
  const [error, setError] = useState("");
  const palette = getDocPalette(doc.theme);
  const docRtl = doc.language === "ar" || rtl;
  const primaryFmt: DocFileFormat = doc.kind === "presentation" ? "pptx" : "docx";

  async function handleShare(fmt: DocFileFormat) {
    if (busyFmt) return;
    setError("");
    setBusyFmt(fmt);
    try {
      await sophiaDocsApi.downloadAndShare(cookie, doc, fmt);
    } catch {
      setError(t("sophiaDocs.shareError"));
    } finally {
      setBusyFmt(null);
    }
  }

  if (minimized) {
    return (
      <View
        style={[
          styles.minBar,
          { backgroundColor: colors.paper, borderColor: colors.line },
          rtl && styles.rowReverse,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={doc.kind === "presentation" ? t("sophiaDocs.present") : t("sophiaDocs.openDoc")}
          onPress={() => onOpen(doc, false)}
          style={[styles.minTitleBtn, rtl && styles.rowReverse]}
        >
          <Ionicons
            name={doc.kind === "presentation" ? "easel-outline" : "document-text-outline"}
            size={15}
            color={palette.accent}
          />
          <Text numberOfLines={1} style={[styles.minTitle, { color: colors.ink }]}>
            {bidiDocText(doc.title, doc.language === "ar")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sophiaDocs.openDoc")}
          onPress={() => setMinimized(false)}
          style={styles.ctrlIconBtn}
        >
          <Ionicons name="chevron-up-outline" size={18} color={colors.muted} />
        </Pressable>
        {onDismiss ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("app.close")}
            onPress={onDismiss}
            style={styles.ctrlIconBtn}
          >
            <Ionicons name="close" size={18} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.paper,
          borderColor: colors.line,
        },
      ]}
    >
      <GlassOrbs variant={0} />

      {/* Miniature themed cover preview strip */}
      <Pressable
        onPress={() => onOpen(doc, false)}
        style={[
          styles.previewBanner,
          { backgroundColor: palette.bg, borderColor: palette.border },
        ]}
      >
        <View style={[styles.accentRail, { backgroundColor: palette.accent }]} />
        <View style={styles.previewBody}>
          <View style={[styles.badgeRow, docRtl && styles.rowReverse]}>
            <View style={[styles.kindPill, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
              <Ionicons
                name={doc.kind === "presentation" ? "easel-outline" : "document-text-outline"}
                size={13}
                color={palette.accent}
              />
              <Text style={[styles.kindText, { color: palette.accent }]}>
                {doc.kind === "presentation" ? t("sophiaDocs.presentation") : t("sophiaDocs.document")}
              </Text>
            </View>
            <Text style={[styles.countText, { color: palette.muted }]}>
              {doc.kind === "presentation"
                ? t("sophiaDocs.slidesCount", { count: doc.itemCount })
                : t("sophiaDocs.sectionsCount", { count: doc.itemCount })}
            </Text>
            <View style={[styles.cardControls, docRtl && styles.rowReverse]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Minimize"
                onPress={() => setMinimized(true)}
                hitSlop={8}
                style={styles.ctrlIconBtn}
              >
                <Ionicons name="chevron-down-outline" size={17} color={palette.muted} />
              </Pressable>
              {onDismiss ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("app.close")}
                  onPress={onDismiss}
                  hitSlop={8}
                  style={styles.ctrlIconBtn}
                >
                  <Ionicons name="close" size={17} color={palette.muted} />
                </Pressable>
              ) : null}
            </View>
          </View>

          <Text
            numberOfLines={2}
            style={[
              styles.title,
              { color: palette.text, textAlign: docRtl ? "right" : "left" },
            ]}
          >
            {bidiDocText(doc.title, doc.language === "ar")}
          </Text>

          {doc.subtitle ? (
            <Text
              numberOfLines={2}
              style={[
                styles.subtitle,
                { color: palette.muted, textAlign: docRtl ? "right" : "left" },
              ]}
            >
              {bidiDocText(doc.subtitle, doc.language === "ar")}
            </Text>
          ) : null}

          {doc.previewSlides && doc.previewSlides.length > 1 ? (
            <View style={[styles.miniStrip, docRtl && styles.rowReverse]}>
              {doc.previewSlides.slice(0, 4).map((s, idx) => (
                <View
                  key={idx}
                  style={[styles.miniThumb, { backgroundColor: palette.surface, borderColor: palette.border }]}
                >
                  <View style={[styles.miniBar, { backgroundColor: palette.accent }]} />
                  <Text numberOfLines={1} style={[styles.miniLabel, { color: palette.muted }]}>
                    {bidiDocText(s.title, doc.language === "ar")}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </Pressable>

      {/* Action Row */}
      <View style={[styles.actions, rtl && styles.rowReverse]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={doc.kind === "presentation" ? t("sophiaDocs.present") : t("sophiaDocs.openDoc")}
          onPress={() => onOpen(doc, doc.kind === "presentation")}
          style={[styles.primaryBtn, { backgroundColor: colors.purple }]}
        >
          <Ionicons
            name={doc.kind === "presentation" ? "play-outline" : "book-outline"}
            size={15}
            color="#FFFFFF"
          />
          <Text style={styles.primaryBtnText}>
            {doc.kind === "presentation" ? t("sophiaDocs.present") : t("sophiaDocs.openDoc")}
          </Text>
        </Pressable>

        {doc.formats.map((fmt) => (
          <Pressable
            key={fmt}
            accessibilityRole="button"
            accessibilityLabel={`${t("share")} ${fmt.toUpperCase()}`}
            onPress={() => void handleShare(fmt)}
            disabled={busyFmt !== null}
            style={[
              styles.formatBtn,
              {
                borderColor: fmt === primaryFmt ? colors.purple : colors.line,
                backgroundColor: colors.paper,
              },
            ]}
          >
            {busyFmt === fmt ? (
              <ActivityIndicator size="small" color={colors.purple} />
            ) : (
              <>
                <Ionicons name="share-outline" size={14} color={colors.ink} />
                <Text style={[styles.formatBtnText, { color: colors.ink }]}>{fmt.toUpperCase()}</Text>
              </>
            )}
          </Pressable>
        ))}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("myFiles.openInMyFiles")}
        onPress={() => requestOpenMyFiles(doc.id)}
        hitSlop={6}
        style={[styles.myFilesBtn, rtl && styles.rowReverse]}
      >
        <Ionicons name="folder-open-outline" size={14} color={colors.purple} />
        <Text style={[styles.myFilesText, { color: colors.purple }]}>{t("myFiles.openInMyFiles")}</Text>
      </Pressable>

      {error ? <Text style={[styles.errorText, { color: colors.red }]}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  myFilesBtn: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, paddingHorizontal: 4, paddingVertical: 4 },
  myFilesText: { fontSize: 12, fontWeight: "700" },
  minBar: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginVertical: 4,
    gap: 6,
  },
  minTitleBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  minTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  cardControls: {
    marginLeft: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  ctrlIconBtn: {
    padding: 4,
    borderRadius: 10,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 12,
    marginVertical: 6,
    overflow: "hidden",
  },
  previewBanner: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
    flexDirection: "row",
  },
  accentRail: {
    width: 5,
  },
  previewBody: {
    flex: 1,
    padding: 12,
    gap: 6,
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowReverse: {
    flexDirection: "row-reverse",
  },
  kindPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  kindText: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  countText: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    lineHeight: 22,
  },
  subtitle: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  miniStrip: {
    flexDirection: "row",
    gap: 6,
    marginTop: 4,
  },
  miniThumb: {
    flex: 1,
    borderRadius: 8,
    borderWidth: 1,
    padding: 6,
    gap: 4,
  },
  miniBar: {
    height: 2.5,
    width: "55%",
    borderRadius: 2,
  },
  miniLabel: {
    fontSize: 9.5,
    fontWeight: "600",
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 10,
    flexWrap: "wrap",
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  formatBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  formatBtnText: {
    fontSize: 12,
    fontWeight: "700",
  },
  errorText: {
    fontSize: 12,
    marginTop: 6,
  },
});
