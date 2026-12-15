import { Ionicons } from "@expo/vector-icons";
import * as ImageManipulator from "expo-image-manipulator";
import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Svg, { Polyline } from "react-native-svg";
import { captureRef } from "react-native-view-shot";
import { getPhotoEditorDimensions } from "../../frontend/lib/photo-editor-utils";
import { readUriBytes } from "./media-io";
import { centeredCrop, rotatedSize, type CropAspect } from "./photo-edit-math";
import type { NativeMediaAsset } from "./prepare-chat-media";
import { useViewerChrome } from "./viewer-chrome";
import { CAPTION_START, captionTransformStyle, initialCaption, panCaption, pinchCaption, rotateCaption, type CaptionTransform } from "./caption-transform";
import { t } from "./i18n";

type Stroke = { color: string; width: number; points: string };

const COLORS = ["#ff5d9e", "#ffffff", "#111827", "#f5c16c", "#7c5cbf"];
const CROPS: { id: CropAspect; label: string }[] = [
  { id: "original", label: t("photoEditor.original") },
  { id: "square", label: t("photoEditor.square") },
  { id: "fourFive", label: "4:5" },
  { id: "wide", label: "16:9" },
];

type Props = {
  asset: NativeMediaAsset;
  onCancel: () => void;
  onSave: (asset: NativeMediaAsset, overlayCaption: string) => void;
};

