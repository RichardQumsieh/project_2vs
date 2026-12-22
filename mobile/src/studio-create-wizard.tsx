import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "./i18n";
import { MUSIC_GENRES, type MusicGenre } from "./music-model";
import { DURATION_OPTIONS, STUDIO_PRESETS, VOCAL_STYLES } from "./studio-presets";
import { assembleCreatePrompt, type CreateSongDraft } from "./studio-create-prompt";
import type { CopyKey } from "./i18n";
import { presenceApi } from "./presence-api";
import { useColors } from "./theme";

const GENRE_LABEL = {
  classical: "ambient.genre.classical",
  cinematic: "ambient.genre.cinematic",
  modern: "ambient.genre.modern",
  acoustic: "ambient.genre.acoustic",
  synth: "ambient.genre.synth",
} as const;

const STEPS = 5;
const IDEA_KEYS: CopyKey[] = ["studio.idea.drive", "studio.idea.cinematic", "studio.idea.acoustic", "studio.idea.rnb", "studio.idea.sunrise"];
const MOOD_KEYS: CopyKey[] = ["studio.mood.intimate", "studio.mood.epic", "studio.mood.melancholy", "studio.mood.uplifting", "studio.mood.tense", "studio.mood.dreamy"];
const ERA_KEYS: CopyKey[] = ["studio.era.timeless", "studio.era.analog", "studio.era.radio", "studio.era.modern", "studio.era.futurist"];

