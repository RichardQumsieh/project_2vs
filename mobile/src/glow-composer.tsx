import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { Easing, FadeIn, FadeInDown, FadeOut, LinearTransition } from "react-native-reanimated";
import { withExternalActivity } from "./app-lock";
import { TemplateSwatch } from "./glow-backdrops";
import { GlowCanvas } from "./glow-canvas";
import { EmojiPickerSheet } from "./emoji-picker";
import { paletteFromImage, paletteFromVideo, preparePhoto } from "./glow-palette";
import { GlowSketchPad } from "./glow-sketch";
import { fontStyle } from "./glow-text";
import { glowsApi } from "./glows-api";
import {
  DEFAULT_GLOW_DESIGN,
  GLOW_BACKGROUND_IDS,
  GLOW_CAPTION_ANIMATIONS,
  GLOW_FONTS,
  GLOW_STICKERS,
  GLOW_TEXT_COLORS,
  MAX_GLOW_PHOTO_BYTES,
  MAX_GLOW_VIDEO_SECONDS,
  normalizeLink,
  pickerSeconds,
  videoProblem,
  type GlowAudience,
  type GlowDesign,
  type GlowKind,
  type GlowPerson,
  type GlowSticker,
} from "./glows-model";
import { notifyGlowsChanged, startGlowUpload, startGlowVideoShare } from "./glows-store";
import { localFileSize } from "./glows-upload";
import { NativePhotoEditor } from "./photo-editor";
import { readUriBytes } from "./media-io";
import type { NativeMediaAsset } from "./prepare-chat-media";
import { useReduceMotion } from "./motion";
import { useViewerChrome } from "./viewer-chrome";
import { t, type CopyKey } from "./i18n";

type Media = { uri: string; width: number; height: number; mime: string; durationSec?: number; size: number };
type Tab = "style" | "motion" | "background" | "stickers" | "more";
type Sheet = null | "audience" | "close" | "custom" | "mention";

const MODES: { id: GlowKind; icon: keyof typeof Ionicons.glyphMap; label: CopyKey }[] = [
  { id: "text", icon: "text", label: "glows.modeText" },
  { id: "photo", icon: "image", label: "glows.modePhoto" },
  { id: "video", icon: "videocam", label: "glows.modeVideo" },
  { id: "sketch", icon: "brush", label: "glows.modeSketch" },
];
const TABS: { id: Tab; icon: keyof typeof Ionicons.glyphMap; label: CopyKey }[] = [
  { id: "style", icon: "text-outline", label: "glows.style" },
  { id: "motion", icon: "pulse-outline", label: "glows.animation" },
  { id: "background", icon: "color-palette-outline", label: "glows.background" },
  { id: "stickers", icon: "happy-outline", label: "glows.stickers" },
  { id: "more", icon: "ellipsis-horizontal", label: "glows.link" },
];
const AUDIENCES: { id: GlowAudience; icon: keyof typeof Ionicons.glyphMap; label: CopyKey }[] = [
  { id: "contacts", icon: "people", label: "glows.audContacts" },
  { id: "close", icon: "star", label: "glows.audClose" },
  { id: "custom", icon: "list", label: "glows.audCustom" },
];
const SMOOTH = LinearTransition.duration(260).easing(Easing.out(Easing.cubic));

function DraggableSticker({ sticker, index, size, onMove, onRemove }: { sticker: GlowSticker; index: number; size: { width: number; height: number }; onMove: (index: number, x: number, y: number) => void; onRemove: (index: number) => void }) {
  const start = useRef({ x: sticker.x, y: sticker.y });
  const pan = Gesture.Pan().runOnJS(true)
    .onBegin(() => { start.current = { x: sticker.x, y: sticker.y }; })
    .onUpdate((event) => onMove(index, Math.min(0.97, Math.max(0.03, start.current.x + event.translationX / size.width)), Math.min(0.95, Math.max(0.05, start.current.y + event.translationY / size.height))));
  const hold = Gesture.LongPress().runOnJS(true).minDuration(450).onStart(() => onRemove(index));
  return <GestureDetector gesture={Gesture.Exclusive(hold, pan)}>
    <Animated.Text entering={FadeIn.duration(220)} style={[styles.sticker, { left: sticker.x * size.width - 26, top: sticker.y * size.height - 28, transform: [{ scale: sticker.scale }, { rotate: sticker.rotate + "deg" }] }]}>{sticker.emoji}</Animated.Text>
  </GestureDetector>;
}

