import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { EncodingType, readAsStringAsync, writeAsStringAsync, cacheDirectory, copyAsync } from "expo-file-system/legacy";
import { createAudioPlayer, RecordingPresets, useAudioRecorder, type AudioPlayer } from "expo-audio";
import { encodeCacheBytes } from "./media-bytes";
import { t } from "./i18n";
import { RotaryKnob } from "./components/RotaryKnob";
import { isImportableAudio } from "./import-stem";
import { processImportTake, waveformPeaks } from "./import-edit-math";
import { decodeWavPcm, isWavBytes } from "./wav-pcm";
import { encodeWav } from "./presence-model";
import { analyzeHumPcm } from "./hum-capture";
import { startStudioTake, stopStudioTake, studioMeterLevel } from "./studio-mic";
import { presenceApi } from "./presence-api";
import { ApiError } from "./api";
import { AudioDecodeHost, type DecodeRequest } from "./audio-decode-host";
import { localCoproduce } from "./music-model";
import { saveSong } from "./studio-library";
import { StudioGlassSheet } from "./studio-glass-sheet";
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

function mimeForName(name: string, fallback?: string | null) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".m4a") || lower.endsWith(".aac")) return "audio/mp4";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".ogg")) return "audio/ogg";
  return fallback && /^audio\//i.test(fallback) ? fallback : "application/octet-stream";
}

