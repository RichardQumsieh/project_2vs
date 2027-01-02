import { checkLibraryPickPermission } from "./gallery-permissions";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { Easing, FadeIn, FadeInDown, FadeOut, LinearTransition, SlideInDown, SlideOutDown, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Polyline } from "react-native-svg";
import { withExternalActivity } from "./app-lock";
import { GlowAvatar } from "./glow-avatar";
import { TemplateSwatch } from "./glow-backdrops";
import { GlowCanvas } from "./glow-canvas";
import { GlowMusicShareSheet } from "./glow-music-share-sheet";
import { GlowMusicPreview } from "./glow-music-preview";
import {
  activeMentionQuery,
  allDesignTexts,
  applyGesture,
  captionBaseSize,
  clampTransform,
  defaultCaptionTransform,
  defaultTextTransform,
  hitTestLayer,
  insertMention,
  layerBand,
  layerOffset,
  limitStrokes,
  mentionMatches,
  mentionsFromText,
  pinchLayer,
  quantizeStroke,
  snapTransform,
  textBaseSize,
  trashArmed,
  COMPOSER_KINDS,
  STROKE_GRID,
  TRASH_OFFSET,
  TRASH_RADIUS,
  type HitLayer,
} from "./glow-layout";
import { EmojiPickerSheet } from "./emoji-picker";
import { paletteFromImage, paletteFromVideo, preparePhoto } from "./glow-palette";
import { GlowAnimatedText, fontStyle } from "./glow-text";
import { glowsApi } from "./glows-api";
import {
  DEFAULT_GLOW_DESIGN,
  GLOW_BACKGROUND_IDS,
  GLOW_CAPTION_ANIMATIONS,
  GLOW_FONTS,
  GLOW_TEXT_BOX_STYLES,
  GLOW_TEXT_COLORS,
  MAX_GLOW_PHOTO_BYTES,
  MAX_GLOW_TEXT_LAYERS,
  MAX_GLOW_VIDEO_SECONDS,
  pickerSeconds,
  videoProblem,
  type GlowAudience,
  type GlowBackgroundId,
  type GlowDesign,
  type GlowKind,
  type GlowPerson,
  type GlowTextBoxStyle,
  type GlowTextItem,
  type GlowTransform,
} from "./glows-model";
import { notifyGlowsChanged, startGlowUpload, startGlowVideoShare } from "./glows-store";
import { localFileSize } from "./glows-upload";
import { useReduceMotion } from "./motion";
import { useViewerChrome } from "./viewer-chrome";
import { t, type CopyKey } from "./i18n";

type Media = { uri: string; width: number; height: number; mime: string; durationSec?: number; size: number };
type Panel = null | "background";
type Sheet = null | "audience" | "close" | "custom" | "mention";
type Size = { width: number; height: number };

export type GlowComposerPrefill = {
  kind?: GlowKind;
  photo?: { uri: string; width: number; height: number; mime: string; size: number } | null;
  background?: GlowBackgroundId;
  textLayers?: Omit<GlowTextItem, "id">[];
};

const MODES: { id: GlowKind; icon: keyof typeof Ionicons.glyphMap; label: CopyKey }[] = COMPOSER_KINDS.map((id) => ({
  id,
  icon: id === "text" ? "text" : id === "photo" ? "image" : "videocam",
  label: id === "text" ? "glows.modeText" : id === "photo" ? "glows.modePhoto" : "glows.modeVideo",
}));
const AUDIENCES: { id: GlowAudience; icon: keyof typeof Ionicons.glyphMap; label: CopyKey }[] = [
  { id: "contacts", icon: "people", label: "glows.audContacts" },
  { id: "close", icon: "star", label: "glows.audClose" },
  { id: "custom", icon: "list", label: "glows.audCustom" },
];
const INKS = ["#FFFFFF", "#FF2D95", "#22D3EE", "#A855F7", "#FDE047", "#34D399", "#FB923C", "#111827"];
/** Brush widths in thousandths of the canvas width. */
const BRUSHES = [10, 22, 44];
const SMOOTH = LinearTransition.duration(240).easing(Easing.out(Easing.cubic));
/** Built inside each worklet so no easing closure is captured from the JS thread mid-gesture. */
function ease(to: number) {
  "worklet";
  return withTiming(to, { duration: 180, easing: Easing.out(Easing.cubic) });
}

/** Layer ids for the canvas-wide gesture detector (text layers: 100..109, stickers: 200..211). */
const LAYER_TEXT_BASE = 100;
const LAYER_STICKER_BASE = 200;

let nextLayerSeq = 1;
function makeLayerId() {
  nextLayerSeq += 1;
  return "t" + Date.now().toString(36) + "_" + nextLayerSeq;
}

function tick() {
  void Haptics.selectionAsync().catch(() => undefined);
}

function freshDesign(): GlowDesign {
  return {
    ...DEFAULT_GLOW_DESIGN,
    textTransform: defaultTextTransform(DEFAULT_GLOW_DESIGN.background),
    captionTransform: defaultCaptionTransform(),
    textLayers: [],
  };
}

function newTextLayer(index: number, kind: GlowKind, background: GlowBackgroundId): GlowTextItem {
  const baseY = kind === "text" ? defaultTextTransform(background).y : 0.72;
  const offsets = [0, -0.14, 0.14, -0.24, 0.22, -0.07, 0.07, -0.19, 0.18, 0];
  const y = Math.min(0.84, Math.max(0.18, baseY + (offsets[index % offsets.length] ?? 0)));
  return {
    id: makeLayerId(),
    text: "",
    font: kind === "text" ? "neon" : "classic",
    color: "#FFFFFF",
    align: "center",
    animation: kind === "text" ? "none" : "fade",
    style: kind === "text" ? "none" : "pill",
    x: 0.5,
    y,
    scale: 1,
    rotate: 0,
  };
}

/** ErrorBoundary so a render or runtime fault inside the composer never kills the app. */
class GlowComposerErrorBoundary extends Component<
  { onClose: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch() {
    // Contained by fallback UI.
  }
  render() {
    if (this.state.hasError) {
      return <View style={styles.fallbackWrap}>
        <Ionicons name="alert-circle-outline" size={44} color="#F0ABFC" />
        <Text style={styles.fallbackTitle}>{t("glows.composerErrorTitle")}</Text>
        <Text style={styles.fallbackCopy}>{t("glows.composerErrorCopy")}</Text>
        <View style={styles.fallbackActions}>
          <Pressable accessibilityRole="button" onPress={() => this.setState({ hasError: false })} style={styles.fallbackPrimary}>
            <Text style={styles.fallbackPrimaryText}>{t("glows.retry")}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={this.props.onClose} style={styles.fallbackSecondary}>
            <Text style={styles.fallbackSecondaryText}>{t("glows.close")}</Text>
          </Pressable>
        </View>
      </View>;
    }
    return this.props.children;
  }
}

/** Shared drag feedback: centre guides and the trash target (0 hidden, 1 shown, 2 finger over it). */
type DragUi = {
  guideX: SharedValue<number>;
  guideY: SharedValue<number>;
  trash: SharedValue<number>;
};

/**
 * Pure visual layer driven by the single canvas GestureDetector. Keeping all gestures (pan, tap,
 * pinch, rotate) on the full-screen canvas view avoids nested GestureDetectors inside translated
 * box-none rows on Android Fabric and prevents unmount crashes when a layer is dropped on trash.
 */
