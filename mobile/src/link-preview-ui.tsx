/**
 * Link previews in chat: the card under a message, and the compact preview above the composer
 * while you type a link. Only the sender fetches (through the server's SSRF-safe proxy); the
 * preview, with a small thumbnail, then travels inside the encrypted message.
 */
import { Ionicons } from "@expo/vector-icons";
import { cacheDirectory, deleteAsync, downloadAsync } from "expo-file-system/legacy";
import { Image } from "expo-image";
import * as ImageManipulator from "expo-image-manipulator";
import React from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn, FadeOut } from "react-native-reanimated";
import { MAX_PREVIEW_IMAGE_CHARS, cleanLinkPreview, safeHttpUrl, type LinkPreview } from "../../frontend/lib/link-preview";
import { API_URL, request } from "./api";
import { t } from "./i18n";
import { useColors } from "./theme";

type ServerPreview = { url: string; title?: string; description?: string; siteName?: string; youtubeId?: string; imagePath?: string };

/** A small JPEG thumbnail (data: URI) of the preview image, made on this phone. */
async function thumbnail(imagePath: string): Promise<string | undefined> {
  if (!imagePath.startsWith("/link-preview/image?") || !cacheDirectory) return undefined;
  const target = cacheDirectory + "lp-" + Date.now() + "-" + Math.random().toString(36).slice(2) + ".img";
  try {
    const download = await downloadAsync(API_URL + imagePath, target);
    if (download.status !== 200) return undefined;
    for (const [width, compress] of [[360, 0.6], [240, 0.5], [160, 0.45]] as const) {
      const out = await ImageManipulator.manipulateAsync(download.uri, [{ resize: { width } }], { compress, format: ImageManipulator.SaveFormat.JPEG, base64: true });
      const uri = out.base64 ? "data:image/jpeg;base64," + out.base64 : "";
      if (uri && uri.length <= MAX_PREVIEW_IMAGE_CHARS) return uri;
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    void deleteAsync(target, { idempotent: true }).catch(() => undefined);
  }
}

/** Fetches a preview for a link you are about to send. Null when there is nothing to show. */
export async function loadLinkPreview(url: string): Promise<LinkPreview | null> {
  const reply = await request<{ preview: ServerPreview | null }>("/link-preview?url=" + encodeURIComponent(url));
  if (!reply.preview) return null;
  const image = reply.preview.imagePath ? await thumbnail(reply.preview.imagePath) : undefined;
  return cleanLinkPreview({ ...reply.preview, url, image });
}

function open(url: string) {
  const safe = safeHttpUrl(url);
  if (safe) void Linking.openURL(safe).catch(() => undefined);
}

function hostOf(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

/** The card under a message. Tapping opens the link. */
export function LinkPreviewCard({ preview, fromMe, maxWidth }: { preview: LinkPreview; fromMe: boolean; maxWidth?: number }) {
  const colors = useColors();
  const video = Boolean(preview.youtubeId);
  const ink = fromMe ? "#FFFFFF" : colors.ink;
  const soft = fromMe ? "rgba(255,255,255,0.78)" : colors.muted;
  return <Animated.View entering={FadeIn.duration(220).easing(Easing.out(Easing.cubic))}>
    <Pressable accessibilityRole="link" accessibilityLabel={(preview.title ?? hostOf(preview.url)) + ". " + t("link.open")} onPress={() => open(preview.url)}
      style={({ pressed }) => [styles.card, { maxWidth, borderColor: fromMe ? "rgba(255,255,255,0.22)" : colors.line, backgroundColor: fromMe ? "rgba(0,0,0,0.16)" : colors.paper }, pressed && { opacity: 0.85 }]}>
      {preview.image ? <View style={[styles.media, { aspectRatio: video ? 16 / 9 : 1.91 }]}>
        <Image source={{ uri: preview.image }} style={StyleSheet.absoluteFill} contentFit="cover" transition={160} accessibilityIgnoresInvertColors />
        {video ? <View style={styles.playWrap} pointerEvents="none">
          <View style={styles.play}><Ionicons name="play" size={24} color="#FFFFFF" style={{ marginStart: 3 }} /></View>
        </View> : null}
      </View> : null}
      <View style={styles.copy}>
        <View style={styles.siteRow}>
          {video ? <Ionicons name="logo-youtube" size={13} color={fromMe ? "#FFFFFF" : "#FF0033"} /> : <Ionicons name="globe-outline" size={12} color={soft} />}
          <Text numberOfLines={1} style={[styles.site, { color: soft }]}>{preview.siteName ?? hostOf(preview.url)}</Text>
        </View>
        {preview.title ? <Text numberOfLines={2} style={[styles.title, { color: ink }]}>{preview.title}</Text> : null}
        {preview.description ? <Text numberOfLines={2} style={[styles.description, { color: soft }]}>{preview.description}</Text> : null}
        {video ? <Text style={[styles.hint, { color: fromMe ? "#FFFFFF" : colors.purple }]}>{t("link.play")}</Text> : null}
      </View>
    </Pressable>
  </Animated.View>;
}

export type ComposerPreviewState = { url: string; status: "loading" | "ready"; preview: LinkPreview | null };

/** The preview above the composer while a link is in the message; × sends it without one. */
export function ComposerLinkPreview({ state, onRemove }: { state: ComposerPreviewState | null; onRemove: () => void }) {
  const colors = useColors();
  if (!state || (state.status === "ready" && !state.preview)) return null;
  const preview = state.preview;
  return <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(160)} style={[styles.composerRow, { borderColor: colors.line, backgroundColor: colors.paper }]}>
    <View style={[styles.composerAccent, { backgroundColor: colors.purple }]} />
    {preview?.image ? <Image source={{ uri: preview.image }} style={styles.composerThumb} contentFit="cover" /> : <View style={[styles.composerThumb, styles.composerIcon, { backgroundColor: colors.lilac }]}>
      {state.status === "loading" ? <ActivityIndicator size="small" color={colors.purple} /> : <Ionicons name={preview?.youtubeId ? "logo-youtube" : "link"} size={18} color={colors.purple} />}
    </View>}
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={[styles.composerTitle, { color: colors.ink }]}>{state.status === "loading" ? t("link.loading") : preview?.title ?? hostOf(state.url)}</Text>
      <Text numberOfLines={1} style={[styles.composerSite, { color: colors.muted }]}>{preview?.siteName ?? hostOf(state.url)}</Text>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel={t("link.remove")} hitSlop={10} onPress={onRemove} style={styles.composerClose}>
      <Ionicons name="close" size={16} color={colors.muted} />
    </Pressable>
  </Animated.View>;
}

const styles = StyleSheet.create({
  card: { marginTop: 8, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden", minWidth: 220 },
  media: { width: "100%", backgroundColor: "rgba(0,0,0,0.25)" },
  playWrap: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  play: { width: 54, height: 54, borderRadius: 27, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: "rgba(255,255,255,0.85)" },
  copy: { paddingHorizontal: 12, paddingVertical: 10, gap: 3 },
  siteRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  site: { fontSize: 11.5, fontWeight: "700", letterSpacing: 0.3, textTransform: "uppercase", flexShrink: 1 },
  title: { fontSize: 14.5, fontWeight: "800", lineHeight: 19, textAlign: "left" },
  description: { fontSize: 12.5, lineHeight: 17, textAlign: "left" },
  hint: { fontSize: 12, fontWeight: "700", marginTop: 2 },
  composerRow: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 10, marginBottom: 6, padding: 8, paddingStart: 0, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  composerAccent: { width: 3, alignSelf: "stretch", borderRadius: 2 },
  composerThumb: { width: 44, height: 44, borderRadius: 10 },
  composerIcon: { alignItems: "center", justifyContent: "center" },
  composerTitle: { fontSize: 13, fontWeight: "700", textAlign: "left" },
  composerSite: { fontSize: 11.5, marginTop: 1, textAlign: "left" },
  composerClose: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
});
