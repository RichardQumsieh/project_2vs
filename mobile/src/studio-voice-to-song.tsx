/**
 * "Create from your voice" — single glassmorphic studio panel.
 * Record a hum or sung melody with live waveform + pitch meter, pick style, mood,
 * singer voice, and autotune strength, generate via ElevenLabs + server-side autotune,
 * A/B preview (Your Take vs Tuned Vocal vs Finished Song), and save or share.
 */

import { Ionicons } from "@expo/vector-icons";
import { useAudioPlayer, useAudioPlayerStatus, useAudioRecorder } from "expo-audio";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { appLocale, t } from "./i18n";
import { presenceApi, type VoiceToSongResponse } from "./presence-api";
import { StudioGlassSheet } from "./studio-glass-sheet";
import {
  STUDIO_RECORD_OPTIONS,
  startStudioTake,
  stopStudioTake,
  studioMeterLevel,
} from "./studio-mic";
import {
  AUTOTUNE_PRESETS,
  MAX_RECORD_MS,
  VOCAL_VOICES,
  VOICE_DURATIONS,
  VOICE_MOODS,
  VOICE_STYLES,
  formatRecordTimer,
  friendlyVoiceError,
  livePitchMeterReading,
  validateTakeDuration,
  type VoiceMoodId,
  type VoiceStyleId,
} from "./studio-voice-model";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const BAR_COUNT = 28;

type PreviewSource = "take" | "tuned" | "song";

const STAGE_KEYS = [
  { id: "isolate", en: "Isolating & cleaning your voice", ar: "تنظيف وعزل صوتك" },
  { id: "autotune", en: "Detecting key & applying studio autotune", ar: "اكتشاف المقام وتطبيق ضبط الطبقة" },
  { id: "voice", en: "Transforming vocal & transcribing lyrics", ar: "تحويل الصوت وقراءة الكلمات" },
  { id: "compose", en: "Composing finished track with ElevenLabs", ar: "تأليف الأغنية الكاملة عبر ElevenLabs" },
] as const;

function writeBase64AudioFile(name: string, base64: string): string {
  const dir = new Directory(Paths.cache, "sophia-voice-song");
  dir.create({ idempotent: true });
  const file = new File(dir, name);
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  file.write(bytes);
  return file.uri;
}

