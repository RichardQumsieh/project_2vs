import React, { useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as DocumentPicker from "expo-document-picker";
import { EncodingType, readAsStringAsync, writeAsStringAsync, cacheDirectory } from "expo-file-system/legacy";
import { createAudioPlayer, RecordingPresets, useAudioRecorder, type AudioPlayer } from "expo-audio";
import { encodeCacheBytes } from "./media-bytes";
import { t } from "./i18n";
import { RotaryKnob } from "./components/RotaryKnob";
import { isImportableAudio } from "./import-stem";
import { processImportTake, waveformPeaks } from "./import-edit-math";
import { decodeWavPcm, isWavBytes } from "./wav-pcm";
import { encodeWav } from "./presence-model";
import { analyzeHumPcm } from "./hum-capture";
import { startStudioTake, stopStudioTake, vocalFileBase64 } from "./studio-mic";
import { presenceApi } from "./presence-api";
import { AudioDecodeHost, type DecodeRequest } from "./audio-decode-host";
import { localCoproduce } from "./music-model";
import { saveSong } from "./studio-library";
import { useColors } from "./theme";

function decodeBase64(raw: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const clean = raw.replace(/[^A-Za-z0-9+/=]/g, "");
  const output: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = alphabet.indexOf(clean[i] ?? "A");
    const b = alphabet.indexOf(clean[i + 1] ?? "A");
    const c = clean[i + 2] === "=" ? -1 : alphabet.indexOf(clean[i + 2] ?? "A");
    const d = clean[i + 3] === "=" ? -1 : alphabet.indexOf(clean[i + 3] ?? "A");
    output.push((a << 2) | (b >> 4));
    if (c >= 0) output.push(((b & 15) << 4) | (c >> 2));
    if (d >= 0) output.push(((c & 3) << 6) | d);
  }
  return new Uint8Array(output);
}

export type ImportSongRequest = {
  notes: string;
  key: string;
  bpm: number;
  uri: string;
  name: string;
  melody: Array<{ midi: number; startBeat: number; durationBeats: number; velocity: number }>;
};

