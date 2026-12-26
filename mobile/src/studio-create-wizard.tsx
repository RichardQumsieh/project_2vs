import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { t } from "./i18n";
import { MUSIC_GENRES, type MusicGenre } from "./music-model";
import { DURATION_OPTIONS, STUDIO_PRESETS, VOCAL_STYLES } from "./studio-presets";
import { assembleCreatePrompt, type CreateSongDraft } from "./studio-create-prompt";
import type { CopyKey } from "./i18n";
import { presenceApi } from "./presence-api";
import { StudioGlassSheet } from "./studio-glass-sheet";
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
  prefill,
  onClose,
  onGenerate,
}: {
  visible: boolean;
  busy: boolean;
  lang: "en" | "ar";
  prefill?: Partial<CreateSongDraft> | null;
  onClose: () => void;
  onGenerate: (draft: CreateSongDraft, prompt: string) => Promise<void>;
}) {
  const colors = useColors();
  const [step, setStep] = useState(1);
  const [presetId, setPresetId] = useState<string | null>(null);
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
  const scroller = useRef<KeyboardAwareScrollViewRef>(null);

  // A multiline field grows with every new line. Once the sheet has settled above the keyboard,
  // bring the caret back into view so the line being typed never slips underneath it.
  function keepCaretVisible() {
    setTimeout(() => scroller.current?.assureFocusedInputVisible(), 40);
  }

  useEffect(() => {
    if (!visible) return;
    setStep(1);
    setPrompt("");
    if (prefill) {
      setDraft((current) => ({ ...current, ...prefill }));
    }
  }, [visible, prefill]);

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

  function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
    return (
      <Pressable
        onPress={onPress}
        hitSlop={6}
        style={[styles.chip, { borderColor: selected ? colors.purple : colors.line, backgroundColor: selected ? colors.lilac : "transparent" }]}
      >
        <Text style={{ color: colors.ink, fontSize: 12, fontWeight: selected ? "800" : "600" }}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <StudioGlassSheet visible={visible} title={`${t("studio.createTitle")} · ${step}/${STEPS}`} onClose={onClose}>
      <KeyboardAwareScrollView ref={scroller} style={{ flex: 1 }} bottomOffset={20} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {step === 1 ? (
          <>
            <Text style={[styles.label, { color: colors.muted }]}>{t("studio.createIdea")}</Text>
            <TextInput value={draft.idea} onChangeText={(idea) => { setPresetId(null); patch({ idea }); }} multiline onContentSizeChange={keepCaretVisible} placeholder={t("studio.createIdeaPlaceholder")} placeholderTextColor={colors.faint} style={[styles.area, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
            <View style={styles.wrap}>
              {IDEA_KEYS.map((key) => (
                <Chip key={key} label={t(key)} selected={draft.idea === t(key)} onPress={() => { setPresetId(null); patch({ idea: t(key) }); }} />
              ))}
            </View>
          </>
        ) : null}
        {step === 2 ? (
          <>
            <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.style")}</Text>
            <View style={styles.wrap}>
              {MUSIC_GENRES.map((id) => (
                <Chip key={id} label={t(GENRE_LABEL[id])} selected={draft.genre === id} onPress={() => patch({ genre: id as MusicGenre })} />
              ))}
            </View>
            <Text style={[styles.label, { color: colors.muted }]}>{t("studio.mood")}</Text>
            <View style={styles.wrap}>
              {MOOD_KEYS.map((key) => (
                <Chip key={key} label={t(key)} selected={draft.mood === t(key)} onPress={() => patch({ mood: t(key) })} />
              ))}
            </View>
            <Text style={[styles.label, { color: colors.muted }]}>{t("studio.era")}</Text>
            <View style={styles.wrap}>
              {ERA_KEYS.map((key) => (
                <Chip key={key} label={t(key)} selected={draft.era === t(key)} onPress={() => patch({ era: t(key) })} />
              ))}
            </View>
            <Text style={[styles.label, { color: colors.muted }]}>{t("ambient.presets")}</Text>
            <View style={styles.wrap}>
              {STUDIO_PRESETS.map((preset) => (
                <Chip
                  key={preset.id}
                  label={t(preset.labelKey)}
                  selected={presetId === preset.id}
                  onPress={() => {
                    setPresetId(preset.id);
                    patch({ idea: preset.prompt, genre: preset.genre, instrumental: Boolean(preset.instrumental) });
                  }}
                />
              ))}
            </View>
          </>
        ) : null}
        {step === 3 ? (
          <>
            <View style={styles.wrap}>
              <Chip label={t("ambient.vocalsLyrics")} selected={!draft.instrumental} onPress={() => patch({ instrumental: false })} />
              <Chip label={t("ambient.instrumental")} selected={draft.instrumental} onPress={() => patch({ instrumental: true })} />
            </View>
            {!draft.instrumental ? (
              <View style={styles.wrap}>
                {VOCAL_STYLES.map((style) => (
                  <Chip key={style.id} label={t(style.labelKey)} selected={draft.vocalStyle === style.value} onPress={() => patch({ vocalStyle: style.value })} />
                ))}
              </View>
            ) : null}
            <View style={styles.wrap}>
              {["[Verse]", "[Chorus]", "[Bridge]"].map((marker) => (
                <Chip key={marker} label={marker} onPress={() => patch({ lyrics: `${draft.lyrics}${draft.lyrics ? "\n" : ""}${marker}\n` })} />
              ))}
              <Chip label={writing ? t("studio.writingLyrics") : t("studio.writeLyrics")} selected onPress={() => void writeLyrics()} />
            </View>
            <TextInput value={draft.lyrics} onChangeText={(lyrics) => patch({ lyrics })} multiline onContentSizeChange={keepCaretVisible} placeholder={t("ambient.lyricsPlaceholder")} placeholderTextColor={colors.faint} style={[styles.area, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper, minHeight: 160 }]} />
          </>
        ) : null}
        {step === 4 ? (
          <>
            <View style={styles.wrap}>
              {DURATION_OPTIONS.map((option) => (
                <Chip key={option.ms} label={t(option.labelKey)} selected={draft.durationMs === option.ms} onPress={() => patch({ durationMs: option.ms })} />
              ))}
            </View>
            <TextInput value={draft.bpm} onChangeText={(bpm) => patch({ bpm })} keyboardType="number-pad" placeholder={t("studio.optionalBpm")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
            <TextInput value={draft.key} onChangeText={(key) => patch({ key })} placeholder={t("studio.optionalKey")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]} />
          </>
        ) : null}
        {step === 5 ? (
          <>
            <Text style={[styles.label, { color: colors.muted }]}>{t("studio.reviewPrompt")}</Text>
            <TextInput value={prompt || assembled} onChangeText={setPrompt} multiline onContentSizeChange={keepCaretVisible} style={[styles.area, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper, minHeight: 180 }]} />
            {busy ? (
              <View style={styles.progress}>
                <ActivityIndicator color={colors.purple} />
                <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("studio.generating")}</Text>
              </View>
            ) : null}
          </>
        ) : null}
      </KeyboardAwareScrollView>
      <View style={styles.footer}>
        <Pressable disabled={step === 1} onPress={() => setStep((current) => Math.max(1, current - 1))} style={[styles.nav, { borderColor: colors.line, opacity: step === 1 ? 0.4 : 1 }]}>
          <Text style={{ color: colors.ink, fontWeight: "700" }}>{t("studio.back")}</Text>
        </Pressable>
        {step < 5 ? (
          <Pressable onPress={goNext} style={[styles.nav, { backgroundColor: colors.purple, borderColor: colors.purple }]}>
            <Text style={{ color: "#fff", fontWeight: "800" }}>{t("studio.next")}</Text>
          </Pressable>
        ) : (
          <Pressable disabled={busy} onPress={() => void onGenerate(draft, (prompt || assembled).trim())} style={[styles.nav, { backgroundColor: colors.purple, borderColor: colors.purple, flex: 1 }]}>
            <Text style={{ color: "#fff", fontWeight: "800" }}>{t("studio.generate")}</Text>
          </Pressable>
        )}
      </View>
    </StudioGlassSheet>
  );
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 12, paddingBottom: 24 },
  label: { fontSize: 12, fontWeight: "700" },
  area: { borderWidth: 1, borderRadius: 14, minHeight: 110, maxHeight: 220, padding: 12, textAlignVertical: "top" },
  input: { borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, minHeight: 40 },
  footer: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 16, gap: 12, paddingBottom: 8 },
  nav: { minHeight: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 16, alignItems: "center", justifyContent: "center" },
  progress: { flexDirection: "row", gap: 10, alignItems: "center", marginTop: 8 },
});