export function StudioVoiceToSongFlow({
  visible,
  onClose,
  onSaveSong,
}: {
  visible: boolean;
  onClose: () => void;
  onSaveSong: (input: {
    title: string;
    style: VoiceStyleId;
    mood: VoiceMoodId;
    audioBase64: string;
    mimeType: string;
    bpm: number;
    key: string;
    durationMs: number;
  }) => Promise<void> | void;
}) {
  const colors = useColors();
  const isAr = appLocale() === "ar";
  const lang = isAr ? "ar" : "en";
  const recorder = useAudioRecorder(STUDIO_RECORD_OPTIONS);

  // Recording state
  const [recording, setRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const [takeUri, setTakeUri] = useState<string | null>(null);
  const [takeDurationMs, setTakeDurationMs] = useState(0);
  const [bars, setBars] = useState<number[]>(() => Array.from({ length: BAR_COUNT }, () => 0.08));
  const [liveLevel, setLiveLevel] = useState(0);

  // Creative controls
  const [style, setStyle] = useState<VoiceStyleId>("pop");
  const [mood, setMood] = useState<VoiceMoodId>("Warm");
  const [vocalVoiceId, setVocalVoiceId] = useState<string>("EXAVITQu4vr4xnSDxMaL");
  const [autotuneStrength, setAutotuneStrength] = useState<number>(0.85);
  const [durationMs, setDurationMs] = useState<15000 | 30000 | 60000 | 90000>(30000);
  const [notes, setNotes] = useState("");

  // Generation & A/B preview state
  const [generating, setGenerating] = useState(false);
  const [stageIndex, setStageIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VoiceToSongResponse | null>(null);
  const [songUri, setSongUri] = useState<string | null>(null);
  const [tunedUri, setTunedUri] = useState<string | null>(null);
  const [previewSource, setPreviewSource] = useState<PreviewSource>("song");
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const recordStartRef = useRef<number>(0);
  const meterTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stageTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Smooth calm withTiming animations (no springs or wiggle)
  const recordPulse = useSharedValue(0);
  const progressAnim = useSharedValue(0);

  const activeUri =
    previewSource === "song" && songUri
      ? songUri
      : previewSource === "tuned" && tunedUri
        ? tunedUri
        : takeUri;

  const player = useAudioPlayer(activeUri ? { uri: activeUri } : null);
  const playerStatus = useAudioPlayerStatus(player);

  useEffect(() => {
    recordPulse.value = withTiming(recording ? 1 : 0, { duration: 320, easing: EASE });
  }, [recording, recordPulse]);

  useEffect(() => {
    const ratio = generating ? (stageIndex + 1) / STAGE_KEYS.length : result?.ok ? 1 : 0;
    progressAnim.value = withTiming(ratio, { duration: 420, easing: EASE });
  }, [generating, stageIndex, result, progressAnim]);

  // Clean up timers & playback when sheet closes
  useEffect(() => {
    if (!visible) {
      if (meterTimerRef.current) clearInterval(meterTimerRef.current);
      if (stageTimerRef.current) clearInterval(stageTimerRef.current);
      try { player.pause(); } catch { /* ignore */ }
    }
  }, [visible, player]);

  useEffect(() => () => {
    if (meterTimerRef.current) clearInterval(meterTimerRef.current);
    if (stageTimerRef.current) clearInterval(stageTimerRef.current);
  }, []);

  const ringStyle = useAnimatedStyle(() => ({
    opacity: 0.16 + recordPulse.value * 0.34,
    transform: [{ scale: 1 + recordPulse.value * 0.16 }],
  }));

  const progressFillStyle = useAnimatedStyle(() => ({
    width: `${Math.round(progressAnim.value * 100)}%`,
  }));

  const pitchMeter = livePitchMeterReading(liveLevel, bars);

  async function toggleRecord() {
    setError(null);
    setSavedNotice(false);
    try { player.pause(); } catch { /* ignore */ }

    if (recording) {
      await finishRecording();
      return;
    }

    try {
      await startStudioTake(recorder);
      recordStartRef.current = Date.now();
      setRecordMs(0);
      setTakeUri(null);
      setResult(null);
      setSongUri(null);
      setTunedUri(null);
      setBars(Array.from({ length: BAR_COUNT }, () => 0.08));
      setRecording(true);

      meterTimerRef.current = setInterval(() => {
        const elapsed = Date.now() - recordStartRef.current;
        setRecordMs(elapsed);
        const level = studioMeterLevel(recorder);
        setLiveLevel(level);
        setBars((prev) => [...prev.slice(1), Math.max(0.08, Math.min(1, level))]);
        if (elapsed >= MAX_RECORD_MS) {
          void finishRecording();
        }
      }, 65);
    } catch (err) {
      setRecording(false);
      setError(friendlyVoiceError(err, lang));
    }
  }

  async function finishRecording() {
    if (meterTimerRef.current) {
      clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    const elapsed = Date.now() - recordStartRef.current;
    setRecording(false);
    setLiveLevel(0);
    try {
      const uri = await stopStudioTake(recorder);
      if (!uri) {
        setError(t("studio.recordFailed"));
        return;
      }
      const check = validateTakeDuration(elapsed);
      if (check === "too_short") {
        setTakeUri(null);
        setTakeDurationMs(0);
        setError(friendlyVoiceError("too short", lang));
        return;
      }
      setTakeUri(uri);
      setTakeDurationMs(elapsed);
      setPreviewSource("take");
    } catch (err) {
      setError(friendlyVoiceError(err, lang));
    }
  }

  async function handleGenerate() {
    if (!takeUri || generating) return;
    setError(null);
    setSavedNotice(false);
    try { player.pause(); } catch { /* ignore */ }
    setGenerating(true);
    setStageIndex(0);

    stageTimerRef.current = setInterval(() => {
      setStageIndex((prev) => (prev < STAGE_KEYS.length - 1 ? prev + 1 : prev));
    }, 3800);

    try {
      const response = await presenceApi.voiceToSong(
        { uri: takeUri, name: "voice-take.m4a", type: "audio/mp4" },
        {
          style,
          mood,
          vocalVoiceId,
          autotuneStrength,
          durationMs,
          notes: notes.trim() || undefined,
        },
      );
      if (!response.ok || !response.audioBase64) {
        setError(friendlyVoiceError(response.detail, lang));
        return;
      }
      const stamp = Date.now();
      const finishedPath = writeBase64AudioFile(`song-${stamp}.mp3`, response.audioBase64);
      const tunedPath = response.polishedTakeBase64
        ? writeBase64AudioFile(`tuned-${stamp}.mp3`, response.polishedTakeBase64)
        : null;
      setSongUri(finishedPath);
      setTunedUri(tunedPath);
      setResult(response);
      setPreviewSource("song");
    } catch (err) {
      setError(friendlyVoiceError(err, lang));
    } finally {
      if (stageTimerRef.current) {
        clearInterval(stageTimerRef.current);
        stageTimerRef.current = null;
      }
      setGenerating(false);
    }
  }

  function togglePreviewPlayback() {
    if (!activeUri) return;
    if (playerStatus.playing) {
      player.pause();
    } else {
      if (playerStatus.duration > 0 && playerStatus.currentTime >= playerStatus.duration - 0.15) {
        void player.seekTo(0);
      }
      player.play();
    }
  }

  function switchPreview(next: PreviewSource) {
    try { player.pause(); } catch { /* ignore */ }
    setPreviewSource(next);
  }

  async function handleSave() {
    if (!result?.audioBase64 || saving) return;
    setSaving(true);
    try {
      await onSaveSong({
        title: result.title || t("studio.voiceTitle"),
        style,
        mood,
        audioBase64: result.audioBase64,
        mimeType: result.mimeType || "audio/mpeg",
        bpm: result.analysis?.bpm ?? 96,
        key: result.analysis?.key ?? "C major",
        durationMs,
      });
      setSavedNotice(true);
    } catch (err) {
      setError(friendlyVoiceError(err, lang));
    } finally {
      setSaving(false);
    }
  }

  async function handleShare() {
    if (!songUri) return;
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) return;
      await Sharing.shareAsync(songUri, {
        mimeType: "audio/mpeg",
        dialogTitle: result?.title || t("studio.voiceTitle"),
      });
    } catch {
      /* user cancelled */
    }
  }

  const cardBg = colors.scheme === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,14,24,0.05)";
  const borderSubtle = colors.scheme === "dark" ? "rgba(255,255,255,0.12)" : "rgba(18,14,24,0.10)";

  return (
    <StudioGlassSheet visible={visible} title={t("studio.voiceTitle")} onClose={onClose}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
        <Text style={[styles.subtitle, { color: colors.muted }]}>{t("studio.voiceSubtitle")}</Text>

        {/* 1. RECORD CARD — Live Waveform + Live Pitch Meter */}
        <View style={[styles.card, { backgroundColor: cardBg, borderColor: borderSubtle }]}>
          <View style={styles.recordTopRow}>
            <View style={styles.recordBtnWrap}>
              <Animated.View style={[styles.recordRing, { borderColor: recording ? colors.red : colors.purple }, ringStyle]} />
              <Pressable
                onPress={() => void toggleRecord()}
                disabled={generating}
                accessibilityLabel={recording ? t("studio.voiceStop") : t("studio.voiceRecord")}
                style={[
                  styles.recordBtn,
                  { backgroundColor: recording ? colors.red : colors.purple, opacity: generating ? 0.5 : 1 },
                ]}
              >
                <Ionicons name={recording ? "stop" : "mic"} size={24} color="#FFFFFF" />
              </Pressable>
            </View>

            <View style={{ flex: 1 }}>
              <Text style={[styles.recordTitle, { color: colors.ink }]}>
                {recording
                  ? t("studio.recording")
                  : takeUri
                    ? t("studio.voiceTakeReady")
                    : t("studio.voiceTapRecord")}
              </Text>
              <Text style={[styles.timerText, { color: colors.muted }]}>
                {formatRecordTimer(recording ? recordMs : takeDurationMs)}
                {" · "}
                {recording
                  ? pitchMeter.active
                    ? `${t("studio.voicePitchLock")} ${Math.round(pitchMeter.stability * 100)}%`
                    : t("studio.voiceListening")
                  : t("studio.voiceHintDuration")}
              </Text>
            </View>

            {takeUri && !recording ? (
              <Pressable
                onPress={() => {
                  if (previewSource !== "take") switchPreview("take");
                  else togglePreviewPlayback();
                }}
                style={[styles.miniPlay, { borderColor: borderSubtle }]}
                accessibilityLabel={t("studio.voicePlayTake")}
              >
                <Ionicons
                  name={previewSource === "take" && playerStatus.playing ? "pause" : "play"}
                  size={16}
                  color={colors.ink}
                />
              </Pressable>
            ) : null}
          </View>

          {/* Live 28-bar waveform */}
          <View style={styles.waveRow}>
            {bars.map((v, idx) => (
              <View
                key={idx}
                style={[
                  styles.waveBar,
                  {
                    height: Math.max(6, Math.round(v * 38)),
                    backgroundColor: recording
                      ? colors.purple
                      : takeUri
                        ? colors.ink
                        : colors.muted,
                    opacity: recording ? 0.45 + v * 0.55 : takeUri ? 0.55 : 0.25,
                  },
                ]}
              />
            ))}
          </View>

          {/* Live pitch stability bar */}
          <View style={styles.pitchRow}>
            <Text style={[styles.pitchLabel, { color: colors.muted }]}>{t("studio.voicePitchMeter")}</Text>
            <View style={[styles.pitchTrack, { backgroundColor: borderSubtle }]}>
              <View
                style={[
                  styles.pitchFill,
                  {
                    width: `${Math.round(pitchMeter.stability * 100)}%`,
                    backgroundColor: pitchMeter.active ? colors.purple : colors.muted,
                  },
                ]}
              />
            </View>
            <Text style={[styles.pitchValue, { color: colors.ink }]}>
              {pitchMeter.active ? pitchMeter.register.toUpperCase() : "—"}
            </Text>
          </View>
        </View>

        {/* 2. STYLE & MOOD */}
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>{t("studio.voiceStyleLabel")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow}>
          {VOICE_STYLES.map((item) => {
            const active = style === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => setStyle(item.id)}
                style={[
                  styles.pill,
                  {
                    backgroundColor: active ? colors.purple : cardBg,
                    borderColor: active ? colors.purple : borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.pillText, { color: active ? "#FFFFFF" : colors.ink }]}>
                  {isAr ? item.labelAr : item.labelEn}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <Text style={[styles.sectionLabel, { color: colors.muted }]}>{t("studio.voiceMoodLabel")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow}>
          {VOICE_MOODS.map((item) => {
            const active = mood === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => setMood(item.id)}
                style={[
                  styles.pill,
                  {
                    backgroundColor: active ? colors.purple : cardBg,
                    borderColor: active ? colors.purple : borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.pillText, { color: active ? "#FFFFFF" : colors.ink }]}>
                  {isAr ? item.labelAr : item.labelEn}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* 3. VOCAL VOICE */}
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>{t("studio.voiceSingerLabel")}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow}>
          {VOCAL_VOICES.map((v) => {
            const active = vocalVoiceId === v.id;
            return (
              <Pressable
                key={v.id}
                onPress={() => setVocalVoiceId(v.id)}
                style={[
                  styles.voiceCard,
                  {
                    backgroundColor: active ? colors.purple : cardBg,
                    borderColor: active ? colors.purple : borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.voiceName, { color: active ? "#FFFFFF" : colors.ink }]}>
                  {isAr ? v.labelAr : v.labelEn}
                </Text>
                <Text style={[styles.voiceTag, { color: active ? "rgba(255,255,255,0.82)" : colors.muted }]}>
                  {isAr ? v.tagAr : v.tagEn}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* 4. AUTOTUNE STRENGTH & LENGTH */}
        <View style={styles.rowBetween}>
          <Text style={[styles.sectionLabel, { color: colors.muted, marginTop: 12 }]}>{t("studio.voiceAutotune")}</Text>
          <Text style={[styles.sectionValue, { color: colors.ink }]}>{Math.round(autotuneStrength * 100)}%</Text>
        </View>
        <View style={styles.segmentRow}>
          {AUTOTUNE_PRESETS.map((preset) => {
            const active = Math.abs(autotuneStrength - preset.strength) < 0.05;
            return (
              <Pressable
                key={preset.id}
                onPress={() => setAutotuneStrength(preset.strength)}
                style={[
                  styles.segmentBtn,
                  {
                    backgroundColor: active ? colors.purple : cardBg,
                    borderColor: active ? colors.purple : borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.segmentText, { color: active ? "#FFFFFF" : colors.ink }]}>
                  {isAr ? preset.labelAr : preset.labelEn}
                </Text>
                <Text style={[styles.segmentSub, { color: active ? "rgba(255,255,255,0.8)" : colors.muted }]}>
                  {preset.percent}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.sectionLabel, { color: colors.muted }]}>{t("studio.voiceLength")}</Text>
        <View style={styles.segmentRow}>
          {VOICE_DURATIONS.map((ms) => {
            const active = durationMs === ms;
            return (
              <Pressable
                key={ms}
                onPress={() => setDurationMs(ms)}
                style={[
                  styles.segmentBtn,
                  {
                    backgroundColor: active ? colors.purple : cardBg,
                    borderColor: active ? colors.purple : borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.segmentText, { color: active ? "#FFFFFF" : colors.ink }]}>{ms / 1000}s</Text>
              </Pressable>
            );
          })}
        </View>

        {/* Optional direction/lyrics note */}
        <TextInput
          value={notes}
          onChangeText={setNotes}
          placeholder={t("studio.voiceNotesPlaceholder")}
          placeholderTextColor={colors.muted}
          maxLength={240}
          style={[styles.notesInput, { color: colors.ink, backgroundColor: cardBg, borderColor: borderSubtle }]}
        />

        {/* 5. GENERATE CTA & PROGRESS */}
        <Pressable
          onPress={() => void handleGenerate()}
          disabled={!takeUri || recording || generating}
          style={[
            styles.primaryBtn,
            {
              backgroundColor: colors.purple,
              opacity: !takeUri || recording || generating ? 0.45 : 1,
            },
          ]}
        >
          {generating ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Ionicons name="sparkles" size={18} color="#FFFFFF" />
          )}
          <Text style={styles.primaryBtnText}>
            {generating ? t("studio.voiceGenerating") : t("studio.voiceGenerate")}
          </Text>
        </Pressable>

        {generating ? (
          <View style={[styles.progressCard, { backgroundColor: cardBg, borderColor: borderSubtle }]}>
            <View style={[styles.progressTrack, { backgroundColor: borderSubtle }]}>
              <Animated.View style={[styles.progressFill, { backgroundColor: colors.purple }, progressFillStyle]} />
            </View>
            <Text style={[styles.progressText, { color: colors.ink }]}>
              {isAr ? STAGE_KEYS[stageIndex]?.ar : STAGE_KEYS[stageIndex]?.en}
            </Text>
          </View>
        ) : null}

        {error ? (
          <View style={[styles.errorCard, { borderColor: colors.red }]}>
            <Text style={[styles.errorText, { color: colors.red }]}>{error}</Text>
            {takeUri && !generating ? (
              <Pressable onPress={() => void handleGenerate()} style={styles.retryBtn}>
                <Text style={{ color: colors.purple, fontWeight: "700", fontSize: 13 }}>{t("studio.retry")}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* 6. A/B PREVIEW & SAVE / SHARE */}
        {result?.ok && songUri ? (
          <View style={[styles.card, { backgroundColor: cardBg, borderColor: borderSubtle, marginTop: 14 }]}>
            <Text style={[styles.resultTitle, { color: colors.ink }]}>{result.title}</Text>
            {result.analysis ? (
              <Text style={[styles.analysisLine, { color: colors.muted }]}>
                {result.analysis.key} · {result.analysis.bpm} BPM
                {result.analysis.avgCorrectionCents > 0 ? ` · Autotune ${result.analysis.avgCorrectionCents}¢` : ""}
              </Text>
            ) : null}

            {/* A/B Switcher */}
            <View style={styles.segmentRow}>
              <Pressable
                onPress={() => switchPreview("take")}
                style={[
                  styles.segmentBtn,
                  {
                    backgroundColor: previewSource === "take" ? colors.purple : "transparent",
                    borderColor: previewSource === "take" ? colors.purple : borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.segmentText, { color: previewSource === "take" ? "#FFFFFF" : colors.ink }]}>
                  {t("studio.voiceYourTake")}
                </Text>
              </Pressable>
              {tunedUri ? (
                <Pressable
                  onPress={() => switchPreview("tuned")}
                  style={[
                    styles.segmentBtn,
                    {
                      backgroundColor: previewSource === "tuned" ? colors.purple : "transparent",
                      borderColor: previewSource === "tuned" ? colors.purple : borderSubtle,
                    },
                  ]}
                >
                  <Text style={[styles.segmentText, { color: previewSource === "tuned" ? "#FFFFFF" : colors.ink }]}>
                    {t("studio.voiceTuned")}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => switchPreview("song")}
                style={[
                  styles.segmentBtn,
                  {
                    backgroundColor: previewSource === "song" ? colors.purple : "transparent",
                    borderColor: previewSource === "song" ? colors.purple : borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.segmentText, { color: previewSource === "song" ? "#FFFFFF" : colors.ink }]}>
                  {t("studio.voiceFinished")}
                </Text>
              </Pressable>
            </View>

            {/* Preview transport */}
            <View style={styles.previewRow}>
              <Pressable
                onPress={togglePreviewPlayback}
                style={[styles.previewPlayBtn, { backgroundColor: colors.purple }]}
                accessibilityLabel={playerStatus.playing ? t("studio.pause") : t("studio.playNow")}
              >
                <Ionicons name={playerStatus.playing ? "pause" : "play"} size={18} color="#FFFFFF" />
              </Pressable>
              <View style={{ flex: 1 }}>
                <View style={[styles.progressTrack, { backgroundColor: borderSubtle }]}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        backgroundColor: colors.purple,
                        width: `${playerStatus.duration > 0 ? Math.min(100, Math.round((playerStatus.currentTime / playerStatus.duration) * 100)) : 0}%`,
                      },
                    ]}
                  />
                </View>
                <Text style={[styles.timerText, { color: colors.muted, marginTop: 4 }]}>
                  {formatRecordTimer(playerStatus.currentTime * 1000)} / {formatRecordTimer(playerStatus.duration * 1000)}
                </Text>
              </View>
            </View>

            {/* Save & Share Actions */}
            <View style={styles.actionRow}>
              <Pressable
                onPress={() => void handleSave()}
                disabled={saving}
                style={[styles.actionBtn, { backgroundColor: colors.purple, flex: 1 }]}
              >
                <Ionicons name={savedNotice ? "checkmark" : "bookmark-outline"} size={16} color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>
                  {savedNotice ? t("studio.voiceSaved") : t("studio.voiceSaveLibrary")}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void handleShare()}
                style={[styles.actionBtn, { backgroundColor: cardBg, borderWidth: 1, borderColor: borderSubtle, paddingHorizontal: 16 }]}
                accessibilityLabel={t("studio.voiceShare")}
              >
                <Ionicons name="share-outline" size={16} color={colors.ink} />
                <Text style={[styles.segmentText, { color: colors.ink }]}>{t("studio.voiceShare")}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </ScrollView>
    </StudioGlassSheet>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 28, gap: 6 },
  subtitle: { fontSize: 13, lineHeight: 18, marginBottom: 8 },
  card: { borderRadius: 18, borderWidth: 1, padding: 14, gap: 12 },
  recordTopRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  recordBtnWrap: { width: 58, height: 58, alignItems: "center", justifyContent: "center" },
  recordRing: { position: "absolute", width: 58, height: 58, borderRadius: 29, borderWidth: 2 },
  recordBtn: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  recordTitle: { fontSize: 15, fontWeight: "700" },
  timerText: { fontSize: 12, marginTop: 2 },
  miniPlay: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  waveRow: { height: 42, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 2, paddingHorizontal: 2 },
  waveBar: { flex: 1, borderRadius: 3 },
  pitchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  pitchLabel: { fontSize: 11, fontWeight: "600" },
  pitchTrack: { flex: 1, height: 5, borderRadius: 3, overflow: "hidden" },
  pitchFill: { height: 5, borderRadius: 3 },
  pitchValue: { fontSize: 11, fontWeight: "700", minWidth: 32, textAlign: "right" },
  sectionLabel: { fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6, marginTop: 10, marginBottom: 4 },
  sectionValue: { fontSize: 12, fontWeight: "700", marginTop: 12 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  pillRow: { gap: 8, paddingVertical: 2 },
  pill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  pillText: { fontSize: 13, fontWeight: "600" },
  voiceCard: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 14, borderWidth: 1, minWidth: 108 },
  voiceName: { fontSize: 13, fontWeight: "700" },
  voiceTag: { fontSize: 11, marginTop: 2 },
  segmentRow: { flexDirection: "row", gap: 8 },
  segmentBtn: { flex: 1, paddingVertical: 9, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  segmentText: { fontSize: 12, fontWeight: "700" },
  segmentSub: { fontSize: 10, marginTop: 1 },
  notesInput: { marginTop: 10, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13 },
  primaryBtn: { marginTop: 12, borderRadius: 14, paddingVertical: 13, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  primaryBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  progressCard: { marginTop: 8, borderRadius: 12, borderWidth: 1, padding: 12, gap: 8 },
  progressTrack: { height: 5, borderRadius: 3, overflow: "hidden" },
  progressFill: { height: 5, borderRadius: 3 },
  progressText: { fontSize: 12, fontWeight: "600" },
  errorCard: { marginTop: 10, borderRadius: 12, borderWidth: 1, padding: 12, gap: 6 },
  errorText: { fontSize: 13, lineHeight: 18 },
  retryBtn: { alignSelf: "flex-start" },
  resultTitle: { fontSize: 16, fontWeight: "800" },
  analysisLine: { fontSize: 12 },
  previewRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 4 },
  previewPlayBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  actionRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  actionBtn: { borderRadius: 12, paddingVertical: 11, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
});