function Chip({ label, active, onPress, children }: { label: string; active?: boolean; onPress: () => void; children?: React.ReactNode }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: !!active }} accessibilityLabel={label} onPress={onPress} style={[styles.chip, active && styles.chipOn]}>
    {children}
    <Text style={[styles.chipText, active && styles.chipTextOn]}>{label}</Text>
  </Pressable>;
}

/** Full-screen composer for a Glow: text, photo, video (up to 60 seconds) or sketch, with styles and motion. */
export function GlowComposer({ visible, cookie, onClose }: { visible: boolean; cookie: string; onClose: () => void }) {
  const chrome = useViewerChrome();
  const { width, height } = useWindowDimensions();
  const size = useMemo(() => ({ width, height }), [height, width]);
  const reduceMotion = useReduceMotion();
  const [kind, setKind] = useState<GlowKind>("text");
  const [design, setDesign] = useState<GlowDesign>(DEFAULT_GLOW_DESIGN);
  const [media, setMedia] = useState<Media | null>(null);
  const [tab, setTab] = useState<Tab | null>("style");
  const [emojiSheetOpen, setEmojiSheetOpen] = useState(false);
  const [audience, setAudience] = useState<GlowAudience>("contacts");
  const [customIds, setCustomIds] = useState<string[]>([]);
  const [closeIds, setCloseIds] = useState<string[]>([]);
  const [contacts, setContacts] = useState<GlowPerson[] | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [sketching, setSketching] = useState(false);
  const [editing, setEditing] = useState<NativeMediaAsset | null>(null);
  const [linkDraft, setLinkDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    void glowsApi.audience().then((result) => {
      if (!alive) return;
      setContacts(result.contacts);
      setCloseIds(result.closeFriendIds);
    }).catch(() => { if (alive) setContacts([]); });
    return () => { alive = false; };
  }, [visible]);

  function reset() {
    setKind("text"); setDesign(DEFAULT_GLOW_DESIGN); setMedia(null); setTab("style"); setAudience("contacts");
    setCustomIds([]); setLinkDraft(""); setError(""); setBusy(false); setSheet(null);
  }

  const patch = (next: Partial<GlowDesign>) => setDesign((current) => ({ ...current, ...next }));
  const dirty = !!(media || design.text.trim() || design.caption.trim() || design.stickers.length);

  function close() {
    if (busy) return;
    if (!dirty) { reset(); onClose(); return; }
    Alert.alert(t("glows.discard"), undefined, [
      { text: t("glows.keepEditing"), style: "cancel" },
      { text: t("glows.discardYes"), style: "destructive", onPress: () => { reset(); onClose(); } },
    ]);
  }

  function switchKind(next: GlowKind) {
    if (next === kind) return;
    setKind(next);
    setMedia(null);
    setError("");
    patch({ palette: [] });
    if (next === "sketch") setSketching(true);
    if (next !== "text" && tab === "background") setTab("style");
  }

  async function pickPhoto(source: "camera" | "library") {
    setError("");
    const result = await withExternalActivity(async () => {
      const permission = source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) return null;
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.9, exif: false };
      return source === "camera" ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options);
    });
    if (!result) { setError(t(source === "camera" ? "glows.cameraPermission" : "glows.photoPermission")); return; }
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    setBusy(true);
    try {
      const photo = await preparePhoto(asset.uri, asset.width, asset.height);
      const bytes = localFileSize(photo.uri);
      if (bytes > MAX_GLOW_PHOTO_BYTES) throw new Error(t("glows.failed"));
      setMedia({ ...photo, size: bytes });
      patch({ palette: await paletteFromImage(photo.uri) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("glows.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function pickVideo(source: "camera" | "library") {
    setError("");
    const result = await withExternalActivity(async () => {
      const permission = source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) return null;
      // Picked as-is (no picker transcode); the share step compresses to 720p H.264 on both
      // platforms with react-native-compressor, then checks the size limit.
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["videos"],
        // The camera stops recording at 60 s. On iOS, allowsEditing opens the system trimmer for
        // library clips, capped at the same length; Android has no trimmer, so longer clips get a message.
        videoMaxDuration: MAX_GLOW_VIDEO_SECONDS,
        allowsEditing: Platform.OS === "ios",
        videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
        quality: 1,
      };
      return source === "camera" ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options);
    });
    if (!result) { setError(t(source === "camera" ? "glows.cameraPermission" : "glows.photoPermission")); return; }
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    const durationSec = pickerSeconds(asset.duration);
    const bytes = asset.fileSize || localFileSize(asset.uri);
    const problem = videoProblem(durationSec, 1);
    if (problem) { setError(t(("glows." + problem) as CopyKey)); return; }
    setBusy(true);
    try {
      const { palette } = await paletteFromVideo(asset.uri, durationSec);
      const mime = asset.mimeType && asset.mimeType.startsWith("video/") ? asset.mimeType : "video/mp4";
      setMedia({ uri: asset.uri, width: asset.width, height: asset.height, mime, durationSec, size: bytes });
      patch({ palette });
    } finally {
      setBusy(false);
    }
  }

  async function openPhotoEditor() {
    if (!media || kind !== "photo") return;
    const bytes = await readUriBytes(media.uri);
    setEditing({ uri: media.uri, bytes, mime: "image/jpeg", width: media.width, height: media.height, fileName: "glow.jpg" });
  }

  async function useSketch(uri: string, w: number, h: number) {
    setSketching(false);
    setMedia({ uri, width: w, height: h, mime: "image/png", size: localFileSize(uri) });
    patch({ palette: await paletteFromImage(uri) });
  }

  function addSticker(emoji: string) {
    const n = design.stickers.length;
    patch({ stickers: [...design.stickers, { emoji, x: 0.3 + ((n * 0.17) % 0.4), y: 0.3 + ((n * 0.11) % 0.3), scale: 1, rotate: ((n % 3) - 1) * 8 }].slice(0, 12) });
  }

  async function share() {
    setError("");
    const link = linkDraft.trim() ? normalizeLink(linkDraft) : null;
    if (linkDraft.trim() && !link) { setError(t("glows.linkInvalid")); return; }
    if (kind === "text" && !design.text.trim() && !design.caption.trim()) return;
    if (kind !== "text" && !media) return;
    setBusy(true);
    try {
      if (kind === "video" && media) {
        // Compress (with progress in the Glows row), then create and upload, all after the composer closes.
        void startGlowVideoShare({
          sourceUri: media.uri,
          previewColor: design.palette[0] ?? "#A855F7",
          create: { kind, audience, customUserIds: audience === "custom" ? customIds : [], design: { ...design, link }, media: { mime: "video/mp4", byteSize: media.size, durationSec: media.durationSec, width: media.width || undefined, height: media.height || undefined } },
        });
        reset();
        onClose();
        return;
      }
      const created = await glowsApi.create({
        kind,
        audience,
        customUserIds: audience === "custom" ? customIds : [],
        design: { ...design, link },
        media: media ? { mime: media.mime, byteSize: media.size, durationSec: media.durationSec, width: media.width || undefined, height: media.height || undefined } : undefined,
      });
      if (media && created.upload) {
        // Keeps uploading in the background; the Glows row shows progress and can retry.
        void startGlowUpload({ glowId: created.glow.id, uri: media.uri, plan: created.upload, previewColor: design.palette[0] ?? "#A855F7" });
      } else {
        notifyGlowsChanged();
      }
      reset();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("glows.failed"));
      setBusy(false);
    }
  }

  const mentionName = design.mentionUserId ? contacts?.find((person) => person.id === design.mentionUserId) : null;
  const canShare = !busy && (kind === "text" ? !!(design.text.trim() || design.caption.trim()) : !!media) && (audience !== "custom" || customIds.length > 0);
  const textSize = design.text.length > 140 ? 24 : design.text.length > 60 ? 30 : 38;

  return <Modal visible={visible} animationType="fade" presentationStyle="overFullScreen" transparent statusBarTranslucent onRequestClose={close}>
    <GestureHandlerRootView style={styles.root}>
      <GlowCanvas design={{ ...design, stickers: [] }} kind={kind} mediaUri={media?.uri ?? null} size={size} calm={reduceMotion} hideText mentionName={mentionName ? "@" + (mentionName.displayName || mentionName.username) : null} />
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { direction: "ltr" }]}>
      {design.stickers.map((sticker, index) => <DraggableSticker key={index} sticker={sticker} index={index} size={size}
        onMove={(i, x, y) => patch({ stickers: design.stickers.map((s, j) => (j === i ? { ...s, x, y } : s)) })}
        onRemove={(i) => patch({ stickers: design.stickers.filter((_, j) => j !== i) })} />)}
      </View>

      {kind === "text" ? <View pointerEvents="box-none" style={styles.textEditor}>
        <TextInput
          value={design.text}
          onChangeText={(text) => patch({ text: text.slice(0, 700) })}
          placeholder={t("glows.writeSomething")}
          placeholderTextColor="rgba(255,255,255,0.55)"
          multiline
          maxLength={700}
          style={[fontStyle(design.font, design.textColor, textSize), styles.textInput, { textAlign: design.align === "center" ? "center" : design.align === "start" ? "left" : "right" }]}
        />
      </View> : null}

      {kind !== "text" && !media && !busy ? <Animated.View entering={FadeInDown.duration(320)} style={styles.pickers}>
        {kind === "photo" ? <>
          <BigButton icon="camera" label={t("glows.camera")} onPress={() => void pickPhoto("camera")} />
          <BigButton icon="images" label={t("glows.gallery")} onPress={() => void pickPhoto("library")} />
        </> : kind === "video" ? <>
          <BigButton icon="radio-button-on" label={t("glows.recordVideo")} onPress={() => void pickVideo("camera")} />
          <BigButton icon="film" label={t("glows.chooseVideo")} onPress={() => void pickVideo("library")} />
          <Text style={styles.videoHint} maxFontSizeMultiplier={1.4}>{t("glows.videoHint")}</Text>
        </> : <BigButton icon="brush" label={t("glows.sketchTitle")} onPress={() => setSketching(true)} />}
      </Animated.View> : null}
      {busy && !media ? <View style={styles.pickers}><ActivityIndicator color="#FFFFFF" size="large" /></View> : null}

      <View style={[styles.top, { paddingTop: chrome.paddingTop + 8 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("glows.close")} onPress={close} style={styles.round}><Ionicons name="close" size={22} color="#FFFFFF" /></Pressable>
        <View style={styles.modes}>
          {MODES.map((mode) => <Pressable key={mode.id} accessibilityRole="tab" accessibilityState={{ selected: kind === mode.id }} accessibilityLabel={t(mode.label)} onPress={() => switchKind(mode.id)} style={[styles.mode, kind === mode.id && styles.modeOn]}>
            <Ionicons name={mode.icon} size={16} color={kind === mode.id ? "#0B0820" : "#FFFFFF"} />
          </Pressable>)}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t("glows.audience")} onPress={() => setSheet("audience")} style={styles.audienceChip}>
          <Ionicons name={AUDIENCES.find((a) => a.id === audience)!.icon} size={14} color="#FFFFFF" />
          <Text style={styles.audienceText} numberOfLines={1}>{audience === "custom" ? t("glows.audCustomCount", { count: customIds.length }) : t(AUDIENCES.find((a) => a.id === audience)!.label)}</Text>
        </Pressable>
      </View>
      {media && (kind === "photo" || kind === "sketch" || kind === "video") ? <View style={[styles.mediaActions, { top: chrome.paddingTop + 62 }]}>
        {kind === "photo" ? <Pressable accessibilityRole="button" accessibilityLabel={t("glows.drawOnPhoto")} onPress={() => void openPhotoEditor()} style={styles.round}><Ionicons name="brush" size={18} color="#FFFFFF" /></Pressable> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={t("glows.sketchClear")} onPress={() => { setMedia(null); patch({ palette: [] }); if (kind === "sketch") setSketching(true); }} style={styles.round}><Ionicons name="refresh" size={18} color="#FFFFFF" /></Pressable>
      </View> : null}

      <KeyboardAvoidingView behavior="padding" style={styles.bottomWrap} pointerEvents="box-none">
        {error ? <Animated.Text entering={FadeIn.duration(200)} exiting={FadeOut.duration(160)} style={styles.error}>{error}</Animated.Text> : null}
        <Animated.View layout={SMOOTH} style={[styles.panel, { paddingBottom: chrome.paddingBottom + 10 }]}>
          {tab ? <Animated.View key={tab} entering={FadeIn.duration(220)} style={styles.panelBody}>
            {tab === "style" ? <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollRow}>
                {GLOW_FONTS.map((font) => <Pressable key={font} accessibilityRole="button" accessibilityLabel={t(("glows.font." + font) as CopyKey)} onPress={() => patch({ font })} style={[styles.fontTile, design.font === font && styles.tileOn]}>
                  <Text style={[fontStyle(font, "#FFFFFF", 22), { lineHeight: 28 }]}>Aa</Text>
                  <Text style={styles.tileLabel}>{t(("glows.font." + font) as CopyKey)}</Text>
                </Pressable>)}
              </ScrollView>
              <ColorRow value={kind === "text" ? design.textColor : design.captionColor} onChange={(color) => patch(kind === "text" ? { textColor: color } : { captionColor: color })} />
              {kind === "text" ? <View style={styles.inlineRow}>
                {(["start", "center", "end"] as const).map((align) => <Pressable key={align} accessibilityRole="button" onPress={() => patch({ align })} style={[styles.alignButton, design.align === align && styles.chipOn]}>
                  <Ionicons name={align === "start" ? "reorder-two" : align === "center" ? "menu" : "reorder-three"} size={16} color={design.align === align ? "#0B0820" : "#FFFFFF"} />
                </Pressable>)}
              </View> : null}
            </> : null}
            {tab === "motion" ? <>
              <TextInput value={design.caption} onChangeText={(caption) => patch({ caption: caption.slice(0, 280) })} placeholder={t("glows.captionPlaceholder")} placeholderTextColor="rgba(255,255,255,0.5)" style={styles.input} maxLength={280} />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollRow}>
                {GLOW_CAPTION_ANIMATIONS.map((animation) => <Chip key={animation} label={t(("glows.anim." + animation) as CopyKey)} active={design.captionAnimation === animation} onPress={() => patch({ captionAnimation: animation })} />)}
              </ScrollView>
              <View style={styles.inlineRow}>
                {(["top", "center", "bottom"] as const).map((position) => <Chip key={position} label={t(position === "top" ? "glows.posTop" : position === "center" ? "glows.posCenter" : "glows.posBottom")} active={design.captionPosition === position} onPress={() => patch({ captionPosition: position })} />)}
              </View>
              <ColorRow value={design.captionColor} onChange={(captionColor) => patch({ captionColor })} />
            </> : null}
            {tab === "background" ? (kind === "text"
              ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollRow}>
                {GLOW_BACKGROUND_IDS.map((id) => <Pressable key={id} accessibilityRole="button" accessibilityLabel={t(("glows.bg." + id) as CopyKey)} onPress={() => patch({ background: id })} style={[styles.swatch, design.background === id && styles.tileOn]}>
                  <TemplateSwatch id={id} size={52} />
                  <Text style={styles.tileLabel} numberOfLines={1}>{t(("glows.bg." + id) as CopyKey)}</Text>
                </Pressable>)}
              </ScrollView>
              : <View style={styles.inlineRow}>{(design.palette.length ? design.palette : ["#A855F7", "#22D3EE"]).map((color, index) => <View key={index} style={[styles.paletteDot, { backgroundColor: color, shadowColor: color }]} />)}</View>) : null}
            {tab === "stickers" ? <View style={styles.stickerGrid}>
              {GLOW_STICKERS.map((emoji) => <Pressable key={emoji} accessibilityRole="button" accessibilityLabel={emoji} onPress={() => addSticker(emoji)} style={styles.stickerCell}><Text style={styles.stickerEmoji}>{emoji}</Text></Pressable>)}
              <Pressable accessibilityRole="button" accessibilityLabel={t("emoji.moreEmoji")} onPress={() => setEmojiSheetOpen(true)} style={styles.stickerCell}><Ionicons name="add-circle-outline" size={30} color="#FFFFFF" /></Pressable>
            </View> : null}
            <EmojiPickerSheet open={emojiSheetOpen} onClose={() => setEmojiSheetOpen(false)} onPick={addSticker} />
            {tab === "more" ? <>
              <Pressable accessibilityRole="button" onPress={() => setSheet("mention")} style={styles.moreRow}>
                <Ionicons name="at" size={18} color="#FFFFFF" />
                <Text style={styles.moreText}>{mentionName ? "@" + (mentionName.displayName || mentionName.username) : t("glows.mentionPick")}</Text>
                {design.mentionUserId ? <Pressable accessibilityRole="button" accessibilityLabel={t("glows.sketchClear")} onPress={() => patch({ mentionUserId: null })}><Ionicons name="close-circle" size={18} color="rgba(255,255,255,0.7)" /></Pressable> : null}
              </Pressable>
              <View style={styles.moreRow}>
                <Ionicons name="link" size={18} color="#FFFFFF" />
                <TextInput value={linkDraft} onChangeText={setLinkDraft} placeholder={t("glows.linkPlaceholder")} placeholderTextColor="rgba(255,255,255,0.5)" autoCapitalize="none" autoCorrect={false} keyboardType="url" style={styles.linkInput} />
              </View>
              <Text style={styles.note}>{t("glows.privacyNote")}</Text>
            </> : null}
          </Animated.View> : null}
          <View style={styles.tabRow}>
            {TABS.filter((item) => item.id !== "background" || kind === "text" || media).map((item) => <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: tab === item.id }} accessibilityLabel={t(item.label)} onPress={() => setTab(tab === item.id ? null : item.id)} style={[styles.tab, tab === item.id && styles.tabOn]}>
              <Ionicons name={item.icon} size={20} color={tab === item.id ? "#0B0820" : "#FFFFFF"} />
            </Pressable>)}
            <Pressable accessibilityRole="button" accessibilityLabel={t("glows.share")} disabled={!canShare} onPress={() => void share()} style={[styles.shareButton, !canShare && { opacity: 0.45 }]}>
              {busy && media ? <ActivityIndicator color="#0B0820" /> : <><Text style={styles.shareText}>{t("glows.share")}</Text><Ionicons name="sparkles" size={16} color="#0B0820" /></>}
            </Pressable>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>

      <PeopleSheet
        sheet={sheet}
        contacts={contacts}
        audience={audience}
        selected={sheet === "close" ? closeIds : sheet === "custom" ? customIds : design.mentionUserId ? [design.mentionUserId] : []}
        onAudience={(next) => { setAudience(next); setSheet(next === "custom" ? "custom" : null); }}
        onEditClose={() => setSheet("close")}
        onDone={(ids) => {
          if (sheet === "close") { setCloseIds(ids); void glowsApi.setCloseFriends(ids).then((r) => setCloseIds(r.closeFriendIds)).catch(() => undefined); setAudience("close"); }
          if (sheet === "custom") setCustomIds(ids);
          if (sheet === "mention") patch({ mentionUserId: ids[0] ?? null });
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <GlowSketchPad visible={sketching} onCancel={() => { setSketching(false); if (!media) setKind("text"); }} onUse={(uri, w, h) => void useSketch(uri, w, h)} />
      {editing ? <NativePhotoEditor asset={editing} onCancel={() => setEditing(null)} onSave={(asset) => {
        setEditing(null);
        setMedia((current) => current ? { ...current, uri: asset.uri, size: asset.bytes.byteLength || localFileSize(asset.uri) } : current);
      }} /> : null}
    </GestureHandlerRootView>
  </Modal>;
}

function BigButton({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.big, pressed && { opacity: 0.8, transform: [{ scale: 0.97 }] }]}>
    <Ionicons name={icon} size={30} color="#FFFFFF" />
    <Text style={styles.bigText}>{label}</Text>
  </Pressable>;
}