export function StudioImportFlow({
  visible,
  onClose,
  onUseStem,
  onMakeSong,
}: {
  visible: boolean;
  onClose: () => void;
  onUseStem: (uri: string, name: string) => void;
  onMakeSong: (input: ImportSongRequest) => Promise<void>;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const player = React.useRef<AudioPlayer | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [peaks, setPeaks] = useState<number[]>(Array.from({ length: 48 }, () => 0.16));
  const [samples, setSamples] = useState<Float32Array | null>(null);
  const [sampleRate, setSampleRate] = useState(16000);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(1);
  const [gain, setGain] = useState(1);
  const [normalize, setNormalize] = useState(true);
  const [fadeInMs, setFadeInMs] = useState(80);
  const [fadeOutMs, setFadeOutMs] = useState(160);
  const [noiseReduce, setNoiseReduce] = useState(true);
  const [retune, setRetune] = useState(0.45);
  const [keyScale, setKeyScale] = useState("A minor");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [recording, setRecording] = useState(false);
  const [detectedBpm, setDetectedBpm] = useState(84);
  const [decodeRequest, setDecodeRequest] = useState<DecodeRequest | null>(null);
  const [versions, setVersions] = useState<Array<{ uri: string; name: string }>>([]);
  const pendingName = React.useRef("Imported audio");

  function applySamples(next: Float32Array, rate: number) {
    setSamples(next);
    setSampleRate(rate);
    setPeaks(waveformPeaks(next));
    const analyzed = analyzeHumPcm(next, rate);
    setKeyScale(analyzed.key.label);
    setDetectedBpm(analyzed.bpm);
  }

  async function loadUri(nextUri: string, nextName: string) {
    setUri(nextUri);
    setName(nextName);
    setStatus("");
    pendingName.current = nextName;
    try {
      const raw = await readAsStringAsync(nextUri, { encoding: EncodingType.Base64 });
      const bytes = decodeBase64(raw);
      if (isWavBytes(bytes)) {
        const wav = decodeWavPcm(bytes);
        applySamples(wav.samples, wav.sampleRate);
        setDecodeRequest(null);
      } else {
        setSamples(null);
        setStatus(t("studio.decoding"));
        setDecodeRequest({ id: `${nextUri}-${Date.now()}`, base64: raw });
      }
    } catch {
      setStatus(t("studio.importReadFailed"));
    }
  }

  async function pick() {
    const picked = await DocumentPicker.getDocumentAsync({ type: ["audio/*"], copyToCacheDirectory: true, multiple: false });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    if (!isImportableAudio(asset.name ?? asset.uri, asset.mimeType)) return;
    await loadUri(asset.uri, asset.name ?? "Imported audio");
  }

  async function toggleRecord() {
    if (recording) {
      const recorded = await stopStudioTake(recorder);
      setRecording(false);
      if (recorded) await loadUri(recorded, "Studio take");
      return;
    }
    await startStudioTake(recorder);
    setRecording(true);
  }

  function preview() {
    if (!uri) return;
    try { player.current?.pause(); player.current?.remove(); } catch { /* closed */ }
    const next = createAudioPlayer(uri);
    player.current = next;
    next.volume = Math.max(0, Math.min(1, gain));
    try { next.play(); } catch { /* native player may already be released */ }
  }

  async function applyEdits(): Promise<string | null> {
    if (!uri) return null;
    if (!samples) {
      setStatus(t("studio.decodeFailed"));
      return uri;
    }
    const processed = processImportTake({
      samples,
      sampleRate,
      trimStart,
      trimEnd,
      gain,
      normalize,
      fadeInMs,
      fadeOutMs,
      noiseReduce,
      pitchStrength: retune,
      keyScale,
    });
    const wav = encodeWav(processed, sampleRate);
    const path = `${cacheDirectory ?? ""}sophia-edit-${Date.now()}.wav`;
    await writeAsStringAsync(path, encodeCacheBytes(wav), { encoding: EncodingType.Base64 });
    applySamples(processed, sampleRate);
    setUri(path);
    setTrimStart(0);
    setTrimEnd(1);
    const versionName = `${name || "Take"} · edit`;
    setVersions((rows) => [{ uri: path, name: versionName }, ...rows].slice(0, 8));
    return path;
  }

  async function saveVersion(nextUri: string, nextName: string) {
    const local = localCoproduce("en", nextName, null);
    await saveSong({
      title: nextName.slice(0, 80),
      arrangement: local.arrangement,
      vocalUri: nextUri,
    });
    setStatus(t("studio.versionSaved"));
  }

  async function enhance() {
    if (!uri) return;
    setBusy(true);
    try {
      const edited = await applyEdits();
      const audioBase64 = await vocalFileBase64(edited ?? uri);
      const result = await presenceApi.isolateAudio({ audioBase64, filename: name || "take.wav", mimeType: "audio/wav" });
      if (!result.ok || !result.audioBase64) {
        setStatus(result.detail || t("studio.enhanceFailed"));
        return;
      }
      const path = `${cacheDirectory ?? ""}sophia-isolated-${Date.now()}.mp3`;
      await writeAsStringAsync(path, result.audioBase64, { encoding: EncodingType.Base64 });
      const isolatedName = `${name || "Take"} · isolated`;
      setVersions((rows) => [{ uri: path, name: isolatedName }, ...rows].slice(0, 8));
      await loadUri(path, isolatedName);
      setStatus(t("studio.enhanceDone"));
    } catch {
      setStatus(t("studio.enhanceFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function makeSong() {
    if (!uri) return;
    const edited = samples ? await applyEdits() : uri;
    const analyzed = samples ? analyzeHumPcm(samples, sampleRate) : null;
    await onMakeSong({
      notes: `${notes} ${keyScale}`.trim(),
      key: analyzed?.key.label ?? keyScale,
      bpm: analyzed?.bpm ?? detectedBpm,
      uri: edited ?? uri,
      name,
      melody: (analyzed?.notes ?? []).map((note) => ({
        midi: note.midi,
        startBeat: note.startBeat,
        durationBeats: note.durationBeats,
        velocity: note.velocity,
      })),
    });
  }

  if (!visible) return null;
  return (
    <Modal visible animationType="fade" statusBarTranslucent presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}>
        <AudioDecodeHost
          request={decodeRequest}
          onDecoded={(id, next, rate) => {
            if (decodeRequest?.id !== id) return;
            applySamples(next, rate);
            setDecodeRequest(null);
            setStatus("");
          }}
          onError={(id) => {
            if (decodeRequest?.id !== id) return;
            setDecodeRequest(null);
            setStatus(t("studio.decodeFailed"));
          }}
        />
        <View style={styles.header}>
          <Pressable onPress={onClose}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.close")}</Text></Pressable>
          <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("studio.importTitle")}</Text>
          <View />
        </View>
        <ScrollView contentContainerStyle={styles.body}>
          <View style={styles.row}>
            <Pressable onPress={() => void pick()} style={[styles.btn, { backgroundColor: colors.purple }]}><Text style={styles.btnText}>{t("studio.importFile")}</Text></Pressable>
            <Pressable onPress={() => void toggleRecord()} style={[styles.btn, { borderColor: colors.line, borderWidth: 1 }]}>
              <Text style={{ color: colors.ink, fontWeight: "800" }}>{recording ? t("ambient.stopRecord") : t("studio.recordTake")}</Text>
            </Pressable>
          </View>
          {!uri ? <Text style={{ color: colors.muted }}>{t("studio.importEmpty")}</Text> : (
            <>
              <Text style={{ color: colors.ink, fontWeight: "800" }}>{name}</Text>
              <View style={styles.wave}>
                {peaks.map((level, index) => (
                  <View key={index} style={{ flex: 1, height: 10 + level * 42, borderRadius: 2, backgroundColor: colors.purple, opacity: 0.35 + level * 0.65 }} />
                ))}
              </View>
              <RotaryKnob label={t("studio.trimStart")} value={trimStart} min={0} max={0.9} defaultValue={0} onChange={setTrimStart} />
              <RotaryKnob label={t("studio.trimEnd")} value={trimEnd} min={0.1} max={1} defaultValue={1} onChange={setTrimEnd} />
              <RotaryKnob label={t("studio.gain")} value={gain} min={0.2} max={2.4} defaultValue={1} onChange={setGain} />
              <RotaryKnob label={t("studio.fadeIn")} value={fadeInMs} min={0} max={800} defaultValue={80} onChange={setFadeInMs} format={(value) => `${Math.round(value)}ms`} />
              <RotaryKnob label={t("studio.fadeOut")} value={fadeOutMs} min={0} max={1200} defaultValue={160} onChange={setFadeOutMs} format={(value) => `${Math.round(value)}ms`} />
              <RotaryKnob label={t("studio.pitchStrength")} value={retune} min={0} max={1} defaultValue={0.45} onChange={setRetune} />
              <TextInput value={keyScale} onChangeText={setKeyScale} placeholder={t("ambient.keyScale")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line }]} />
              <View style={styles.row}>
                <Pressable onPress={() => setNormalize((value) => !value)} style={[styles.chip, { borderColor: normalize ? colors.purple : colors.line }]}><Text style={{ color: colors.ink }}>{t("studio.normalize")}</Text></Pressable>
                <Pressable onPress={() => setNoiseReduce((value) => !value)} style={[styles.chip, { borderColor: noiseReduce ? colors.purple : colors.line }]}><Text style={{ color: colors.ink }}>{t("studio.noiseReduce")}</Text></Pressable>
              </View>
              <TextInput value={notes} onChangeText={setNotes} placeholder={t("studio.takeNotes")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, minHeight: 72 }]} />
              <View style={styles.row}>
                <Pressable onPress={preview} style={[styles.chip, { borderColor: colors.line }]}><Text style={{ color: colors.ink }}>{t("ambient.playTake")}</Text></Pressable>
                <Pressable onPress={() => void applyEdits()} style={[styles.chip, { borderColor: colors.line }]}><Text style={{ color: colors.ink }}>{t("studio.applyEdits")}</Text></Pressable>
                <Pressable onPress={() => uri && void saveVersion(uri, name || "Take")} style={[styles.chip, { borderColor: colors.line }]}><Text style={{ color: colors.ink }}>{t("studio.saveVersion")}</Text></Pressable>
              </View>
              <Pressable disabled={busy} onPress={() => void enhance()} style={[styles.btn, { backgroundColor: colors.purple }]}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>{t("studio.enhance")}</Text>}
              </Pressable>
              <Pressable onPress={() => uri && onUseStem(uri, name)} style={[styles.chip, { borderColor: colors.purple, alignSelf: "flex-start" }]}>
                <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.useStem")}</Text>
              </Pressable>
              <Pressable onPress={() => void makeSong()} style={[styles.btn, { borderColor: colors.purple, borderWidth: 1 }]}>
                <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.makeSong")}</Text>
              </Pressable>
              {versions.length ? <Text style={{ color: colors.muted, fontWeight: "700" }}>{t("studio.versions")}</Text> : null}
              {versions.map((version) => (
                <Pressable key={version.uri} onPress={() => void loadUri(version.uri, version.name)} style={[styles.chip, { borderColor: colors.line }]}>
                  <Text style={{ color: colors.ink }}>{version.name}</Text>
                </Pressable>
              ))}
              {status ? <Text style={{ color: colors.muted }}>{status}</Text> : null}
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 8 },
  body: { padding: 16, gap: 12 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  btn: { minHeight: 44, borderRadius: 14, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  btnText: { color: "#fff", fontWeight: "800" },
  wave: { height: 64, flexDirection: "row", alignItems: "flex-end", gap: 2 },
  input: { borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12, paddingVertical: 8 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
});
