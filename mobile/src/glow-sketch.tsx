import { Ionicons } from "@expo/vector-icons";
import React, { useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Svg, { Polyline, Rect } from "react-native-svg";
import { captureRef } from "react-native-view-shot";
import { useViewerChrome } from "./viewer-chrome";
import { t } from "./i18n";

type Stroke = { color: string; width: number; points: string };

// Same finger-drawing model as the chat sketch composer and photo editor (Gesture pan + SVG polylines),
// with neon inks that pop on the Glow backgrounds.
const INKS = ["#FFFFFF", "#FF2D95", "#22D3EE", "#A855F7", "#FDE047", "#34D399", "#FB923C", "#111827"];
const BRUSHES = [4, 9, 18];
const PAPERS = ["#0B0820", "#FFFFFF", "#12002B"];

/** Draw a Glow with a finger, then flatten it to a PNG for upload. */
export function GlowSketchPad({ visible, onCancel, onUse }: { visible: boolean; onCancel: () => void; onUse: (uri: string, width: number, height: number) => void }) {
  const chrome = useViewerChrome();
  const { width, height } = useWindowDimensions();
  const size = { width: width - 24, height: Math.min(height * 0.62, (width - 24) * 1.5) };
  const canvasRef = useRef<React.ComponentRef<typeof View>>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [ink, setInk] = useState(INKS[1]!);
  const [brush, setBrush] = useState(BRUSHES[1]!);
  const [paper, setPaper] = useState(PAPERS[0]!);
  const [busy, setBusy] = useState(false);
  const points = useRef<string[]>([]);

  const draw = Gesture.Pan().runOnJS(true).minDistance(0).maxPointers(1)
    .onBegin((event) => {
      points.current = [event.x.toFixed(1) + "," + event.y.toFixed(1)];
      setDraft({ color: ink, width: brush, points: points.current.join(" ") });
    })
    .onUpdate((event) => {
      points.current.push(event.x.toFixed(1) + "," + event.y.toFixed(1));
      setDraft({ color: ink, width: brush, points: points.current.join(" ") });
    })
    .onFinalize(() => {
      const list = points.current;
      points.current = [];
      setDraft(null);
      if (list.length === 1) list.push(list[0]!);
      if (list.length) setStrokes((current) => [...current, { color: ink, width: brush, points: list.join(" ") }]);
    });

  async function use() {
    if (!canvasRef.current || !strokes.length) return;
    setBusy(true);
    try {
      const uri = await (captureRef as (target: unknown, options: { format: "png"; quality: number; result: "tmpfile" }) => Promise<string>)(canvasRef.current, { format: "png", quality: 1, result: "tmpfile" });
      onUse(uri, Math.round(size.width), Math.round(size.height));
      setStrokes([]);
    } finally {
      setBusy(false);
    }
  }

  return <Modal visible={visible} animationType="fade" presentationStyle="overFullScreen" transparent statusBarTranslucent onRequestClose={onCancel}>
    <GestureHandlerRootView style={styles.root}>
      <View style={[styles.top, { paddingTop: chrome.paddingTop + 8 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("glows.close")} onPress={onCancel} style={styles.round}><Ionicons name="close" size={22} color="#FFFFFF" /></Pressable>
        <Text style={styles.title}>{t("glows.sketchTitle")}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("glows.sketchUndo")} onPress={() => setStrokes((current) => current.slice(0, -1))} style={styles.round}><Ionicons name="arrow-undo" size={20} color="#FFFFFF" /></Pressable>
      </View>
      <GestureDetector gesture={draw}>
        <View ref={canvasRef} collapsable={false} style={[styles.canvas, size, { backgroundColor: paper }]}>
          <Svg width={size.width} height={size.height}>
            <Rect x="0" y="0" width={size.width} height={size.height} fill={paper} />
            {[...strokes, ...(draft ? [draft] : [])].map((stroke, index) => <Polyline key={index} points={stroke.points} fill="none" stroke={stroke.color} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" />)}
          </Svg>
        </View>
      </GestureDetector>
      <View style={styles.tools}>
        <View style={styles.row}>{INKS.map((color) => <Pressable key={color} accessibilityRole="button" accessibilityLabel={color} onPress={() => setInk(color)} style={[styles.ink, { backgroundColor: color }, ink === color && styles.inkOn]} />)}</View>
        <View style={styles.row}>
          {BRUSHES.map((value) => <Pressable key={value} accessibilityRole="button" accessibilityLabel={String(value)} onPress={() => setBrush(value)} style={[styles.brush, brush === value && styles.brushOn]}><View style={{ width: value + 4, height: value + 4, borderRadius: 99, backgroundColor: "#FFFFFF" }} /></Pressable>)}
          {PAPERS.map((value) => <Pressable key={value} accessibilityRole="button" accessibilityLabel={value} onPress={() => setPaper(value)} style={[styles.paper, { backgroundColor: value }, paper === value && styles.inkOn]} />)}
          <Pressable accessibilityRole="button" onPress={() => setStrokes([])} style={styles.textButton}><Text style={styles.textButtonLabel}>{t("glows.sketchClear")}</Text></Pressable>
        </View>
        <Pressable accessibilityRole="button" disabled={!strokes.length || busy} onPress={() => void use()} style={[styles.use, (!strokes.length || busy) && { opacity: 0.5 }]}>
          {busy ? <ActivityIndicator color="#0B0820" /> : <Text style={styles.useText}>{t("glows.sketchUse")}</Text>}
        </Pressable>
      </View>
    </GestureHandlerRootView>
  </Modal>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "rgba(5,4,16,0.97)", alignItems: "center" },
  top: { width: "100%", flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingBottom: 10 },
  title: { color: "#FFFFFF", fontSize: 17, fontWeight: "700" },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.12)" },
  canvas: { borderRadius: 24, overflow: "hidden" },
  tools: { width: "100%", paddingHorizontal: 16, paddingTop: 14, gap: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap", justifyContent: "center" },
  ink: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: "rgba(255,255,255,0.25)" },
  inkOn: { borderColor: "#FFFFFF", transform: [{ scale: 1.12 }] },
  brush: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)" },
  brushOn: { backgroundColor: "rgba(255,255,255,0.24)" },
  paper: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: "rgba(255,255,255,0.3)" },
  textButton: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.1)" },
  textButtonLabel: { color: "#FFFFFF", fontWeight: "600" },
  use: { alignSelf: "center", minWidth: 180, alignItems: "center", paddingVertical: 13, borderRadius: 999, backgroundColor: "#FFFFFF" },
  useText: { color: "#0B0820", fontWeight: "800", fontSize: 15 },
});
