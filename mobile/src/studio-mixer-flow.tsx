import React from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t, type CopyKey } from "./i18n";
import { RotaryKnob } from "./components/RotaryKnob";
import { StudioFader } from "./components/StudioFader";
import { StudioTransport } from "./studio-transport";
import type { VocalKnobs } from "./pitch-engine";
import type { TrackId, TrackMix, VocalVowel } from "./music-model";
import { useColors } from "./theme";

const TRACK_LABEL: Record<TrackId, CopyKey> = {
  voice: "ambient.track.voice",
  lead: "ambient.track.lead",
  ensemble: "ambient.track.ensemble",
  chords: "ambient.track.chords",
  bass: "ambient.track.bass",
  drums: "ambient.track.drums",
  harmony: "ambient.track.harmony",
  import: "ambient.track.import",
  ambience: "ambient.track.ambience",
  master: "ambient.track.master",
};
const MIXER_CHANNELS: TrackId[] = ["lead", "ensemble", "chords", "bass", "drums", "harmony", "import", "master"];

export function StudioMixerFlow({
  visible,
  onClose,
  playing,
  positionMs,
  durationMs,
  loop,
  seed,
  engineLabel,
  knobs,
  mixer,
  energy,
  vowel,
  masterFx,
  onToggle,
  onSeek,
  onLoop,
  onExportMp3,
  onExportWav,
  onPatchKnobs,
  onPatchTrack,
  onVowel,
  onMasterFx,
}: {
  visible: boolean;
  onClose: () => void;
  playing: boolean;
  positionMs: number;
  durationMs: number;
  loop: boolean;
  seed: string;
  engineLabel: string;
  knobs: VocalKnobs;
  mixer: Record<TrackId, TrackMix>;
  energy: number;
  vowel: VocalVowel;
  masterFx: { warmth: number; low: number; mid: number; high: number; space: number; limiter: number };
  onToggle: () => void;
  onSeek: (ms: number) => void;
  onLoop: () => void;
  onExportMp3: () => void;
  onExportWav: () => void;
  onPatchKnobs: (patch: Partial<VocalKnobs>) => void;
  onPatchTrack: (id: TrackId, patch: Partial<TrackMix>) => void;
  onVowel: (vowel: VocalVowel) => void;
  onMasterFx: (next: { warmth: number; low: number; mid: number; high: number; space: number; limiter: number }) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  if (!visible) return null;
  return (
    <Modal visible animationType="fade" statusBarTranslucent presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.header}>
          <Pressable onPress={onClose}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("ambient.close")}</Text></Pressable>
          <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("studio.mixerTitle")}</Text>
          <View />
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
          <StudioTransport
            playing={playing}
            positionMs={positionMs}
            durationMs={durationMs}
            loop={loop}
            seed={seed}
            engineLabel={engineLabel}
            loopLabel={t("ambient.loop")}
            exportMp3Label={t("ambient.exportMp3")}
            exportWavLabel={t("ambient.exportWavShort")}
            onToggle={onToggle}
            onSeek={onSeek}
            onLoop={onLoop}
            onExportMp3={onExportMp3}
            onExportWav={onExportWav}
          />
          <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.voiceKnobs")}</Text>
          <View style={styles.row}>
            <Switch value={knobs.aiAuto} onValueChange={(aiAuto) => onPatchKnobs({ aiAuto })} />
            <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("ambient.aiPitchAuto")}</Text>
          </View>
          <View style={styles.knobs}>
            <RotaryKnob label={t("ambient.knob.vocalLevel")} value={knobs.vocalLevel} min={0} max={1} defaultValue={0.86} onChange={(vocalLevel) => onPatchKnobs({ vocalLevel })} />
            <RotaryKnob label={t("ambient.knob.retune")} value={knobs.retuneMs} min={0} max={120} defaultValue={36} onChange={(retuneMs) => onPatchKnobs({ retuneMs, aiAuto: false })} format={(value) => `${Math.round(value)}ms`} />
            <RotaryKnob label={t("ambient.knob.flex")} value={knobs.flexTune} min={0} max={1} defaultValue={0.45} onChange={(flexTune) => onPatchKnobs({ flexTune, aiAuto: false })} />
            <RotaryKnob label={t("ambient.knob.formant")} value={knobs.formant} min={0} max={1} defaultValue={0.5} onChange={(formant) => onPatchKnobs({ formant, aiAuto: false })} />
            <RotaryKnob label={t("ambient.knob.spread")} value={knobs.harmonySpread} min={0} max={1} defaultValue={0.55} onChange={(harmonySpread) => onPatchKnobs({ harmonySpread })} />
            <RotaryKnob label={t("ambient.knob.vibrato")} value={knobs.vibrato} min={0} max={1} defaultValue={0.26} onChange={(vibrato) => onPatchKnobs({ vibrato })} />
            <RotaryKnob label={t("ambient.knob.space")} value={knobs.space} min={0} max={1} defaultValue={0.36} onChange={(space) => onPatchKnobs({ space })} />
          </View>
          <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.mixer")}</Text>
          <ScrollView horizontal contentContainerStyle={styles.faders}>
            {MIXER_CHANNELS.map((id) => (
              <StudioFader
                key={id}
                label={t(TRACK_LABEL[id])}
                value={mixer[id]?.volume ?? 0.7}
                meter={energy}
                mute={Boolean(mixer[id]?.mute)}
                solo={Boolean(mixer[id]?.solo)}
                onChange={(volume) => onPatchTrack(id, { volume })}
                onMute={() => onPatchTrack(id, { mute: !mixer[id].mute })}
                onSolo={() => onPatchTrack(id, { solo: !mixer[id].solo })}
                ink={colors.ink}
              />
            ))}
          </ScrollView>
          <View style={styles.row}>
            {(["ooh", "aah", "mmh"] as VocalVowel[]).map((id) => (
              <Pressable key={id} onPress={() => onVowel(id)} style={[styles.chip, { borderColor: vowel === id ? colors.purple : colors.line }]}>
                <Text style={{ color: colors.ink }}>{t(id === "aah" ? "ambient.vowel.aah" : id === "mmh" ? "ambient.vowel.mmh" : "ambient.vowel.ooh")}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.masterFx")}</Text>
          <View style={styles.knobs}>
            <RotaryKnob label={t("ambient.masterWarmth")} value={masterFx.warmth} min={0} max={1} defaultValue={0.28} onChange={(warmth) => onMasterFx({ ...masterFx, warmth })} />
            <RotaryKnob label={t("ambient.masterLow")} value={masterFx.low} min={-8} max={8} defaultValue={0} onChange={(low) => onMasterFx({ ...masterFx, low })} />
            <RotaryKnob label={t("ambient.masterMid")} value={masterFx.mid} min={-8} max={8} defaultValue={0} onChange={(mid) => onMasterFx({ ...masterFx, mid })} />
            <RotaryKnob label={t("ambient.masterHigh")} value={masterFx.high} min={-8} max={8} defaultValue={0} onChange={(high) => onMasterFx({ ...masterFx, high })} />
            <RotaryKnob label={t("ambient.masterSpace")} value={masterFx.space} min={0} max={1} defaultValue={0.28} onChange={(space) => onMasterFx({ ...masterFx, space })} />
            <RotaryKnob label={t("ambient.masterLimiter")} value={masterFx.limiter} min={0} max={1} defaultValue={0.86} onChange={(limiter) => onMasterFx({ ...masterFx, limiter })} />
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 8 },
  label: { paddingHorizontal: 16, marginTop: 12, fontSize: 12, fontWeight: "700" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, marginTop: 8, alignItems: "center" },
  knobs: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 12, marginTop: 8 },
  faders: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  chip: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
});