function ColorRow({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return <View style={styles.inlineRow}>
    {GLOW_TEXT_COLORS.map((color) => <Pressable key={color} accessibilityRole="button" accessibilityLabel={color} onPress={() => onChange(color)} style={[styles.colorDot, { backgroundColor: color }, value === color && styles.colorDotOn]} />)}
  </View>;
}

function PeopleSheet({ sheet, contacts, audience, selected, onAudience, onEditClose, onDone, onClose }: {
  sheet: Sheet; contacts: GlowPerson[] | null; audience: GlowAudience; selected: string[];
  onAudience: (audience: GlowAudience) => void; onEditClose: () => void; onDone: (ids: string[]) => void; onClose: () => void;
}) {
  const chrome = useViewerChrome();
  const [picked, setPicked] = useState<string[]>(selected);
  useEffect(() => { setPicked(selected); }, [sheet]); // eslint-disable-line react-hooks/exhaustive-deps
  const single = sheet === "mention";
  return <Modal visible={sheet !== null} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
    <Pressable style={styles.sheetScrim} onPress={onClose} accessibilityRole="button" accessibilityLabel={t("glows.close")} />
    <View style={[styles.sheet, { paddingBottom: chrome.paddingBottom + 16 }]}>
      <View style={styles.grabber} />
      {sheet === "audience" ? <>
        <Text style={styles.sheetTitle}>{t("glows.audience")}</Text>
        {AUDIENCES.map((item) => <Pressable key={item.id} accessibilityRole="radio" accessibilityState={{ checked: audience === item.id }} onPress={() => onAudience(item.id)} style={styles.sheetRow}>
          <View style={[styles.sheetIcon, audience === item.id && { backgroundColor: "#A855F7" }]}><Ionicons name={item.icon} size={16} color="#FFFFFF" /></View>
          <Text style={styles.sheetRowText}>{t(item.label)}</Text>
          {audience === item.id ? <Ionicons name="checkmark-circle" size={20} color="#A855F7" /> : null}
        </Pressable>)}
        <Pressable accessibilityRole="button" onPress={onEditClose} style={styles.sheetLink}><Text style={styles.sheetLinkText}>{t("glows.editClose")}</Text></Pressable>
      </> : <>
        <Text style={styles.sheetTitle}>{sheet === "close" ? t("glows.audClose") : sheet === "mention" ? t("glows.mentionPick") : t("glows.audCustom")}</Text>
        {sheet === "close" ? <Text style={styles.sheetHelp}>{t("glows.closeHelp")}</Text> : null}
        {contacts === null ? <ActivityIndicator color="#A855F7" style={{ marginVertical: 24 }} /> : contacts.length === 0 ? <Text style={styles.sheetHelp}>{t("glows.noContacts")}</Text> : <ScrollView style={{ maxHeight: 360 }}>
          {contacts.map((person) => {
            const on = picked.includes(person.id);
            return <Animated.View key={person.id} layout={SMOOTH}><Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => setPicked((current) => single ? (on ? [] : [person.id]) : on ? current.filter((id) => id !== person.id) : [...current, person.id])} style={styles.sheetRow}>
              <View style={styles.personDot}><Text style={styles.personInitial}>{(person.displayName || person.username).charAt(0).toUpperCase()}</Text></View>
              <View style={{ flex: 1 }}><Text style={styles.sheetRowText}>{person.displayName || person.username}</Text><Text style={styles.sheetSub}>@{person.username}</Text></View>
              <Ionicons name={on ? "checkmark-circle" : "ellipse-outline"} size={22} color={on ? "#A855F7" : "rgba(17,24,39,0.3)"} />
            </Pressable></Animated.View>;
          })}
        </ScrollView>}
        <Pressable accessibilityRole="button" onPress={() => onDone(picked)} style={styles.sheetDone}><Text style={styles.sheetDoneText}>{t("glows.done")}</Text></Pressable>
      </>}
    </View>
  </Modal>;
}