function PlacedLayer({ id, fallback, selected, layersSV, trashDimId, trashDim, canvas, onMeasure, children }: {
  id: number;
  fallback: GlowTransform;
  selected: boolean;
  layersSV: SharedValue<HitLayer[]>;
  trashDimId: SharedValue<number | null>;
  trashDim: SharedValue<number>;
  canvas: Size;
  onMeasure: (id: number, halfW: number, halfH: number) => void;
  children: React.ReactNode;
}) {
  const rowStyle = useAnimatedStyle(() => {
    const list = layersSV.value;
    let lx = fallback.x;
    let ly = fallback.y;
    for (let i = 0; i < list.length; i += 1) {
      if (list[i]!.id === id) { lx = list[i]!.x; ly = list[i]!.y; break; }
    }
    const offset = layerOffset(lx, ly, canvas);
    return { transform: [{ translateX: offset.translateX }, { translateY: offset.translateY }] };
  });
  const innerStyle = useAnimatedStyle(() => {
    const list = layersSV.value;
    let ls = fallback.scale;
    let lr = fallback.rotate;
    for (let i = 0; i < list.length; i += 1) {
      if (list[i]!.id === id) { ls = list[i]!.scale; lr = list[i]!.rotate; break; }
    }
    return {
      transform: [{ scale: ls }, { rotate: lr + "deg" }],
      opacity: trashDimId.value === id ? trashDim.value : 1,
    };
  });
  return <Animated.View pointerEvents="none" style={[styles.layerRow, { width: canvas.width, ...layerBand(0.5, canvas) }, rowStyle]}>
    <Animated.View
      pointerEvents="none"
      style={[innerStyle, selected && styles.selectedFrame]}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) onMeasure(id, width / 2, height / 2);
      }}
    >
      {children}
    </Animated.View>
  </Animated.View>;
}

function DragFeedback({ ui, canvas }: { ui: DragUi; canvas: Size }) {
  const vertical = useAnimatedStyle(() => ({ opacity: ui.guideX.value * 0.85 }));
  const horizontal = useAnimatedStyle(() => ({ opacity: ui.guideY.value * 0.85 }));
  const trash = useAnimatedStyle(() => ({
    opacity: Math.min(1, ui.trash.value),
    transform: [{ scale: 0.9 + Math.max(0, ui.trash.value - 1) * 0.25 }],
    backgroundColor: ui.trash.value > 1.5 ? "rgba(244,63,94,0.9)" : "rgba(10,7,26,0.6)",
  }));
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>
    <Animated.View style={[styles.guideV, { left: canvas.width / 2 - 0.5 }, vertical]} />
    <Animated.View style={[styles.guideH, { top: canvas.height / 2 - 0.5 }, horizontal]} />
    <Animated.View accessibilityLabel={t("glows.trashHint")} style={[styles.trash, { left: canvas.width / 2 - TRASH_RADIUS * 0.6, top: canvas.height - TRASH_OFFSET - TRASH_RADIUS * 0.6, width: TRASH_RADIUS * 1.2, height: TRASH_RADIUS * 1.2, borderRadius: TRASH_RADIUS * 0.6 }, trash]}>
      <Ionicons name="trash-outline" size={24} color="#FFFFFF" />
    </Animated.View>
  </View>;
}