export function StudioCreateWizard({
  visible,
  busy,
  lang,
  onClose,
  onGenerate,
}: {
  visible: boolean;
  busy: boolean;
  lang: "en" | "ar";
  onClose: () => void;
  onGenerate: (draft: CreateSongDraft, prompt: string) => Promise<void>;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState(1);
  const [draft, setDraft] = useState<CreateSongDraft>({
    idea: "",
    genre: "cinematic",
    mood: t("studio.mood.intimate"),
    era: t("studio.era.modern"),
    instrumental: false,
    vocalStyle: "Warm Female",
    lyrics: "",
    durationMs: 30000,
    bpm: "",
    key: "",
  });
  const [prompt, setPrompt] = useState("");
  const [writing, setWriting] = useState(false);
  const assembled = useMemo(() => assembleCreatePrompt(draft), [draft]);

  useEffect(() => {
    if (!visible) return;
    setStep(1);
    setPrompt("");
  }, [visible]);

  function patch(next: Partial<CreateSongDraft>) {
    setDraft((current) => ({ ...current, ...next }));
  }

  async function writeLyrics() {
    setWriting(true);
    try {
      const result = await presenceApi.writeLyrics({ idea: draft.idea || assembled, genre: draft.genre, vocalStyle: draft.vocalStyle, lang });
      if (result.lyrics) patch({ lyrics: result.lyrics });
    } catch {
      /* keep the editor usable offline */
    } finally {
      setWriting(false);
    }
  }

  function goNext() {
    if (step === 4) setPrompt(assembled);
    setStep((current) => Math.min(STEPS, current + 1));
  }

  if (!visible) return null;
  return (
    <Modal visible animationType="fade" statusBarTranslucent presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.header}>
          <Pressable onPress={onClose}><Text style={{ color: colors.purple, fontWeight: "800" }}>{t("app.cancel")}</Text></Pressable>
          <Text style={{ color: colors.ink, fontWeight: "800" }}>{t("studio.createTitle")}</Text>
          <Text style={{ color: colors.muted }}>{step}/{STEPS}</Text>
        </View>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {step === 1 ? (
            <>
              <Text style={[styles.label, { color: colors.muted }]}>{t("studio.createIdea")}</Text>
              <TextInput value={draft.idea} onChangeText={(idea) => patch({ idea })} multiline placeholder={t("studio.createIdeaPlaceholder")} placeholderTextColor={colors.faint} style={[styles.area, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
              <View style={styles.wrap}>
                {IDEA_KEYS.map((key) => (
                  <Pressable key={key} onPress={() => patch({ idea: t(key) })} style={[styles.chip, { borderColor: colors.line }]}>
                    <Text style={{ color: colors.ink, fontSize: 12 }}>{t(key)}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}
          {step === 2 ? (
            <>
              <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.style")}</Text>
              <View style={styles.wrap}>
                {MUSIC_GENRES.map((id) => (
                  <Pressable key={id} onPress={() => patch({ genre: id as MusicGenre })} style={[styles.chip, { borderColor: draft.genre === id ? colors.purple : colors.line }]}>
                    <Text style={{ color: colors.ink, fontWeight: "700" }}>{t(GENRE_LABEL[id])}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={[styles.label, { color: colors.muted }]}>{t("studio.mood")}</Text>
              <View style={styles.wrap}>
                {MOOD_KEYS.map((key) => (
                  <Pressable key={key} onPress={() => patch({ mood: t(key) })} style={[styles.chip, { borderColor: draft.mood === t(key) ? colors.purple : colors.line }]}>
                    <Text style={{ color: colors.ink }}>{t(key)}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={[styles.label, { color: colors.muted }]}>{t("studio.era")}</Text>
              <View style={styles.wrap}>
                {ERA_KEYS.map((key) => (
                  <Pressable key={key} onPress={() => patch({ era: t(key) })} style={[styles.chip, { borderColor: draft.era === t(key) ? colors.purple : colors.line }]}>
                    <Text style={{ color: colors.ink }}>{t(key)}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.presets")}</Text>
              <View style={styles.wrap}>
                {STUDIO_PRESETS.map((preset) => (
                  <Pressable key={preset.id} onPress={() => patch({ idea: preset.prompt, genre: preset.genre, instrumental: Boolean(preset.instrumental) })} style={[styles.chip, { borderColor: colors.line }]}>
                    <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>{t(preset.labelKey)}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}
          {step === 3 ? (
            <>
              <View style={styles.wrap}>
                <Pressable onPress={() => patch({ instrumental: false })} style={[styles.chip, { borderColor: !draft.instrumental ? colors.purple : colors.line }]}>
                  <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("ambient.vocalsLyrics")}</Text>
                </Pressable>
                <Pressable onPress={() => patch({ instrumental: true })} style={[styles.chip, { borderColor: draft.instrumental ? colors.purple : colors.line }]}>
                  <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("ambient.instrumental")}</Text>
                </Pressable>
              </View>
              {!draft.instrumental ? (
                <View style={styles.wrap}>
                  {VOCAL_STYLES.map((style) => (
                    <Pressable key={style.id} onPress={() => patch({ vocalStyle: style.value })} style={[styles.chip, { borderColor: draft.vocalStyle === style.value ? colors.purple : colors.line }]}>
                      <Text style={{ color: colors.ink, fontSize: 12 }}>{t(style.labelKey)}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <View style={styles.wrap}>
                {["[Verse]", "[Chorus]", "[Bridge]"].map((marker) => (
                  <Pressable key={marker} onPress={() => patch({ lyrics: `${draft.lyrics}${draft.lyrics ? "\n" : ""}${marker}\n` })} style={[styles.chip, { borderColor: colors.line }]}>
                    <Text style={{ color: colors.ink }}>{marker}</Text>
                  </Pressable>
                ))}
                <Pressable onPress={() => void writeLyrics()} style={[styles.chip, { borderColor: colors.purple }]}>
                  <Text style={{ color: colors.purple, fontWeight: "800" }}>{writing ? t("studio.writingLyrics") : t("studio.writeLyrics")}</Text>
                </Pressable>
              </View>
              <TextInput value={draft.lyrics} onChangeText={(lyrics) => patch({ lyrics })} multiline placeholder={t("ambient.lyricsPlaceholder")} placeholderTextColor={colors.faint} style={[styles.area, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper, minHeight: 160 }]} />
            </>
          ) : null}
          {step === 4 ? (
            <>
              <View style={styles.wrap}>
                {DURATION_OPTIONS.map((option) => (
                  <Pressable key={option.ms} onPress={() => patch({ durationMs: option.ms })} style={[styles.chip, { borderColor: draft.durationMs === option.ms ? colors.purple : colors.line }]}>
                    <Text style={{ color: colors.ink, fontWeight: "700" }}>{t(option.labelKey)}</Text>
                  </Pressable>
                ))}
              </View>
              <TextInput value={draft.bpm} onChangeText={(bpm) => patch({ bpm })} keyboardType="number-pad" placeholder={t("studio.optionalBpm")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
              <TextInput value={draft.key} onChangeText={(key) => patch({ key })} placeholder={t("studio.optionalKey")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
            </>
          ) : null}
          {step === 5 ? (
            <>
              <Text style={[styles.label, { color: colors.muted }]}>{t("studio.reviewPrompt")}</Text>
              <TextInput value={prompt || assembled} onChangeText={setPrompt} multiline style={[styles.area, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper, minHeight: 180 }]} />
              {busy ? (
                <View style={styles.progress}>
                  <ActivityIndicator color={colors.purple} />
                  <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("studio.generating")}</Text>
                </View>
              ) : null}
            </>
          ) : null}
        </ScrollView>
        <View style={styles.footer}>
          <Pressable disabled={step === 1} onPress={() => setStep((current) => Math.max(1, current - 1))} style={[styles.nav, { borderColor: colors.line, opacity: step === 1 ? 0.4 : 1 }]}>
            <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("studio.back")}</Text>
          </Pressable>
          {step < 5 ? (
            <>
              {step === 3 || step === 4 ? (
                <Pressable onPress={goNext}><Text style={{ color: colors.muted, fontWeight: "700" }}>{t("studio.skip")}</Text></Pressable>
              ) : <View />}
              <Pressable onPress={goNext} style={[styles.nav, { backgroundColor: colors.purple, borderColor: colors.purple }]}>
                <Text style={{ color: "#fff", fontWeight: "800" }}>{t("studio.next")}</Text>
              </Pressable>
            </>
          ) : (
            <Pressable disabled={busy} onPress={() => void onGenerate(draft, (prompt || assembled).trim())} style={[styles.nav, { backgroundColor: colors.purple, borderColor: colors.purple, flex: 1 }]}>
              <Text style={{ color: "#fff", fontWeight: "800" }}>{t("studio.generate")}</Text>
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 16, paddingBottom: 8 },
  body: { padding: 16, gap: 12, paddingBottom: 24 },
  label: { fontSize: 12, fontWeight: "700" },
  area: { borderWidth: 1, borderRadius: 14, minHeight: 110, padding: 12, textAlignVertical: "top" },
  input: { borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  footer: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 16, gap: 12 },
  nav: { minHeight: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 16, alignItems: "center", justifyContent: "center" },
  progress: { flexDirection: "row", gap: 10, alignItems: "center", marginTop: 8 },
});