const glass = "rgba(12,8,30,0.55)";
const styles = StyleSheet.create({
  videoHint: { width: "100%", textAlign: "center", color: "rgba(255,255,255,0.78)", fontSize: 12, marginTop: 4 },
  root: { flex: 1, backgroundColor: "#05060F" },
  top: { position: "absolute", left: 0, right: 0, top: 0, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: glass },
  modes: { flex: 1, flexDirection: "row", justifyContent: "center", gap: 6, padding: 4, borderRadius: 999, backgroundColor: glass, alignSelf: "center" },
  mode: { width: 40, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  modeOn: { backgroundColor: "#FFFFFF" },
  audienceChip: { flexDirection: "row", alignItems: "center", gap: 5, maxWidth: 120, paddingHorizontal: 11, height: 36, borderRadius: 18, backgroundColor: glass },
  audienceText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700", flexShrink: 1 },
  mediaActions: { position: "absolute", right: 14, gap: 10 },
  textEditor: { ...StyleSheet.absoluteFill, justifyContent: "center", paddingHorizontal: 26, paddingBottom: 140 },
  textInput: { minHeight: 60, padding: 0 },
  pickers: { ...StyleSheet.absoluteFill, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 16, paddingBottom: 120 },
  big: { width: 132, height: 132, borderRadius: 34, alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: "rgba(255,255,255,0.12)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.4)" },
  bigText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14, textAlign: "center", paddingHorizontal: 8 },
  bottomWrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  error: { alignSelf: "center", marginBottom: 8, color: "#FFFFFF", backgroundColor: "rgba(220,38,38,0.85)", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14, overflow: "hidden", maxWidth: "90%" },
  panel: { marginHorizontal: 10, borderRadius: 28, backgroundColor: "rgba(10,7,26,0.72)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.18)", paddingTop: 10, overflow: "hidden" },
  panelBody: { gap: 10, paddingBottom: 8 },
  scrollRow: { gap: 8, paddingHorizontal: 12 },
  fontTile: { width: 76, height: 70, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)" },
  tileOn: { backgroundColor: "rgba(168,85,247,0.45)", borderWidth: 1, borderColor: "#E9D5FF" },
  tileLabel: { color: "rgba(255,255,255,0.8)", fontSize: 10, marginTop: 3, fontWeight: "600" },
  swatch: { alignItems: "center", padding: 4, borderRadius: 16 },
  inlineRow: { flexDirection: "row", gap: 8, paddingHorizontal: 12, flexWrap: "wrap", alignItems: "center" },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.1)" },
  chipOn: { backgroundColor: "#FFFFFF" },
  chipText: { color: "#FFFFFF", fontWeight: "600", fontSize: 13 },
  chipTextOn: { color: "#0B0820" },
  alignButton: { width: 40, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.1)" },
  colorDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: "rgba(255,255,255,0.25)" },
  colorDotOn: { borderColor: "#FFFFFF", transform: [{ scale: 1.15 }] },
  paletteDot: { width: 34, height: 34, borderRadius: 17, shadowOpacity: 0.9, shadowRadius: 10, elevation: 4 },
  input: { marginHorizontal: 12, color: "#FFFFFF", fontSize: 15, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.1)" },
  stickerGrid: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 8, justifyContent: "center" },
  stickerCell: { width: 52, height: 48, alignItems: "center", justifyContent: "center" },
  stickerEmoji: { fontSize: 30 },
  sticker: { position: "absolute", fontSize: 46, width: 52, height: 60, textAlign: "center" },
  moreRow: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 12, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.08)" },
  moreText: { flex: 1, color: "#FFFFFF", fontSize: 15 },
  linkInput: { flex: 1, color: "#FFFFFF", fontSize: 15, padding: 0 },
  note: { color: "rgba(255,255,255,0.6)", fontSize: 12, lineHeight: 17, paddingHorizontal: 16 },
  tabRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10 },
  tab: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  tabOn: { backgroundColor: "#FFFFFF" },
  shareButton: { flex: 1, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginStart: 4 },
  shareText: { color: "#0B0820", fontWeight: "800", fontSize: 15 },
  sheetScrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: { backgroundColor: "#FFFFFF", borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 18, paddingTop: 10 },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: "rgba(17,24,39,0.18)", marginBottom: 12 },
  sheetTitle: { fontSize: 19, fontWeight: "800", color: "#111827", marginBottom: 8 },
  sheetHelp: { fontSize: 13, color: "#6B7280", marginBottom: 10, lineHeight: 18 },
  sheetRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 11 },
  sheetIcon: { width: 32, height: 32, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: "#6B7280" },
  sheetRowText: { flex: 1, fontSize: 15, color: "#111827", fontWeight: "600" },
  sheetSub: { fontSize: 12, color: "#6B7280" },
  sheetLink: { paddingVertical: 12 },
  sheetLinkText: { color: "#7C3AED", fontWeight: "700" },
  personDot: { width: 36, height: 36, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "#EDE9FE" },
  personInitial: { color: "#6D28D9", fontWeight: "800" },
  sheetDone: { marginTop: 12, height: 48, borderRadius: 24, backgroundColor: "#111827", alignItems: "center", justifyContent: "center" },
  sheetDoneText: { color: "#FFFFFF", fontWeight: "800", fontSize: 15 },
});