/** Drawing as an add-on over any Glow: finger strokes saved as vectors on the design. */
function DrawLayer({ canvas, ink, brush, onStroke }: { canvas: Size; ink: string; brush: number; onStroke: (points: { x: number; y: number }[]) => void }) {
  const [draft, setDraft] = useState("");
  const points = useRef<{ x: number; y: number }[]>([]);
  const draw = Gesture.Pan().runOnJS(true).minDistance(0).maxPointers(1)
    .onBegin((event) => { points.current = [{ x: event.x, y: event.y }]; setDraft(event.x.toFixed(1) + "," + event.y.toFixed(1)); })
    .onUpdate((event) => {
      points.current.push({ x: event.x, y: event.y });
      setDraft(points.current.map((p) => p.x.toFixed(1) + "," + p.y.toFixed(1)).join(" "));
    })
    .onFinalize(() => {
      const list = points.current;
      points.current = [];
      setDraft("");
      if (list.length) onStroke(list);
    });
  return <GestureDetector gesture={draw}>
    <View style={StyleSheet.absoluteFill}>
      {draft ? <Svg width={canvas.width} height={canvas.height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Polyline points={draft} fill="none" stroke={ink} strokeWidth={(brush / STROKE_GRID) * canvas.width} strokeLinecap="round" strokeLinejoin="round" />
      </Svg> : null}
    </View>
  </GestureDetector>;
}

/**
 * Full-screen composer for a Glow: text, photo or video (up to 60 seconds). Multiple Canva-style
 * text layers and emoji stickers are placed by hand (drag, pinch, rotate, tap to select/edit/delete);
 * each text layer has its own font, box style, animation, colour and alignment; drawing, emoji and
 * backgrounds are add-on tools; links and @mentions are typed inline.
 */
export function GlowComposer({ visible, cookie, prefill, onClose }: { visible: boolean; cookie: string; prefill?: GlowComposerPrefill | null; onClose: () => void }) {
  return <Modal visible={visible} animationType="fade" presentationStyle="overFullScreen" transparent statusBarTranslucent onRequestClose={onClose}>
    <GestureHandlerRootView style={styles.root}>
      <GlowComposerErrorBoundary onClose={onClose}>
        <GlowComposerBody visible={visible} cookie={cookie} prefill={prefill} onClose={onClose} />
      </GlowComposerErrorBoundary>
    </GestureHandlerRootView>
  </Modal>;
}

function GlowComposerBody({ visible, cookie: _cookie, prefill, onClose }: { visible: boolean; cookie: string; prefill?: GlowComposerPrefill | null; onClose: () => void }) {
  const chrome = useViewerChrome();
  const { width, height } = useWindowDimensions();
  const size = useMemo(() => ({ width, height }), [height, width]);
  const reduceMotion = useReduceMotion();
  const [kind, setKind] = useState<GlowKind>("text");
  const [design, setDesign] = useState<GlowDesign>(freshDesign);
  const [media, setMedia] = useState<Media | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null);
  const [selectedLayerNum, setSelectedLayerNum] = useState<number | null>(null);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [drawing, setDrawing] = useState(false);
  const [ink, setInk] = useState(INKS[1]!);
  const [brush, setBrush] = useState(BRUSHES[1]!);
  const [emojiSheetOpen, setEmojiSheetOpen] = useState(false);
  const [musicSheetOpen, setMusicSheetOpen] = useState(false);
  const [audience, setAudience] = useState<GlowAudience>("contacts");
  const [customIds, setCustomIds] = useState<string[]>([]);
  const [closeIds, setCloseIds] = useState<string[]>([]);
  const [contacts, setContacts] = useState<GlowPerson[] | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const guideX = useSharedValue(0);
  const guideY = useSharedValue(0);
  const trash = useSharedValue(0);
  const focusId = useSharedValue(LAYER_TEXT_BASE);
  const activeId = useSharedValue<number | null>(null);
  const dragStart = useSharedValue({ x: 0.5, y: 0.5 });
  const leftZone = useSharedValue(false);
  const overTrash = useSharedValue(0);
  const trashDimId = useSharedValue<number | null>(null);
  const trashDim = useSharedValue(1);
  const snapped = useSharedValue({ x: false, y: false, r: false });
  const pinching = useSharedValue(0);
  const pinchBase = useSharedValue({ scale: 1, rotate: 0 });
  const pinchScale = useSharedValue(1);
  const pinchTurn = useSharedValue(0);
  const layersSV = useSharedValue<HitLayer[]>([]);
  const dimsRef = useRef<Record<number, { halfW: number; halfH: number }>>({});
  const ui: DragUi = useMemo(() => ({ guideX, guideY, trash }), [guideX, guideY, trash]);

  const designRef = useRef(design);
  designRef.current = design;
  const kindRef = useRef(kind);
  kindRef.current = kind;
  const selectedLayerNumRef = useRef(selectedLayerNum);
  selectedLayerNumRef.current = selectedLayerNum;

  // Apply prefill when opened from Journeys / Memories
  const appliedPrefillRef = useRef<GlowComposerPrefill | null>(null);
  useEffect(() => {
    if (!visible) {
      appliedPrefillRef.current = null;
      return;
    }
    if (!prefill || prefill === appliedPrefillRef.current) return;
    appliedPrefillRef.current = prefill;
    const nextKind: GlowKind = prefill.kind ?? (prefill.photo ? "photo" : "text");
    const nextBg: GlowBackgroundId = prefill.background ?? DEFAULT_GLOW_DESIGN.background;
    const nextLayers: GlowTextItem[] = (prefill.textLayers ?? []).slice(0, MAX_GLOW_TEXT_LAYERS).map((layer) => ({
      ...layer,
      id: makeLayerId(),
    }));
    setKind(nextKind);
    setDesign({ ...freshDesign(), background: nextBg, textLayers: nextLayers });
    setSelectedLayerNum(nextLayers.length ? LAYER_TEXT_BASE : null);
    setEditingLayerId(null);
    setDrawing(false);
    setPanel(null);
    setError("");
    if (prefill.photo) {
      setMedia(prefill.photo);
      void paletteFromImage(prefill.photo.uri).then((palette) => {
        setDesign((current) => ({ ...current, palette }));
      }).catch(() => undefined);
    } else {
      setMedia(null);
    }
  }, [prefill, visible]);

  const syncLayers = useCallback((d: GlowDesign) => {
    const dims = dimsRef.current;
    const next: HitLayer[] = [];
    d.textLayers.forEach((layer, index) => {
      if (!layer.text.trim()) return;
      const id = LAYER_TEXT_BASE + index;
      const m = dims[id];
      next.push({ id, x: layer.x, y: layer.y, scale: layer.scale, rotate: layer.rotate, halfW: m?.halfW ?? 0, halfH: m?.halfH ?? 0 });
    });
    d.stickers.forEach((sticker, index) => {
      const id = LAYER_STICKER_BASE + index;
      const m = dims[id];
      next.push({ id, x: sticker.x, y: sticker.y, scale: sticker.scale, rotate: sticker.rotate, halfW: m?.halfW ?? 0, halfH: m?.halfH ?? 0 });
    });
    layersSV.value = next;
  }, [layersSV]);

  useEffect(() => {
    if (activeId.value !== null || pinching.value > 0) return;
    syncLayers(design);
  }, [design, activeId, pinching, syncLayers]);

  const onMeasureLayer = useCallback((id: number, halfW: number, halfH: number) => {
    const prev = dimsRef.current[id];
    if (prev && Math.abs(prev.halfW - halfW) < 1 && Math.abs(prev.halfH - halfH) < 1) return;
    dimsRef.current[id] = { halfW, halfH };
    const list = layersSV.value;
    let changed = false;
    const updated = list.map((item) => {
      if (item.id !== id) return item;
      changed = true;
      return { ...item, halfW, halfH };
    });
    if (changed) layersSV.value = updated;
  }, [layersSV]);

  const commitLayerById = useCallback((id: number, nx: number, ny: number, ns: number, nr: number) => {
    const clamped = clampTransform({ x: nx, y: ny, scale: ns, rotate: nr });
    setDesign((current) => {
      if (id >= LAYER_TEXT_BASE && id < LAYER_STICKER_BASE) {
        const index = id - LAYER_TEXT_BASE;
        if (index < 0 || index >= current.textLayers.length) return current;
        return {
          ...current,
          textLayers: current.textLayers.map((l, j) => (j === index ? { ...l, x: clamped.x, y: clamped.y, scale: clamped.scale, rotate: clamped.rotate } : l)),
        };
      }
      const index = id - LAYER_STICKER_BASE;
      if (index < 0 || index >= current.stickers.length) return current;
      return {
        ...current,
        stickers: current.stickers.map((s, j) => (j === index ? { ...s, x: clamped.x, y: clamped.y, scale: clamped.scale, rotate: clamped.rotate } : s)),
      };
    });
  }, []);

  const deleteLayerById = useCallback((id: number) => {
    setSelectedLayerNum((prev) => (prev === id ? null : prev));
    setDesign((current) => {
      if (id >= LAYER_TEXT_BASE && id < LAYER_STICKER_BASE) {
        const index = id - LAYER_TEXT_BASE;
        if (index < 0 || index >= current.textLayers.length) return current;
        return { ...current, textLayers: current.textLayers.filter((_, j) => j !== index) };
      }
      const index = id - LAYER_STICKER_BASE;
      if (index < 0 || index >= current.stickers.length) return current;
      return { ...current, stickers: current.stickers.filter((_, j) => j !== index) };
    });
  }, []);

  const addTextLayerRef = useRef<() => void>(() => undefined);
  const startEditingLayerRef = useRef<(layerId: string) => void>(() => undefined);

  const handleCanvasTap = useCallback((hit: number | null) => {
    if (hit === null) {
      if (selectedLayerNumRef.current !== null) {
        setSelectedLayerNum(null);
        return;
      }
      if (kindRef.current === "text" && designRef.current.textLayers.length === 0) {
        addTextLayerRef.current();
      }
      return;
    }
    if (hit >= LAYER_TEXT_BASE && hit < LAYER_STICKER_BASE) {
      const index = hit - LAYER_TEXT_BASE;
      const layer = designRef.current.textLayers[index];
      if (!layer) return;
      if (selectedLayerNumRef.current === hit) {
        startEditingLayerRef.current(layer.id);
      } else {
        setSelectedLayerNum(hit);
        tick();
      }
      return;
    }
    if (hit >= LAYER_STICKER_BASE) {
      setSelectedLayerNum(hit);
      tick();
    }
  }, []);

  // Single full-screen canvas gesture handles 1-finger drag, 1-finger tap, and 2-finger pinch/rotate.
  // Every worklet callback body is wrapped in try/catch so a UI-thread error can never crash the app.
  const canvasGesture = useMemo(() => {
    const pan = Gesture.Pan()
      .minDistance(3)
      .maxPointers(1)
      .onBegin((event) => {
        try {
          const hit = hitTestLayer({ x: event.x, y: event.y }, layersSV.value, size);
          if (hit !== null) {
            focusId.value = hit;
            activeId.value = hit;
          } else {
            activeId.value = null;
          }
        } catch {
          activeId.value = null;
        }
      })
      .onStart((event) => {
        try {
          let target = activeId.value;
          if (target === null) {
            target = hitTestLayer({ x: event.x, y: event.y }, layersSV.value, size);
            if (target !== null) {
              focusId.value = target;
              activeId.value = target;
            }
          }
          if (target === null) return;
          const list = layersSV.value;
          let current: HitLayer | null = null;
          for (let i = 0; i < list.length; i += 1) {
            if (list[i]!.id === target) { current = list[i]!; break; }
          }
          if (!current) { activeId.value = null; return; }
          dragStart.value = { x: current.x, y: current.y };
          leftZone.value = !trashArmed({ x: current.x, y: current.y }, true, size);
          overTrash.value = 0;
          trashDimId.value = target;
          trashDim.value = 1;
          trash.value = ease(1);
        } catch {
          activeId.value = null;
        }
      })
      .onUpdate((event) => {
        try {
          const target = activeId.value;
          if (target === null || !Number.isFinite(event.translationX) || !Number.isFinite(event.translationY)) return;
          const moved = applyGesture(
            { x: dragStart.value.x, y: dragStart.value.y, scale: 1, rotate: 0 },
            { dx: event.translationX, dy: event.translationY, scale: 1, rotation: 0 },
            size,
          );
          const snap = snapTransform({ x: moved.x, y: moved.y, scale: 1, rotate: 1e3 }, size);
          const was = snapped.value;
          if ((snap.snapX && !was.x) || (snap.snapY && !was.y)) scheduleOnRN(tick);
          if (snap.snapX !== was.x) guideX.value = ease(snap.snapX ? 1 : 0);
          if (snap.snapY !== was.y) guideY.value = ease(snap.snapY ? 1 : 0);
          if (snap.snapX !== was.x || snap.snapY !== was.y) snapped.value = { x: snap.snapX, y: snap.snapY, r: was.r };
          const list = layersSV.value;
          const nextList: HitLayer[] = [];
          for (let i = 0; i < list.length; i += 1) {
            const item = list[i]!;
            nextList.push(item.id === target ? { ...item, x: snap.transform.x, y: snap.transform.y } : item);
          }
          layersSV.value = nextList;
          const centre = { x: snap.transform.x, y: snap.transform.y };
          if (!leftZone.value && !trashArmed(centre, true, size)) leftZone.value = true;
          const onTrash = trashArmed(centre, leftZone.value, size) ? 1 : 0;
          if (onTrash !== overTrash.value) {
            if (onTrash) scheduleOnRN(tick);
            overTrash.value = onTrash;
            trash.value = ease(onTrash ? 2 : 1);
            trashDim.value = ease(onTrash ? 0.45 : 1);
          }
        } catch {
          // Contained on UI thread.
        }
      })
      .onFinalize(() => {
        try {
          const target = activeId.value;
          if (target === null) return;
          activeId.value = null;
          guideX.value = ease(0);
          guideY.value = ease(0);
          trash.value = ease(0);
          snapped.value = { x: false, y: false, r: snapped.value.r };
          if (overTrash.value) {
            overTrash.value = 0;
            trashDim.value = 1;
            trashDimId.value = null;
            scheduleOnRN(deleteLayerById, target);
            return;
          }
          trashDim.value = 1;
          trashDimId.value = null;
          const list = layersSV.value;
          for (let i = 0; i < list.length; i += 1) {
            const item = list[i]!;
            if (item.id === target) {
              scheduleOnRN(commitLayerById, target, item.x, item.y, item.scale, item.rotate);
              break;
            }
          }
        } catch {
          activeId.value = null;
          trashDim.value = 1;
          trashDimId.value = null;
        }
      });

    const beginPinch = () => {
      "worklet";
      try {
        if (pinching.value === 0) {
          const list = layersSV.value;
          let selected: HitLayer | null = null;
          for (let i = 0; i < list.length; i += 1) {
            if (list[i]!.id === focusId.value) { selected = list[i]!; break; }
          }
          if (!selected && list.length > 0) {
            selected = list[list.length - 1]!;
            focusId.value = selected.id;
          }
          pinchBase.value = selected ? { scale: selected.scale, rotate: selected.rotate } : { scale: 1, rotate: 0 };
          pinchScale.value = 1;
          pinchTurn.value = 0;
        }
        pinching.value += 1;
      } catch {
        // Contained on UI thread.
      }
    };

    const applyPinchUpdate = () => {
      "worklet";
      try {
        const target = focusId.value;
        const list = layersSV.value;
        if (list.length === 0) return;
        const next = pinchLayer(pinchBase.value, pinchScale.value, pinchTurn.value);
        if (next.level && !snapped.value.r && pinchBase.value.rotate !== 0) scheduleOnRN(tick);
        snapped.value = { x: snapped.value.x, y: snapped.value.y, r: next.level };
        const nextList: HitLayer[] = [];
        for (let i = 0; i < list.length; i += 1) {
          const item = list[i]!;
          nextList.push(item.id === target ? { ...item, scale: next.scale, rotate: next.rotate } : item);
        }
        layersSV.value = nextList;
      } catch {
        // Contained on UI thread.
      }
    };

    const endPinch = () => {
      "worklet";
      try {
        if (pinching.value <= 0) return;
        pinching.value = Math.max(0, pinching.value - 1);
        if (pinching.value === 0) {
          snapped.value = { x: snapped.value.x, y: snapped.value.y, r: false };
          const target = focusId.value;
          const list = layersSV.value;
          for (let i = 0; i < list.length; i += 1) {
            const item = list[i]!;
            if (item.id === target) {
              scheduleOnRN(commitLayerById, target, item.x, item.y, item.scale, item.rotate);
              break;
            }
          }
        }
      } catch {
        pinching.value = 0;
      }
    };

    const pinch = Gesture.Pinch()
      .onStart(beginPinch)
      .onUpdate((event) => {
        try { pinchScale.value = event.scale; applyPinchUpdate(); } catch { /* contained */ }
      })
      .onFinalize(endPinch);

    const turn = Gesture.Rotation()
      .onStart(beginPinch)
      .onUpdate((event) => {
        try { pinchTurn.value = event.rotation; applyPinchUpdate(); } catch { /* contained */ }
      })
      .onFinalize(endPinch);

    const tap = Gesture.Tap()
      .maxDuration(250)
      .onEnd((event, success) => {
        try {
          if (!success) return;
          const hit = hitTestLayer({ x: event.x, y: event.y }, layersSV.value, size);
          if (hit !== null) focusId.value = hit;
          scheduleOnRN(handleCanvasTap, hit);
        } catch {
          // Contained on UI thread.
        }
      });

    return Gesture.Simultaneous(Gesture.Exclusive(pan, tap), pinch, turn);
  }, [
    activeId, commitLayerById, deleteLayerById, dragStart, focusId, guideX, guideY,
    handleCanvasTap, layersSV, leftZone, overTrash, pinchBase, pinchScale, pinchTurn,
    pinching, size, snapped, trash, trashDim, trashDimId,
  ]);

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
    setKind("text"); setDesign(freshDesign()); setMedia(null); setPanel(null);
    setEditingLayerId(null); setSelectedLayerNum(null); setDrawing(false);
    setAudience("contacts"); setCustomIds([]); setError(""); setBusy(false);
    setSheet(null); setConfirmDiscard(false); setMusicSheetOpen(false);
  }

  const patch = (next: Partial<GlowDesign>) => setDesign((current) => ({ ...current, ...next }));
  const hasAnyText = design.textLayers.some((l) => l.text.trim().length > 0);
  const music = design.music ?? null;
  const dirty = !!(media || hasAnyText || design.stickers.length || design.strokes.length || music);

  function finishEditing() {
    if (!editingLayerId) return;
    const id = editingLayerId;
    setEditingLayerId(null);
    // Drop blank text layers when done editing so empty boxes never clutter the canvas.
    setDesign((current) => {
      const target = current.textLayers.find((l) => l.id === id);
      if (target && !target.text.trim()) {
        return { ...current, textLayers: current.textLayers.filter((l) => l.id !== id) };
      }
      return current;
    });
  }

  function close() {
    if (busy) return;
    if (editingLayerId) { finishEditing(); return; }
    if (drawing) { setDrawing(false); return; }
    if (!dirty) { reset(); onClose(); return; }
    // Drawn inside this Modal: the app's Alert card lives in the main window, under it.
    setConfirmDiscard(true);
  }

  function switchKind(next: GlowKind) {
    if (next === kind) return;
    setKind(next);
    setMedia(null);
    setError("");
    setPanel(null);
    // Music follows the mode: a full music Glow on text, a sticker on a photo; videos carry no song.
    const current = design.music ?? null;
    const nextMusic = !current ? null : next === "video" ? null : { ...current, placement: next === "text" ? "full" as const : "sticker" as const };
    patch({ palette: [], music: nextMusic });
  }

  async function pickPhoto(source: "camera" | "library") {
    setError("");
    const result = await withExternalActivity(async () => {
      const permission = source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await checkLibraryPickPermission(() => ImagePicker.requestMediaLibraryPermissionsAsync());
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
      const permission = source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await checkLibraryPickPermission(() => ImagePicker.requestMediaLibraryPermissionsAsync());
      if (!permission.granted) return null;
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["videos"],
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

  function addTextLayer() {
    setError("");
    if (design.textLayers.length >= MAX_GLOW_TEXT_LAYERS) {
      setError(t("glows.layerLimit"));
      return;
    }
    const created = newTextLayer(design.textLayers.length, kind, design.background);
    const nextIndex = design.textLayers.length;
    setDesign((current) => ({ ...current, textLayers: [...current.textLayers, created] }));
    setPanel(null);
    setDrawing(false);
    setSelection({ start: 0, end: 0 });
    focusId.value = LAYER_TEXT_BASE + nextIndex;
    setSelectedLayerNum(LAYER_TEXT_BASE + nextIndex);
    setEditingLayerId(created.id);
    tick();
  }
  addTextLayerRef.current = addTextLayer;

  function startEditingLayer(layerId: string) {
    const index = design.textLayers.findIndex((l) => l.id === layerId);
    if (index < 0) return;
    const layer = design.textLayers[index]!;
    setPanel(null);
    setDrawing(false);
    setSelection({ start: layer.text.length, end: layer.text.length });
    focusId.value = LAYER_TEXT_BASE + index;
    setSelectedLayerNum(LAYER_TEXT_BASE + index);
    setEditingLayerId(layerId);
  }
  startEditingLayerRef.current = startEditingLayer;

  function patchTextLayer(layerId: string, changes: Partial<GlowTextItem>) {
    setDesign((current) => ({
      ...current,
      textLayers: current.textLayers.map((l) => (l.id === layerId ? { ...l, ...changes } : l)),
    }));
  }

  function addSticker(emoji: string) {
    const n = design.stickers.length;
    const nextIndex = Math.min(n, 11);
    patch({ stickers: [...design.stickers, { emoji, x: 0.5 + ((n % 3) - 1) * 0.12, y: 0.42 + ((n * 0.09) % 0.2), scale: 1, rotate: 0 }].slice(0, 12) });
    focusId.value = LAYER_STICKER_BASE + nextIndex;
    setSelectedLayerNum(LAYER_STICKER_BASE + nextIndex);
    tick();
  }

  const editingLayer = editingLayerId ? design.textLayers.find((l) => l.id === editingLayerId) ?? null : null;
  const editValue = editingLayer?.text ?? "";
  const mentionQuery = editingLayer ? activeMentionQuery(editValue, selection.end) : null;
  const suggestions = mentionQuery && contacts ? mentionMatches(contacts, mentionQuery.query, 8) : [];

  function setEditValue(value: string) {
    if (!editingLayerId) return;
    patchTextLayer(editingLayerId, { text: value.slice(0, 400) });
  }

  function pickMention(person: GlowPerson) {
    if (!mentionQuery) return;
    const next = insertMention(editValue, mentionQuery.start, selection.end, person.username);
    setEditValue(next.text);
    setSelection({ start: next.caret, end: next.caret });
    tick();
  }

  const selectedTextLayer =
    selectedLayerNum !== null && selectedLayerNum >= LAYER_TEXT_BASE && selectedLayerNum < LAYER_STICKER_BASE
      ? design.textLayers[selectedLayerNum - LAYER_TEXT_BASE] ?? null
      : null;

  async function share() {
    setError("");
    const nonEmptyLayers = design.textLayers
      .filter((l) => l.text.trim().length > 0)
      .slice(0, MAX_GLOW_TEXT_LAYERS)
      .map((l) => {
        const clamped = clampTransform({ x: l.x, y: l.y, scale: l.scale, rotate: l.rotate });
        return { ...l, x: clamped.x, y: clamped.y, scale: clamped.scale, rotate: clamped.rotate };
      });
    if (kind === "text" && nonEmptyLayers.length === 0 && design.music?.placement !== "full") return;
    if (kind !== "text" && !media) return;
    setBusy(true);
    const primary = nonEmptyLayers[0] ?? null;
    // Populate legacy text/caption from the primary text layer for backwards compatibility with older builds.
    const finalDesign: GlowDesign = {
      ...design,
      textLayers: nonEmptyLayers,
      text: kind === "text" && primary ? primary.text.slice(0, 700) : "",
      font: primary?.font ?? design.font,
      textColor: primary?.color ?? design.textColor,
      align: primary?.align ?? design.align,
      textAnimation: kind === "text" && primary ? primary.animation : "none",
      textTransform: kind === "text" && primary ? { x: primary.x, y: primary.y, scale: primary.scale, rotate: primary.rotate } : null,
      caption: kind !== "text" && primary ? primary.text.slice(0, 280) : "",
      captionColor: kind !== "text" && primary ? primary.color : design.captionColor,
      captionAnimation: kind !== "text" && primary ? primary.animation : design.captionAnimation,
      captionTransform: kind !== "text" && primary ? { x: primary.x, y: primary.y, scale: primary.scale, rotate: primary.rotate } : null,
      link: null,
      mentionUserId: null,
      mentions: mentionsFromText(allDesignTexts({ text: "", caption: "", textLayers: nonEmptyLayers }), contacts ?? []),
      strokes: limitStrokes(design.strokes),
    };
    try {
      if (kind === "video" && media) {
        void startGlowVideoShare({
          sourceUri: media.uri,
          previewColor: design.palette[0] ?? "#A855F7",
          create: { kind, audience, customUserIds: audience === "custom" ? customIds : [], design: finalDesign, media: { mime: "video/mp4", byteSize: media.size, durationSec: media.durationSec, width: media.width || undefined, height: media.height || undefined } },
        });
        reset();
        onClose();
        return;
      }
      const created = await glowsApi.create({
        kind,
        audience,
        customUserIds: audience === "custom" ? customIds : [],
        design: finalDesign,
        media: media ? { mime: media.mime, byteSize: media.size, durationSec: media.durationSec, width: media.width || undefined, height: media.height || undefined } : undefined,
      });
      if (media && created.upload) {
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

  const canShare = !busy && (kind === "text" ? (hasAnyText || design.music?.placement === "full") : !!media) && (audience !== "custom" || customIds.length > 0);
  const maxWidth = size.width * 0.86;
  const tools = !editingLayer && !drawing;

  return <>
    <GlowCanvas design={design} kind={kind} mediaUri={media?.uri ?? null} size={size} calm={reduceMotion} hideLayers muted />

    {/* Placed layers: Canva-style multiple text layers and stickers, driven by one full-screen canvas GestureDetector. */}
    {!editingLayer ? <GestureDetector gesture={canvasGesture}><Animated.View collapsable={false} pointerEvents={drawing ? "none" : "auto"} style={[StyleSheet.absoluteFill, styles.ltr]}>
      {kind === "text" && design.textLayers.length === 0 ? <View pointerEvents="none" style={[styles.placeholder, { top: defaultTextTransform(design.background).y * size.height - 30 }]}>
        <Text style={[fontStyle(design.font, "rgba(255,255,255,0.7)", 30), { textAlign: "center" }]}>{t("glows.tapToType")}</Text>
      </View> : null}
      {design.textLayers.map((layer, index) => {
        if (!layer.text.trim()) return null;
        const layerNum = LAYER_TEXT_BASE + index;
        return <PlacedLayer
          key={layer.id}
          id={layerNum}
          selected={selectedLayerNum === layerNum}
          fallback={{ x: layer.x, y: layer.y, scale: layer.scale, rotate: layer.rotate }}
          layersSV={layersSV}
          trashDimId={trashDimId}
          trashDim={trashDim}
          canvas={size}
          onMeasure={onMeasureLayer}
        >
          <GlowAnimatedText
            text={layer.text}
            animation={layer.animation}
            font={layer.font}
            color={layer.color}
            size={kind === "text" ? textBaseSize(layer.text, size.width) : captionBaseSize(size.width)}
            align={layer.align}
            boxStyle={layer.style}
            maxWidth={maxWidth}
            playing={!reduceMotion}
          />
        </PlacedLayer>;
      })}
      {design.stickers.map((sticker, index) => {
        const layerNum = LAYER_STICKER_BASE + index;
        return <PlacedLayer
          key={index + sticker.emoji}
          id={layerNum}
          selected={selectedLayerNum === layerNum}
          fallback={{ x: sticker.x, y: sticker.y, scale: sticker.scale, rotate: sticker.rotate }}
          layersSV={layersSV}
          trashDimId={trashDimId}
          trashDim={trashDim}
          canvas={size}
          onMeasure={onMeasureLayer}
        >
          <Text style={styles.sticker}>{sticker.emoji}</Text>
        </PlacedLayer>;
      })}
    </Animated.View></GestureDetector> : null}
    <DragFeedback ui={ui} canvas={size} />
    {music && tools ? <GlowMusicPreview music={music} size={size} onEdit={() => setMusicSheetOpen(true)} onRemove={() => patch({ music: null })} onMove={(pos) => patch({ music: music ? { ...music, x: pos.x, y: pos.y } : null })} /> : null}

    {drawing ? <DrawLayer canvas={size} ink={ink} brush={brush} onStroke={(points) => {
      const quantized = quantizeStroke(points, size);
      if (quantized.length >= 2) patch({ strokes: limitStrokes([...design.strokes, { color: ink, width: brush, points: quantized }]) });
    }} /> : null}

    {kind !== "text" && !media && !busy && tools ? <Animated.View entering={FadeInDown.duration(320)} style={styles.pickers} pointerEvents="box-none">
      <View style={styles.pickerRow}>
        {kind === "photo" ? <>
          <BigButton icon="camera" label={t("glows.camera")} onPress={() => void pickPhoto("camera")} />
          <BigButton icon="images" label={t("glows.gallery")} onPress={() => void pickPhoto("library")} />
        </> : <>
          <BigButton icon="radio-button-on" label={t("glows.recordVideo")} onPress={() => void pickVideo("camera")} />
          <BigButton icon="film" label={t("glows.chooseVideo")} onPress={() => void pickVideo("library")} />
        </>}
      </View>
      {kind === "video" ? <Text style={styles.videoHint} maxFontSizeMultiplier={1.4}>{t("glows.videoHint")}</Text> : null}
    </Animated.View> : null}
    {busy && !media ? <View style={styles.pickers}><ActivityIndicator color="#FFFFFF" size="large" /></View> : null}

    {/* Top bar: close, modes, audience (or the drawing controls). */}
    {drawing ? <View style={[styles.top, { paddingTop: chrome.paddingTop + 8 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("glows.sketchUndo")} onPress={() => patch({ strokes: design.strokes.slice(0, -1) })} style={styles.round}><Ionicons name="arrow-undo" size={20} color="#FFFFFF" /></Pressable>
      <Text style={styles.topTitle} numberOfLines={1}>{t("glows.draw")}</Text>
      <Pressable accessibilityRole="button" onPress={() => setDrawing(false)} style={styles.doneButton}><Text style={styles.doneText}>{t("glows.drawDone")}</Text></Pressable>
    </View> : !editingLayer ? <View style={[styles.top, { paddingTop: chrome.paddingTop + 8 }]}>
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
    </View> : null}
    {media && tools ? <View style={[styles.mediaActions, { top: chrome.paddingTop + 62 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("glows.sketchClear")} onPress={() => { setMedia(null); patch({ palette: [] }); }} style={styles.round}><Ionicons name="refresh" size={18} color="#FFFFFF" /></Pressable>
    </View> : null}

    {/* Text editing: type in place over a dimmed Glow, style below, @ opens your contacts. */}
    {editingLayer ? <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(150)} style={[StyleSheet.absoluteFill, styles.editScrim]}>
      <View style={[styles.editTop, { paddingTop: chrome.paddingTop + 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("glows.deleteLayer")}
          onPress={() => {
            const id = editingLayer.id;
            setEditingLayerId(null);
            setSelectedLayerNum(null);
            setDesign((current) => ({ ...current, textLayers: current.textLayers.filter((l) => l.id !== id) }));
          }}
          style={styles.round}
        >
          <Ionicons name="trash-outline" size={20} color="#FDA4AF" />
        </Pressable>
        <Pressable accessibilityRole="button" onPress={finishEditing} style={styles.doneButton}><Text style={styles.doneText}>{t("glows.done")}</Text></Pressable>
      </View>
      <View style={styles.editCenter}>
        <TextInput
          autoFocus
          value={editValue}
          selection={selection}
          onSelectionChange={(event) => setSelection(event.nativeEvent.selection)}
          onChangeText={setEditValue}
          placeholder={kind === "text" ? t("glows.writeSomething") : t("glows.captionHint")}
          placeholderTextColor="rgba(255,255,255,0.55)"
          multiline
          maxLength={400}
          style={[
            styles.editInput,
            fontStyle(editingLayer.font, editingLayer.color, kind === "text" ? textBaseSize(editValue || "Aa", size.width) : captionBaseSize(size.width)),
            { textAlign: editingLayer.align === "start" ? "left" : editingLayer.align === "end" ? "right" : "center" },
          ]}
        />
      </View>
    </Animated.View> : null}

    {confirmDiscard ? <View style={[StyleSheet.absoluteFill, { zIndex: 200, elevation: 200 }]} collapsable={false}>
      <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(160)} style={StyleSheet.absoluteFill}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("glows.keepEditing")} style={styles.confirmScrim} onPress={() => setConfirmDiscard(false)} />
      </Animated.View>
      <Animated.View entering={SlideInDown.duration(260).easing(Easing.out(Easing.cubic))} exiting={SlideOutDown.duration(200).easing(Easing.in(Easing.cubic))} style={[styles.confirmSheet, { paddingBottom: chrome.paddingBottom + 16 }]} accessibilityViewIsModal>
        <Text style={styles.confirmTitle}>{t("glows.discard")}</Text>
        <Pressable accessibilityRole="button" onPress={() => { reset(); onClose(); }} style={({ pressed }) => [styles.confirmDanger, pressed && { opacity: 0.85 }]}>
          <Text style={styles.confirmDangerText}>{t("glows.discardYes")}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => setConfirmDiscard(false)} style={({ pressed }) => [styles.confirmCancel, pressed && { opacity: 0.7 }]}>
          <Text style={styles.confirmCancelText}>{t("glows.keepEditing")}</Text>
        </Pressable>
      </Animated.View>
    </View> : null}

    {!confirmDiscard ? <KeyboardAvoidingView behavior="padding" style={styles.bottomWrap} pointerEvents="box-none">
      {error ? <Animated.Text entering={FadeIn.duration(200)} exiting={FadeOut.duration(160)} style={styles.error}>{error}</Animated.Text> : null}

      {/* Floating Canva-style selection bar for the selected text layer or sticker. */}
      {tools && selectedLayerNum !== null ? <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)} style={styles.selectionBar}>
        {selectedTextLayer ? <Pressable accessibilityRole="button" onPress={() => startEditingLayer(selectedTextLayer.id)} style={styles.selectionPill}>
          <Ionicons name="pencil" size={14} color="#FFFFFF" />
          <Text style={styles.selectionPillText}>{t("glows.editLayer")}</Text>
        </Pressable> : null}
        {selectedTextLayer ? <Pressable
          accessibilityRole="button"
          onPress={() => {
            const idx = GLOW_TEXT_BOX_STYLES.indexOf(selectedTextLayer.style);
            const nextStyle: GlowTextBoxStyle = GLOW_TEXT_BOX_STYLES[(idx + 1) % GLOW_TEXT_BOX_STYLES.length]!;
            patchTextLayer(selectedTextLayer.id, { style: nextStyle });
            tick();
          }}
          style={styles.selectionPill}
        >
          <Ionicons name="albums-outline" size={14} color="#FFFFFF" />
          <Text style={styles.selectionPillText}>{t(("glows.textBox." + selectedTextLayer.style) as CopyKey)}</Text>
        </Pressable> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("glows.deleteLayer")}
          onPress={() => { deleteLayerById(selectedLayerNum); tick(); }}
          style={[styles.selectionPill, styles.selectionDelete]}
        >
          <Ionicons name="trash-outline" size={14} color="#FFFFFF" />
          <Text style={styles.selectionPillText}>{t("glows.deleteLayer")}</Text>
        </Pressable>
      </Animated.View> : null}

      <Animated.View layout={SMOOTH} style={[styles.panel, { paddingBottom: editingLayer ? 10 : chrome.paddingBottom + 10 }]}>
        {editingLayer && suggestions.length ? <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollRow} accessibilityLabel={t("glows.mentionList")}>
          {suggestions.map((person) => <Pressable key={person.id} accessibilityRole="button" onPress={() => pickMention(person)} style={styles.mentionChip}>
            <GlowAvatar person={person} size={28} radius={10} style={styles.mentionDot} textStyle={styles.mentionInitial} />
            <View style={{ flexShrink: 1 }}>
              <Text style={styles.mentionName} numberOfLines={1}>{person.displayName || person.username}</Text>
              <Text style={styles.mentionUser} numberOfLines={1}>@{person.username}</Text>
            </View>
          </Pressable>)}
        </ScrollView> : null}

        {editingLayer ? <Animated.View entering={FadeIn.duration(200)} style={styles.panelBody}>
          <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollRow}>
            {GLOW_FONTS.map((font) => <Pressable key={font} accessibilityRole="button" accessibilityState={{ selected: editingLayer.font === font }} accessibilityLabel={t(("glows.font." + font) as CopyKey)} onPress={() => patchTextLayer(editingLayer.id, { font })} style={[styles.fontTile, editingLayer.font === font && styles.tileOn]}>
              <Text style={[fontStyle(font, "#FFFFFF", 18), { lineHeight: 22 }]}>Aa</Text>
              <Text style={styles.tileLabel} numberOfLines={1}>{t(("glows.font." + font) as CopyKey)}</Text>
            </Pressable>)}
          </ScrollView>
          <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollRow}>
            {GLOW_TEXT_BOX_STYLES.map((boxStyle) => <Pressable key={boxStyle} accessibilityRole="button" accessibilityState={{ selected: editingLayer.style === boxStyle }} onPress={() => patchTextLayer(editingLayer.id, { style: boxStyle })} style={[styles.chip, editingLayer.style === boxStyle && styles.chipOn]}>
              <Text style={[styles.chipText, editingLayer.style === boxStyle && styles.chipTextOn]} numberOfLines={1}>{t(("glows.textBox." + boxStyle) as CopyKey)}</Text>
            </Pressable>)}
          </ScrollView>
          <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollRow}>
            {GLOW_CAPTION_ANIMATIONS.map((animation) => <Pressable key={animation} accessibilityRole="button" accessibilityState={{ selected: editingLayer.animation === animation }} onPress={() => patchTextLayer(editingLayer.id, { animation })} style={[styles.chip, editingLayer.animation === animation && styles.chipOn]}>
              <Text style={[styles.chipText, editingLayer.animation === animation && styles.chipTextOn]} numberOfLines={1}>{t(("glows.anim." + animation) as CopyKey)}</Text>
            </Pressable>)}
          </ScrollView>
          <View style={styles.inlineRow}>
            {GLOW_TEXT_COLORS.map((color) => <Pressable key={color} accessibilityRole="button" accessibilityLabel={color} onPress={() => patchTextLayer(editingLayer.id, { color })} style={[styles.colorDot, { backgroundColor: color }, editingLayer.color === color && styles.colorDotOn]} />)}
            <Pressable accessibilityRole="button" accessibilityLabel={t("glows.align")} onPress={() => patchTextLayer(editingLayer.id, { align: editingLayer.align === "center" ? "start" : editingLayer.align === "start" ? "end" : "center" })} style={styles.alignButton}>
              <Ionicons name={editingLayer.align === "start" ? "reorder-two" : editingLayer.align === "center" ? "menu" : "reorder-three"} size={16} color="#FFFFFF" />
            </Pressable>
          </View>
        </Animated.View> : null}

        {drawing ? <View style={styles.panelBody}>
          <View style={[styles.inlineRow, { justifyContent: "center" }]}>{INKS.map((color) => <Pressable key={color} accessibilityRole="button" accessibilityLabel={color} onPress={() => setInk(color)} style={[styles.colorDot, { backgroundColor: color }, ink === color && styles.colorDotOn]} />)}</View>
          <View style={[styles.inlineRow, { justifyContent: "center" }]}>
            {BRUSHES.map((value) => <Pressable key={value} accessibilityRole="button" accessibilityLabel={String(value)} onPress={() => setBrush(value)} style={[styles.brush, brush === value && styles.brushOn]}><View style={{ width: 4 + value / 3, height: 4 + value / 3, borderRadius: 99, backgroundColor: ink }} /></Pressable>)}
            <Pressable accessibilityRole="button" onPress={() => patch({ strokes: [] })} style={styles.chip}><Text style={styles.chipText}>{t("glows.sketchClear")}</Text></Pressable>
          </View>
        </View> : null}

        {tools && panel ? <Animated.View key={panel} entering={FadeIn.duration(220)} style={styles.panelBody}>
          {panel === "background" ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollRow}>
            {GLOW_BACKGROUND_IDS.map((id) => <Pressable key={id} accessibilityRole="button" accessibilityLabel={t(("glows.bg." + id) as CopyKey)} onPress={() => patch({ background: id })} style={[styles.swatch, design.background === id && styles.tileOn]}>
              <TemplateSwatch id={id} size={44} />
              <Text style={styles.tileLabel} numberOfLines={1}>{t(("glows.bg." + id) as CopyKey)}</Text>
            </Pressable>)}
          </ScrollView> : null}
        </Animated.View> : null}

        {tools && musicSheetOpen ? <GlowMusicShareSheet inline visible attach placement={kind === "text" ? "full" : "sticker"} onAttach={(next) => { patch({ music: next }); setMusicSheetOpen(false); }} onClose={() => setMusicSheetOpen(false)} /> : null}

        {tools ? <View style={styles.toolRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("glows.addTextLayer")} onPress={addTextLayer} style={styles.addTextPill}>
            <Ionicons name="text" size={16} color="#FFFFFF" />
            <Ionicons name="add" size={14} color="#F0ABFC" />
          </Pressable>
          <Tool icon="happy-outline" label={t("glows.emoji")} active={emojiSheetOpen} onPress={() => { setPanel(null); setEmojiSheetOpen(true); }} />
          <Tool icon="brush-outline" label={t("glows.draw")} active={design.strokes.length > 0} onPress={() => { setPanel(null); setDrawing(true); }} />
          {kind !== "video" ? <Tool icon="musical-notes-outline" label={t(kind === "text" ? "glowMusic.music" : "glowMusic.addMusicSticker")} active={Boolean(music)} onPress={() => { setPanel(null); setMusicSheetOpen(true); }} /> : null}
          {kind === "text" ? <Tool icon="color-palette-outline" label={t("glows.background")} active={panel === "background"} onPress={() => setPanel(panel === "background" ? null : "background")} /> : null}
          <Pressable accessibilityRole="button" accessibilityLabel={t("glows.share")} disabled={!canShare} onPress={() => void share()} style={[styles.shareButton, !canShare && { opacity: 0.45 }]}>
            {busy && media ? <ActivityIndicator color="#0B0820" /> : <>
              <Text style={styles.shareText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} maxFontSizeMultiplier={1.2}>{t("glows.share")}</Text>
              <Ionicons name="sparkles" size={15} color="#0B0820" />
            </>}
          </Pressable>
        </View> : null}
      </Animated.View>
    </KeyboardAvoidingView> : null}

    <PeopleSheet
      sheet={sheet}
      contacts={contacts}
      audience={audience}
      selected={sheet === "close" ? closeIds : sheet === "custom" ? customIds : []}
      onAudience={(next) => { setAudience(next); setSheet(next === "custom" ? "custom" : null); }}
      onEditClose={() => setSheet("close")}
      onDone={(ids) => {
        if (sheet === "close") { setCloseIds(ids); void glowsApi.setCloseFriends(ids).then((r) => setCloseIds(r.closeFriendIds)).catch(() => undefined); setAudience("close"); }
        if (sheet === "custom") setCustomIds(ids);
        setSheet(null);
      }}
      onClose={() => setSheet(null)}
    />
    <EmojiPickerSheet open={emojiSheetOpen} onClose={() => setEmojiSheetOpen(false)} onPick={(emoji) => { setEmojiSheetOpen(false); addSticker(emoji); }} />
  </>;
}

