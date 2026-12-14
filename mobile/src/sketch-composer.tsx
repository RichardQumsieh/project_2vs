import { Ionicons } from "@expo/vector-icons";
import React, { useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Svg, { Polyline, Rect } from "react-native-svg";
import { captureRef } from "react-native-view-shot";
import { sketchFallbackApp } from "../../frontend/lib/studio/sketch-scenes";
import { api } from "./api";
import { studioStore } from "./studio-fs-native";
import { nativeStudioSharePlaintext } from "./studio-transfer-native";
import { useViewerChrome } from "./viewer-chrome";

type Stroke = { color: string; width: number; points: string };

const COLORS = ["#111827", "#2563EB", "#16A34A", "#DC2626", "#F59E0B", "#7C3AED", "#EC4899", "#FFFFFF"];
const BRUSHES = [3, 7, 14];
const IDEAS = ["Make it 3D and rotatable", "A spinning globe", "Floating and glowing", "Animate it like it's alive"];

/**
 * Sketch to 3D: draw with a finger, describe it, and Sophia turns it into a live three.js scene that
 * is shared in the chat end-to-end encrypted (like any Studio app). Everyone can spin and zoom it.
 */
export function SketchComposer({ open, conversationId, onClose, onSend }: { open: boolean; conversationId: string; onClose: () => void; onSend: (plaintext: string) => Promise<unknown> | void }) {
  const chrome = useViewerChrome();
  const { width: screenWidth } = useWindowDimensions();
  const size = Math.min(screenWidth - 24, 520);
  const canvasRef = useRef<unknown>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [color, setColor] = useState(COLORS[0]!);
  const [brush, setBrush] = useState(BRUSHES[1]!);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [describeOnly, setDescribeOnly] = useState(false);
  const pointsRef = useRef<string[]>([]);

  const draw = Gesture.Pan().runOnJS(true).minDistance(0).maxPointers(1)
    .onBegin((event) => {
      pointsRef.current = [event.x.toFixed(1) + "," + event.y.toFixed(1)];
      setDraft({ color, width: brush, points: pointsRef.current.join(" ") });
    })
    .onUpdate((event) => {
      pointsRef.current.push(event.x.toFixed(1) + "," + event.y.toFixed(1));
      setDraft({ color, width: brush, points: pointsRef.current.join(" ") });
    })
    .onFinalize(() => {
      const points = pointsRef.current;
      pointsRef.current = [];
      setDraft(null);
      if (points.length === 1) points.push(points[0]!);
      if (points.length) setStrokes((list) => [...list, { color, width: brush, points: points.join(" ") }]);
    });

  function reset() { setStrokes([]); setDraft(null); setPrompt(""); setDescribeOnly(false); }
  function close() { if (!busy) onClose(); }

  async function make() {
    const useSketch = strokes.length > 0 && !describeOnly;
    if (!useSketch && !prompt.trim()) { Alert.alert("Draw or describe it", "Sketch your idea on the canvas, or tap \u201cDescribe it instead\u201d and write what Sophia should make."); return; }
    setBusy(true);
    try {
      let image: string | undefined;
      if (useSketch) {
        const base64 = await (captureRef as (target: unknown, options: Record<string, unknown>) => Promise<string>)(canvasRef.current, { format: "jpg", quality: 0.75, result: "base64", width: 512, height: 512 });
        image = "data:image/jpeg;base64," + base64.replace(/\s+/g, "");
      }
      const ask = prompt.trim() || IDEAS[0]!;
      let made: { name: string; emoji: string; description: string; reply: string; files: Record<string, string>; fromModel: boolean; notice: string | null };
      try {
        const result = await api.studioSketch3d(image ? { prompt: ask, image } : { prompt: ask });
        // Warnings are never shown as alerts: the scene is sent either way, so the chat card is the confirmation.
        made = { name: result.name, emoji: result.emoji, description: result.description, reply: result.reply, files: result.edit.files ?? {}, fromModel: result.source === "model", notice: null };
      } catch {
        // No connection or the server is down: build the scene on the phone so the sketch never just fails.
        if (!image) throw new Error("Sophia couldn't be reached. Check your connection and try again.");
        const local = sketchFallbackApp(ask, image);
        made = { name: local.name, emoji: local.emoji, description: local.description, reply: "Here's your sketch in 3D.", files: local.files, fromModel: false, notice: null };
      }
      if (!made.files["index.html"]) throw new Error("Sophia returned an empty scene.");
      const { meta } = await studioStore.createApp({ name: made.name, emoji: made.emoji, description: made.description, files: made.files, prompt: "Sketch: " + ask, reply: made.reply, origin: made.fromModel ? "sophia" : "template", firstMessage: "✏️ Sketch → 3D: " + ask });
      const plaintext = await nativeStudioSharePlaintext(conversationId, { id: meta.id, name: meta.name, emoji: meta.emoji, description: meta.description, version: meta.version, files: made.files });
      await onSend(plaintext);
      reset();
      onClose();
    } catch (cause) {
      Alert.alert("Couldn't make the 3D scene", cause instanceof Error ? cause.message : "Try again.");
    } finally {
      setBusy(false);
    }
  }

  const visible = draft ? [...strokes, draft] : strokes;
  return <Modal visible={open} animationType="slide" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={close}>
      <GestureHandlerRootView style={{ flex: 1 }}>
    <KeyboardAvoidingView behavior="padding" style={[styles.root, { paddingTop: chrome.paddingTop, paddingBottom: chrome.paddingBottom }]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close sketch" onPress={close} style={styles.headerBtn}><Ionicons name="close" size={24} color="#E8ECF5" /></Pressable>
        <Text style={styles.title}>Sketch → 3D</Text>
        <View style={styles.headerBtn} />
      </View>
      <View style={styles.modes}>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: !describeOnly }} onPress={() => setDescribeOnly(false)} style={[styles.mode, !describeOnly && styles.modeOn]}><Ionicons name="brush-outline" size={16} color="#FFFFFF" /><Text style={styles.modeText}>Draw a sketch</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Describe it instead" accessibilityState={{ selected: describeOnly }} onPress={() => setDescribeOnly(true)} style={[styles.mode, describeOnly && styles.modeOn]}><Ionicons name="chatbox-ellipses-outline" size={16} color="#FFFFFF" /><Text style={styles.modeText}>Describe it instead</Text></Pressable>
        </View>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" scrollEnabled={!draft}>
        {!describeOnly ? <>
        <GestureDetector gesture={draw}>
          <View ref={(node) => { canvasRef.current = node; }} collapsable={false} style={[styles.canvas, { width: size, height: size }]} accessibilityLabel="Sketch canvas. Draw with one finger.">
            <Svg width={size} height={size}>
              <Rect x={0} y={0} width={size} height={size} fill="#FFFFFF" />
              {visible.map((stroke, index) => <Polyline key={index} points={stroke.points} fill="none" stroke={stroke.color} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" />)}
            </Svg>
            {!visible.length ? <Text style={styles.placeholder} pointerEvents="none">Draw your idea here ✏️{"\n"}a globe, a rocket, a creature…</Text> : null}
          </View>
        </GestureDetector>
        <View style={styles.row}>
          {COLORS.map((item) => <Pressable key={item} accessibilityRole="button" accessibilityLabel={item === "#FFFFFF" ? "Eraser" : "Color " + item} onPress={() => setColor(item)} style={[styles.swatch, { backgroundColor: item }, color === item && styles.swatchOn]}>{item === "#FFFFFF" ? <Ionicons name="remove-circle-outline" size={16} color="#6B7280" /> : null}</Pressable>)}
        </View>
        <View style={styles.row}>
          {BRUSHES.map((item) => <Pressable key={item} accessibilityRole="button" accessibilityLabel={"Brush size " + item} onPress={() => setBrush(item)} style={[styles.chip, brush === item && styles.chipOn]}><View style={{ width: item + 2, height: item + 2, borderRadius: 20, backgroundColor: "#E8ECF5" }} /></Pressable>)}
          <Pressable accessibilityRole="button" accessibilityLabel="Undo" disabled={!strokes.length} onPress={() => setStrokes((list) => list.slice(0, -1))} style={[styles.chip, !strokes.length && styles.dim]}><Ionicons name="arrow-undo" size={18} color="#E8ECF5" /></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Clear sketch" disabled={!strokes.length} onPress={() => setStrokes([])} style={[styles.chip, !strokes.length && styles.dim]}><Ionicons name="trash-outline" size={18} color="#E8ECF5" /></Pressable>
        </View>
        </> : <View style={[styles.describeCard, { width: size }]}>
          <Ionicons name="sparkles" size={30} color="#A78BFA" />
          <Text style={styles.describeTitle}>No sketch needed</Text>
          <Text style={styles.describeText}>Just describe what you want, like “Cinderella in a blue ball gown” or “a realistic basketball on a wooden court”. Sophia builds it in realistic 3D.</Text>
        </View>}
        <TextInput value={prompt} onChangeText={(value) => setPrompt(value.slice(0, 500))} placeholder={describeOnly || !strokes.length ? "Describe it, e.g. Cinderella in a blue ball gown" : "What should Sophia do? e.g. make it 3d and rotatable"} placeholderTextColor="#7C8499" style={styles.input} multiline accessibilityLabel="Prompt for Sophia" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {IDEAS.map((idea) => <Pressable key={idea} accessibilityRole="button" onPress={() => setPrompt(idea)} style={styles.idea}><Text style={styles.ideaText}>{idea}</Text></Pressable>)}
        </ScrollView>
        <Pressable accessibilityRole="button" accessibilityLabel="Make it 3D and send" disabled={busy} onPress={() => void make()} style={[styles.go, busy && styles.dim]}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Ionicons name="cube" size={18} color="#FFFFFF" />}
          <Text style={styles.goText}>{busy ? "Sophia is sculpting your 3D scene…" : "Make it 3D & send"}</Text>
        </Pressable>
        <Text style={styles.hint}>The sketch goes to Sophia to build the scene, then it's shared end-to-end encrypted. Everyone can spin it with a finger and pinch to zoom. It's also saved in your Studio.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
    </GestureHandlerRootView>
    </Modal>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0B0D12" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 8, paddingBottom: 6 },
  headerBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { color: "#F4F6FB", fontSize: 18, fontWeight: "800" },
  body: { alignItems: "center", gap: 12, paddingHorizontal: 12, paddingBottom: 24 },
  canvas: { borderRadius: 18, overflow: "hidden", backgroundColor: "#FFFFFF" },
  placeholder: { position: "absolute", left: 0, right: 0, top: "42%", textAlign: "center", color: "#9CA3AF", fontSize: 15, lineHeight: 22 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" },
  swatch: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderColor: "#2A2F3C", alignItems: "center", justifyContent: "center" },
  swatchOn: { borderColor: "#A78BFA", transform: [{ scale: 1.15 }] },
  chip: { minWidth: 44, height: 40, borderRadius: 12, backgroundColor: "#1C2130", alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  chipOn: { backgroundColor: "#4C1D95" },
  dim: { opacity: 0.45 },
  input: { alignSelf: "stretch", minHeight: 52, maxHeight: 120, borderRadius: 14, backgroundColor: "#151925", color: "#F4F6FB", paddingHorizontal: 14, paddingVertical: 10, fontSize: 15 },
  idea: { borderRadius: 14, borderWidth: 1, borderColor: "#3B3F52", paddingHorizontal: 12, paddingVertical: 8 },
  ideaText: { color: "#C9CEDB", fontSize: 13 },
  go: { alignSelf: "stretch", minHeight: 52, borderRadius: 16, backgroundColor: "#7C3AED", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  goText: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  modes: { flexDirection: "row", gap: 8, justifyContent: "center", paddingHorizontal: 12, paddingBottom: 8 },
  mode: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: "#1C2130" },
  modeOn: { backgroundColor: "#6D28D9" },
  modeText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  describeCard: { minHeight: 220, borderRadius: 18, backgroundColor: "#151925", alignItems: "center", justifyContent: "center", padding: 24, gap: 10 },
  describeTitle: { color: "#F4F6FB", fontSize: 18, fontWeight: "800" },
  describeText: { color: "#A7AEC0", fontSize: 14, textAlign: "center", lineHeight: 20 },
  hint: { color: "#8790A5", fontSize: 12, textAlign: "center", lineHeight: 17 },
});