export function NativePhotoEditor({ asset, onCancel, onSave }: Props) {
  const previewRef = useRef<unknown>(null);
  const [uri, setUri] = useState(asset.uri);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rotation, setRotation] = useState(0);
  const [crop, setCrop] = useState<CropAspect>("original");
  const [color, setColor] = useState(COLORS[0]);
  const [brush, setBrush] = useState(8);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [draftStroke, setDraftStroke] = useState<Stroke | null>(null);
  const [caption, setCaption] = useState("");
  const [mode, setMode] = useState<"draw" | "text">("draw");
  const [captionT, setCaptionT] = useState<CaptionTransform>(CAPTION_START);
  const [captionColor, setCaptionColor] = useState("#FFFFFF");
  const [frame, setFrame] = useState({ width: 320, height: 420 });
  const captionStart = useRef<CaptionTransform>(CAPTION_START);
  const placed = useRef(false);

  function onCaptionChange(value: string) {
    const next = value.slice(0, 140);
    if (next.trim() && !placed.current) { placed.current = true; setCaptionT(initialCaption(frame)); setMode("text"); }
    setCaption(next);
  }

  // Text sticker: drag with one finger, pinch to resize, twist with two fingers to rotate.
  const moveText = Gesture.Pan().runOnJS(true).enabled(mode === "text").averageTouches(true)
    .onBegin(() => { captionStart.current = captionT; })
    .onUpdate((event) => setCaptionT((current) => ({ ...panCaption(captionStart.current, event.translationX, event.translationY, frame), scale: current.scale, rotation: current.rotation })));
  const scaleText = Gesture.Pinch().runOnJS(true).enabled(mode === "text")
    .onBegin(() => { captionStart.current = captionT; })
    .onUpdate((event) => setCaptionT((current) => ({ ...current, scale: pinchCaption(captionStart.current, event.scale).scale })));
  const turnText = Gesture.Rotation().runOnJS(true).enabled(mode === "text")
    .onBegin(() => { captionStart.current = captionT; })
    .onUpdate((event) => setCaptionT((current) => ({ ...current, rotation: rotateCaption(captionStart.current, event.rotation).rotation })));
  const textGesture = Gesture.Simultaneous(moveText, scaleText, turnText);

  async function applyFrame(nextRotation: number, nextCrop: CropAspect) {
    setBusy(true);
    setError("");
    try {
      const sourceWidth = asset.width ?? 1280;
      const sourceHeight = asset.height ?? 1280;
      const oriented = rotatedSize(sourceWidth, sourceHeight, nextRotation);
      const actions: ImageManipulator.Action[] = [];
      if (nextRotation % 360 !== 0) actions.push({ rotate: ((nextRotation % 360) + 360) % 360 });
      const frame = centeredCrop(oriented.width, oriented.height, nextCrop);
      if (frame) actions.push({ crop: frame });
      const dims = getPhotoEditorDimensions(frame?.width ?? oriented.width, frame?.height ?? oriented.height);
      actions.push({ resize: { width: dims.width } });
      const result = await ImageManipulator.manipulateAsync(asset.uri, actions, {
        compress: 0.9,
        format: ImageManipulator.SaveFormat.JPEG,
      });
      setUri(result.uri);
      setRotation(nextRotation);
      setCrop(nextCrop);
      setStrokes([]);
      setDraftStroke(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("photoEditor.couldNotEditThis"));
    } finally {
      setBusy(false);
    }
  }

  function appendPoint(x: number, y: number, start: boolean) {
    const point = `${Math.round(x)},${Math.round(y)}`;
    if (start) {
      setDraftStroke({ color, width: brush, points: point });
      return;
    }
    setDraftStroke((current) => current ? { ...current, points: `${current.points} ${point}` } : current);
  }

  const draw = Gesture.Pan()
    .runOnJS(true)
    .enabled(mode === "draw")
    .minDistance(0)
    .onBegin((event) => appendPoint(event.x, event.y, true))
    .onUpdate((event) => appendPoint(event.x, event.y, false))
    .onFinalize(() => {
      setDraftStroke((current) => {
        if (current) setStrokes((strokes) => [...strokes, current]);
        return null;
      });
    });

  async function save() {
    setBusy(true);
    setError("");
    try {
      let savedUri = uri;
      if (previewRef.current && (strokes.length > 0 || caption.trim() || draftStroke)) {
        try {
          // Hide the dashed "editing" outline around the caption before flattening.
          setMode("draw");
          await new Promise((resolve) => setTimeout(resolve, 80));
          savedUri = await (captureRef as (target: unknown, options: { format: "jpg"; quality: number; result: "tmpfile" }) => Promise<string>)(previewRef.current, { format: "jpg", quality: 0.85, result: "tmpfile" });
        } catch {
          savedUri = uri;
        }
      }
      const bytes = await readUriBytes(savedUri);
      onSave({
        uri: savedUri,
        bytes,
        mime: "image/jpeg",
        fileName: asset.fileName?.replace(/\.\w+$/, ".jpg") || "photo.jpg",
        width: asset.width,
        height: asset.height,
      }, caption.trim());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("photoEditor.couldNotSaveThe"));
      setBusy(false);
    }
  }

  const visible = draftStroke ? [...strokes, draftStroke] : strokes;
  const chrome = useViewerChrome();
  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={onCancel}>
      <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardAvoidingView behavior="padding" style={[styles.root, { paddingBottom: chrome.paddingBottom }]} keyboardVerticalOffset={8}>
        <View style={[styles.header, { paddingTop: chrome.paddingTop }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("photoEditor.cancelPhotoEdit")} onPress={onCancel} style={styles.headerBtn}>
            <Text style={styles.headerBtnText}>{t("app.cancel")}</Text>
          </Pressable>
          <Text style={styles.title}>{t("mediaComposer.editPhoto")}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t("photoEditor.savePhoto")} disabled={busy} onPress={() => void save()} style={styles.headerBtn}>
            {busy ? <ActivityIndicator color="#C4B5FD" /> : <Text style={[styles.headerBtnText, styles.save]}>{t("contactQrUi.save")}</Text>}
          </Pressable>
        </View>
        <View ref={(node) => { previewRef.current = node; }} collapsable={false} style={styles.previewWrap} onLayout={(event) => setFrame({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}>
          <Image source={{ uri }} style={styles.preview} resizeMode="contain" accessibilityLabel={t("photoEditor.photoPreview")} />
          <GestureDetector gesture={draw}>
            <View style={styles.drawLayer} pointerEvents={mode === "draw" ? "auto" : "none"} accessibilityLabel={t("photoEditor.drawOnPhoto")}>
              <Svg style={StyleSheet.absoluteFill as never}>
                {visible.map((stroke, index) => (
                  <Polyline
                    key={`${index}-${stroke.points.length}`}
                    points={stroke.points}
                    fill="none"
                    stroke={stroke.color}
                    strokeWidth={stroke.width}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}
              </Svg>
            </View>
          </GestureDetector>
          {caption.trim() ? <View style={styles.captionLayer} pointerEvents={mode === "text" ? "box-none" : "none"}>
            <GestureDetector gesture={textGesture}>
              <View collapsable={false} style={[styles.captionBox, { transform: captionTransformStyle(captionT) }, mode === "text" && styles.captionBoxActive]} accessibilityLabel={t("photoEditor.captionDragToMove")}>
                <Text style={[styles.overlayCaption, { color: captionColor }]}>{caption}</Text>
              </View>
            </GestureDetector>
          </View> : null}
        </View>
        <View style={styles.tools}>
          {CROPS.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityState={{ selected: crop === item.id }}
              accessibilityLabel={`Crop ${item.label}`}
              disabled={busy}
              onPress={() => void applyFrame(rotation, item.id)}
              style={[styles.chip, crop === item.id && styles.chipOn]}
            >
              <Text style={styles.chipText}>{item.label}</Text>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" accessibilityLabel={t("photoEditor.rotatePhoto")} disabled={busy} onPress={() => void applyFrame(rotation + 90, crop)} style={styles.chip}>
            <Ionicons name="refresh" size={16} color="#E8ECF5" />
            <Text style={styles.chipText}>{t("photoEditor.rotate")}</Text>
          </Pressable>
        </View>
        <View style={styles.tools}>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: mode === "draw" }} accessibilityLabel={t("photoEditor.drawMode")} onPress={() => setMode("draw")} style={[styles.chip, mode === "draw" && styles.chipOn]}>
            <Ionicons name="brush" size={15} color="#E8ECF5" /><Text style={styles.chipText}>{t("photoEditor.draw")}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: mode === "text" }} accessibilityLabel={t("photoEditor.moveTextMode")} onPress={() => setMode("text")} style={[styles.chip, mode === "text" && styles.chipOn]}>
            <Ionicons name="text" size={15} color="#E8ECF5" /><Text style={styles.chipText}>{t("photoEditor.moveText")}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t("photoEditor.undoLastStroke")} disabled={strokes.length === 0} onPress={() => setStrokes((list) => list.slice(0, -1))} style={[styles.chip, strokes.length === 0 && { opacity: 0.4 }]}>
            <Ionicons name="arrow-undo" size={15} color="#E8ECF5" /><Text style={styles.chipText}>{t("photoEditor.undo")}</Text>
          </Pressable>
        </View>
        <View style={styles.tools}>
          {COLORS.map((item) => (
            <Pressable key={item} accessibilityRole="button" accessibilityLabel={(mode === "text" ? t("photoEditor.textColor") : t("photoEditor.paintColor")) + item} onPress={() => (mode === "text" ? setCaptionColor(item) : setColor(item))} style={[styles.swatch, { backgroundColor: item }, (mode === "text" ? captionColor : color) === item && styles.swatchOn]} />
          ))}
          <Pressable accessibilityRole="button" accessibilityLabel={t("photoEditor.smallerBrush")} onPress={() => setBrush((size) => Math.max(3, size - 4))} style={styles.chip}>
            <Text style={styles.chipText}>{t("photoEditor.thin")}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t("photoEditor.largerBrush")} onPress={() => setBrush((size) => Math.min(28, size + 4))} style={styles.chip}>
            <Text style={styles.chipText}>{t("photoEditor.thick")}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t("photoEditor.clearDrawing")} onPress={() => { setStrokes([]); setDraftStroke(null); }} style={styles.chip}>
            <Text style={styles.chipText}>{t("dateTimePicker.clear")}</Text>
          </Pressable>
        </View>
        <TextInput
          value={caption}
          onChangeText={onCaptionChange}
          placeholder={t("photoEditor.addACaptionOn")}
          placeholderTextColor="#8E95A8"
          style={styles.caption}
          accessibilityLabel={t("photoEditor.photoCaption")}
          maxLength={140}
        />
        <Text style={styles.hint}>{mode === "draw" ? t("photoEditor.drawWithYourFinger") : t("photoEditor.dragTheCaptionPinch")}{" "}{t("photoEditor.rotateAndCropReset")}</Text>
        {!!error && <Text style={styles.error}>{error}</Text>}
      </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0B0D12" },
  header: { paddingTop: 54, paddingHorizontal: 16, paddingBottom: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerBtn: { minWidth: 64, minHeight: 36, justifyContent: "center" },
  headerBtnText: { color: "#D7DCE8", fontSize: 16 },
  save: { color: "#C4B5FD", fontWeight: "700", textAlign: "right" },
  title: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  previewWrap: { flex: 1, marginHorizontal: 12, borderRadius: 18, overflow: "hidden", backgroundColor: "#151821" },
  preview: { width: "100%", height: "100%" },
  drawLayer: { ...StyleSheet.absoluteFill },
  captionLayer: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  captionBox: { maxWidth: "90%", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, borderWidth: 1, borderColor: "transparent" },
  captionBoxActive: { borderColor: "rgba(255,255,255,0.55)", borderStyle: "dashed" },
  overlayCaption: {
    textAlign: "center",
    color: "#FFFFFF",
    fontSize: 22,
    fontWeight: "700",
    textShadowColor: "rgba(0,0,0,0.8)",
    textShadowRadius: 6,
  },
  tools: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, paddingHorizontal: 12, paddingTop: 10 },
  chip: { minHeight: 36, paddingHorizontal: 10, borderRadius: 12, backgroundColor: "#1C2130", flexDirection: "row", alignItems: "center", gap: 6 },
  chipOn: { backgroundColor: "#3A2C63" },
  chipText: { color: "#E8ECF5", fontSize: 12, fontWeight: "600" },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: "#2A3142" },
  swatchOn: { borderColor: "#FFFFFF", borderWidth: 2 },
  caption: { marginHorizontal: 16, marginTop: 10, minHeight: 42, borderRadius: 12, paddingHorizontal: 12, color: "#FFFFFF", backgroundColor: "#1C2130" },
  hint: { color: "#8E95A8", fontSize: 11, textAlign: "center", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  error: { color: "#F5A8A8", textAlign: "center", paddingBottom: 12, paddingHorizontal: 16 },
});