function Tool({ icon, label, active, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; active?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!active }} onPress={onPress} hitSlop={4} style={[styles.tool, active && styles.toolOn]}>
    <Ionicons name={icon} size={20} color={active ? "#0B0820" : "#FFFFFF"} />
  </Pressable>;
}

function BigButton({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.big, pressed && { opacity: 0.8, transform: [{ scale: 0.97 }] }]}>
    <Ionicons name={icon} size={30} color="#FFFFFF" />
    <Text style={styles.bigText} numberOfLines={2}>{label}</Text>
  </Pressable>;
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
              <GlowAvatar person={person} size={36} radius={13} style={styles.personDot} textStyle={styles.personInitial} />
              <View style={{ flex: 1 }}><Text style={styles.sheetRowText}>{person.displayName || person.username}</Text><Text style={styles.sheetSub}>@{person.username}</Text></View>
              <Ionicons name={on ? "checkmark-circle" : "ellipse-outline"} size={22} color={on ? "#A855F7" : "#D1D5DB"} />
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
  root: { flex: 1, backgroundColor: "#05060F" },
  ltr: { direction: "ltr" },
  layerRow: { position: "absolute", left: 0, alignItems: "center", justifyContent: "center", overflow: "visible" },
  selectedFrame: { borderWidth: 1.5, borderStyle: "dashed", borderColor: "rgba(240,171,252,0.88)", borderRadius: 14, padding: 4 },
  placeholder: { position: "absolute", left: 24, right: 24, alignItems: "center", paddingVertical: 8 },
  guideV: { position: "absolute", top: 0, bottom: 0, width: 1, backgroundColor: "#F0ABFC" },
  guideH: { position: "absolute", left: 0, right: 0, height: 1, backgroundColor: "#F0ABFC" },
  trash: { position: "absolute", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.5)" },
  sticker: { fontSize: 44, lineHeight: 54, textAlign: "center" },
  top: { position: "absolute", left: 0, right: 0, top: 0, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 },
  topTitle: { flex: 1, textAlign: "center", color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: glass },
  modes: { flex: 1, flexDirection: "row", justifyContent: "center", gap: 6, padding: 4, borderRadius: 999, backgroundColor: glass, alignSelf: "center", maxWidth: 170 },
  mode: { flex: 1, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  modeOn: { backgroundColor: "#FFFFFF" },
  audienceChip: { flexDirection: "row", alignItems: "center", gap: 5, maxWidth: 130, flexShrink: 1, paddingHorizontal: 11, height: 36, borderRadius: 18, backgroundColor: glass, marginStart: "auto" },
  audienceText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700", flexShrink: 1 },
  mediaActions: { position: "absolute", end: 14, gap: 10 },
  doneButton: { marginStart: "auto", paddingHorizontal: 18, height: 38, borderRadius: 19, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  doneText: { color: "#0B0820", fontWeight: "800", fontSize: 14 },
  editScrim: { backgroundColor: "rgba(4,3,14,0.55)" },
  editTop: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14 },
  editCenter: { flex: 1, justifyContent: "center", paddingHorizontal: 24, paddingBottom: 240 },
  editInput: { minHeight: 60, padding: 0 },
  pickers: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: 14, paddingBottom: 110, paddingHorizontal: 20 },
  pickerRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 16 },
  videoHint: { textAlign: "center", color: "rgba(255,255,255,0.78)", fontSize: 13 },
  big: { width: 128, height: 128, borderRadius: 32, alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: "rgba(255,255,255,0.12)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.4)" },
  bigText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14, textAlign: "center", paddingHorizontal: 8 },
  bottomWrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  error: { alignSelf: "center", marginBottom: 8, color: "#FFFFFF", backgroundColor: "rgba(220,38,38,0.85)", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14, overflow: "hidden", maxWidth: "90%" },
  selectionBar: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, marginBottom: 8, paddingHorizontal: 12 },
  selectionPill: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 13, height: 34, borderRadius: 17, backgroundColor: "rgba(18,12,40,0.82)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.28)" },
  selectionDelete: { backgroundColor: "rgba(225,29,72,0.85)", borderColor: "rgba(253,164,175,0.45)" },
  selectionPillText: { color: "#FFFFFF", fontSize: 12.5, fontWeight: "700" },
  panel: { marginHorizontal: 10, marginBottom: 6, borderRadius: 26, backgroundColor: "rgba(10,7,26,0.72)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.18)", paddingTop: 8, overflow: "hidden", gap: 8 },
  panelBody: { gap: 8, paddingBottom: 2 },
  scrollRow: { gap: 8, paddingHorizontal: 10 },
  fontTile: { width: 58, height: 50, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)" },
  tileOn: { backgroundColor: "rgba(168,85,247,0.45)", borderWidth: 1, borderColor: "#E9D5FF" },
  tileLabel: { color: "rgba(255,255,255,0.8)", fontSize: 9.5, marginTop: 2, fontWeight: "600", maxWidth: 54 },
  swatch: { alignItems: "center", padding: 4, borderRadius: 14, width: 58 },
  inlineRow: { flexDirection: "row", gap: 8, paddingHorizontal: 12, flexWrap: "wrap", alignItems: "center" },
  chip: { paddingHorizontal: 13, paddingVertical: 7, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.1)" },
  chipOn: { backgroundColor: "#FFFFFF" },
  chipText: { color: "#FFFFFF", fontWeight: "600", fontSize: 13 },
  chipTextOn: { color: "#0B0820" },
  alignButton: { width: 36, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.12)", marginStart: "auto" },
  colorDot: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: "rgba(255,255,255,0.25)" },
  colorDotOn: { borderColor: "#FFFFFF", transform: [{ scale: 1.15 }] },
  brush: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)" },
  brushOn: { backgroundColor: "rgba(255,255,255,0.24)" },
  mentionChip: { flexDirection: "row", alignItems: "center", gap: 8, paddingStart: 6, paddingEnd: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.12)", maxWidth: 200 },
  mentionDot: { width: 28, height: 28, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "#EDE9FE" },
  mentionInitial: { color: "#6D28D9", fontWeight: "800" },
  mentionName: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  mentionUser: { color: "rgba(255,255,255,0.65)", fontSize: 11 },
  toolRow: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8 },
  addTextPill: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 2, height: 40, paddingHorizontal: 11, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.12)" },
  tool: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  toolOn: { backgroundColor: "#FFFFFF" },
  shareButton: { flex: 1, minWidth: 0, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginStart: 4, paddingHorizontal: 12 },
  shareText: { color: "#0B0820", fontWeight: "800", fontSize: 15, flexShrink: 1 },
  confirmScrim: { flex: 1, backgroundColor: "rgba(3,2,12,0.55)" },
  confirmSheet: { position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: "#14112A", borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 22, paddingTop: 22, alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.18)" },
  confirmTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "800", textAlign: "center", marginBottom: 16 },
  confirmDanger: { alignSelf: "stretch", height: 50, borderRadius: 25, backgroundColor: "#F43F5E", alignItems: "center", justifyContent: "center" },
  confirmDangerText: { color: "#FFFFFF", fontWeight: "800", fontSize: 15 },
  confirmCancel: { alignSelf: "stretch", height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", marginTop: 8 },
  confirmCancelText: { color: "#FFFFFF", fontWeight: "700", fontSize: 15 },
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
  fallbackWrap: { flex: 1, backgroundColor: "#05060F", alignItems: "center", justifyContent: "center", paddingHorizontal: 28, gap: 12 },
  fallbackTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "800", textAlign: "center" },
  fallbackCopy: { color: "rgba(255,255,255,0.75)", fontSize: 14, textAlign: "center", lineHeight: 20 },
  fallbackActions: { flexDirection: "row", gap: 12, marginTop: 8 },
  fallbackPrimary: { paddingHorizontal: 22, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  fallbackPrimaryText: { color: "#0B0820", fontWeight: "800", fontSize: 14 },
  fallbackSecondary: { paddingHorizontal: 20, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.14)", alignItems: "center", justifyContent: "center" },
  fallbackSecondaryText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
});