async function cacheCopy(uri: string, name: string) {
  const safe = name.replace(/[^\w.-]+/g, "_").slice(0, 60) || "take.wav";
  const dest = `${cacheDirectory ?? ""}sophia-import-${Date.now()}-${safe}`;
  try {
    await copyAsync({ from: uri, to: dest });
    return dest;
  } catch {
    return uri;
  }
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
  onPlayResult,
}: {
  visible: boolean;
  onClose: () => void;
  onUseStem: (uri: string, name: string) => void;
  onMakeSong: (input: ImportSongRequest) => Promise<void>;
  onPlayResult?: (uri: string, title: string) => void;
}) {
  const colors = useColors();
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const player = React.useRef<AudioPlayer | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [originalUri, setOriginalUri] = useState<string | null>(null);
  const [enhancedUri, setEnhancedUri] = useState<string | null>(null);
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
  const [recordMs, setRecordMs] = useState(0);
  const [recordLevel, setRecordLevel] = useState(0);
  const [detectedBpm, setDetectedBpm] = useState(84);
  const [decodeRequest, setDecodeRequest] = useState<DecodeRequest | null>(null);
  const [versions, setVersions] = useState<Array<{ uri: string; name: string }>>([]);
  const recordStarted = React.useRef(0);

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
    } catch (error) {
      setStatus(error instanceof Error ? `${t("studio.importReadFailed")} ${error.message}` : t("studio.importReadFailed"));
    }
  }

  async function pick() {
    const picked = await DocumentPicker.getDocumentAsync({
      type: ["audio/mpeg", "audio/mp4", "audio/aac", "audio/wav", "audio/x-wav", "audio/ogg", "audio/*"],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    if (!isImportableAudio(asset.name ?? asset.uri, asset.mimeType)) {
      setStatus(t("studio.importUnsupported"));
      return;
    }
    const cached = await cacheCopy(asset.uri, asset.name ?? "import.m4a");
    setOriginalUri(cached);
    setEnhancedUri(null);
    await loadUri(cached, asset.name ?? "Imported audio");
  }

  async function toggleRecord() {
    if (recording) {
      const recorded = await stopStudioTake(recorder);
      setRecording(false);
      setRecordLevel(0);
      if (!recorded) {
        setStatus(t("studio.recordFailed"));
        return;
      }
      const cached = await cacheCopy(recorded, "studio-take.m4a");
      setOriginalUri(cached);
      setEnhancedUri(null);
      await loadUri(cached, "Studio take");
      return;
    }
    try {
      await startStudioTake(recorder);
      recordStarted.current = Date.now();
      setRecordMs(0);
      setRecording(true);
      setStatus("");
    } catch {
      setStatus(t("ambient.needMic"));
    }
  }

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      setRecordMs(Date.now() - recordStarted.current);
      setRecordLevel(studioMeterLevel(recorder));
    }, 120);
    return () => clearInterval(timer);
  }, [recorder, recording]);

  function preview(target = uri) {
    if (!target) return;
    try { player.current?.pause(); player.current?.remove(); } catch { /* closed */ }
    const next = createAudioPlayer(target);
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

  function failMessage(error: unknown, fallback: string) {
    if (error instanceof ApiError) return `${fallback} (${error.status}) ${error.message}`;
    if (error instanceof Error && error.message) return `${fallback} ${error.message}`;
    return fallback;
  }

  async function enhance() {
    if (!uri) return;
    setBusy(true);
    try {
      const edited = samples ? await applyEdits() : uri;
      const source = edited ?? uri;
      const result = await presenceApi.isolateAudioFile({
        uri: source,
        name: name.toLowerCase().endsWith(".wav") || source.endsWith(".wav") ? "take.wav" : (name || "take.m4a"),
        type: mimeForName(source.endsWith(".wav") ? "take.wav" : name, null),
      });
      if (!result.ok || !result.audioBase64) {
        setStatus(result.detail || t("studio.enhanceFailed"));
        return;
      }
      const path = `${cacheDirectory ?? ""}sophia-isolated-${Date.now()}.mp3`;
      await writeAsStringAsync(path, result.audioBase64, { encoding: EncodingType.Base64 });
      const isolatedName = `${name || "Take"} · isolated`;
      setEnhancedUri(path);
      setVersions((rows) => [{ uri: path, name: isolatedName }, ...rows].slice(0, 8));
      await loadUri(path, isolatedName);
      setStatus(result.detail || t("studio.enhanceDone"));
      onPlayResult?.(path, isolatedName);
    } catch (error) {
      setStatus(failMessage(error, t("studio.enhanceFailed")));
    } finally {
      setBusy(false);
    }
  }

  async function voiceStyle() {
    if (!uri) return;
    setBusy(true);
    try {
      const result = await presenceApi.voiceStyle({ uri, name: name || "take.m4a", type: mimeForName(name) });
      if (!result.ok || !result.audioBase64) {
        setStatus(result.detail || t("studio.voiceStyleFailed"));
        return;
      }
      const path = `${cacheDirectory ?? ""}sophia-voice-${Date.now()}.mp3`;
      await writeAsStringAsync(path, result.audioBase64, { encoding: EncodingType.Base64 });
      const styled = `${name || "Take"} · voice`;
      setVersions((rows) => [{ uri: path, name: styled }, ...rows].slice(0, 8));
      await loadUri(path, styled);
      setStatus(result.detail);
    } catch (error) {
      setStatus(failMessage(error, t("studio.voiceStyleFailed")));
    } finally {
      setBusy(false);
    }
  }

  async function makeSong() {
    if (!uri) return;
    setBusy(true);
    try {
      const edited = samples ? await applyEdits() : uri;
      const analyzed = samples ? analyzeHumPcm(samples, sampleRate) : null;
      const source = edited ?? uri;
      const contour = (analyzed?.notes ?? []).slice(0, 24).map((note) => `${note.midi}@${note.startBeat.toFixed(2)}`).join(" ");
      const prompt = `Original commercial song following my recorded melody. Key ${analyzed?.key.label ?? keyScale}, ${analyzed?.bpm ?? detectedBpm} BPM. Melody MIDI: ${contour || "follow the take contour"}. ${notes}`.trim();
      try {
        const neural = await presenceApi.composeFromTake(
          { uri: source, name: source.endsWith(".wav") ? "take.wav" : (name || "take.m4a"), type: mimeForName(source.endsWith(".wav") ? "take.wav" : name) },
          { prompt, key: analyzed?.key.label ?? keyScale, bpm: analyzed?.bpm ?? detectedBpm, notes, durationMs: 30000 },
        );
        if (neural.ok && neural.audioBase64) {
          const path = `${cacheDirectory ?? ""}sophia-take-song-${Date.now()}.mp3`;
          await writeAsStringAsync(path, neural.audioBase64, { encoding: EncodingType.Base64 });
          await saveSong({
            title: `${name || "Take"} · song`,
            arrangement: localCoproduce("en", prompt, null).arrangement,
            vocalUri: source,
            neuralUri: path,
            engine: "neural",
            modelId: neural.modelId ?? "music_v2_5",
          });
          setStatus(neural.detail);
          onPlayResult?.(path, `${name || "Take"} · song`);
          preview(path);
          return;
        }
        setStatus(neural.detail || t("studio.makeSongFailed"));
      } catch (error) {
        setStatus(failMessage(error, t("studio.makeSongFailed")));
      }
      await onMakeSong({
        notes: `${notes} ${keyScale}`.trim(),
        key: analyzed?.key.label ?? keyScale,
        bpm: analyzed?.bpm ?? detectedBpm,
        uri: source,
        name,
        melody: (analyzed?.notes ?? []).map((note) => ({
          midi: note.midi,
          startBeat: note.startBeat,
          durationBeats: note.durationBeats,
          velocity: note.velocity,
        })),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <StudioGlassSheet visible={visible} title={t("studio.importTitle")} onClose={onClose}>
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
      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.row}>
          <Pressable onPress={() => void pick()} style={[styles.btn, { backgroundColor: colors.purple }]}><Text style={styles.btnText}>{t("studio.importFile")}</Text></Pressable>
          <Pressable onPress={() => void toggleRecord()} style={[styles.btn, { borderColor: colors.line, borderWidth: 1 }]}>
            <Text style={{ color: colors.ink, fontWeight: "800" }}>{recording ? t("ambient.stopRecord") : t("studio.recordTake")}</Text>
          </Pressable>
        </View>
        {recording ? (
          <View style={styles.meterWrap}>
            <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("studio.recording")} {(recordMs / 1000).toFixed(1)}s</Text>
            <View style={[styles.meterTrack, { backgroundColor: colors.line }]}>
              <View style={[styles.meterFill, { width: `${Math.round(recordLevel * 100)}%`, backgroundColor: colors.purple }]} />
            </View>
          </View>
        ) : null}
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
              <Pressable onPress={() => preview()} style={[styles.chip, { borderColor: colors.line }]}><Text style={{ color: colors.ink }}>{t("ambient.playTake")}</Text></Pressable>
              <Pressable onPress={() => void applyEdits()} style={[styles.chip, { borderColor: colors.line }]}><Text style={{ color: colors.ink }}>{t("studio.applyEdits")}</Text></Pressable>
              <Pressable onPress={() => uri && void saveVersion(uri, name || "Take")} style={[styles.chip, { borderColor: colors.line }]}><Text style={{ color: colors.ink }}>{t("studio.saveVersion")}</Text></Pressable>
            </View>
            {originalUri && enhancedUri ? (
              <View style={styles.row}>
                <Pressable onPress={() => preview(originalUri)} style={[styles.chip, { borderColor: colors.line }]}><Text style={{ color: colors.ink }}>{t("studio.abOriginal")}</Text></Pressable>
                <Pressable onPress={() => preview(enhancedUri)} style={[styles.chip, { borderColor: colors.purple }]}><Text style={{ color: colors.ink }}>{t("studio.abEnhanced")}</Text></Pressable>
              </View>
            ) : null}
            <Pressable disabled={busy} onPress={() => void enhance()} style={[styles.btn, { backgroundColor: colors.purple }]}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>{t("studio.enhance")}</Text>}
            </Pressable>
            <Pressable disabled={busy} onPress={() => void voiceStyle()} style={[styles.btn, { borderColor: colors.purple, borderWidth: 1 }]}>
              <Text style={{ color: colors.purple, fontWeight: "800" }}>{t("studio.voiceStyle")}</Text>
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
          </>
        )}
        {status ? <Text style={{ color: colors.muted }}>{status}</Text> : null}
      </ScrollView>
    </StudioGlassSheet>
  );
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 12, paddingBottom: 28 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  btn: { minHeight: 44, borderRadius: 14, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  btnText: { color: "#fff", fontWeight: "800" },
  wave: { height: 64, flexDirection: "row", alignItems: "flex-end", gap: 2 },
  input: { borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12, paddingVertical: 8 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, minHeight: 40 },
  meterWrap: { gap: 6 },
  meterTrack: { height: 8, borderRadius: 8, overflow: "hidden" },
  meterFill: { height: 8 },
});
