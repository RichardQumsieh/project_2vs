import React, { useEffect, useState } from "react";
import { markQuest } from "./quest-store";
import { Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { ApiError, api } from "./api";
import { parseGeneratedTheme, readSavedTheme, type GeneratedTheme, type SavedTheme } from "../../frontend/lib/themes/tokens";
import { useMobileTheme } from "./theme-provider";
import { saveChromeTheme } from "./theme-preference";
import { ActionButton, Card, Notice } from "./ui";
import { t } from "./i18n";

function message(error: unknown) {
  if (error instanceof ApiError && error.code === "theme_storage") {
    return "Themes are not ready on the server yet. From the backend folder, run npx prisma db push, then try again.";
  }
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}

const NOTICES: Record<string, string> = {
  model_auth: "The model API key was rejected. Sophia used a built-in palette. On the server, check SOPHIA_MODEL_API_KEY.",
  model_not_found: "The configured model was not found. Sophia used a built-in palette. Check SOPHIA_MODEL_NAME and SOPHIA_MODEL_BASE_URL.",
  model_invalid: "The model reply was not a usable theme. Sophia used a built-in palette instead.",
  model_unavailable: "The model did not respond. Sophia used a built-in palette so this theme can still be applied.",
  model_credits: "xAI says this key is out of credits or over its limit. Sophia used a built-in palette. Check billing at console.x.ai.",
};

const TWEAKS = ["darker", "lighter", "warmer", "cooler", "rounder"];

export function ThemeStudio({ cookie }: { cookie: string }) {
  const themes = useMobileTheme();
  const [prompt, setPrompt] = useState("Spider-Man, Tom Holland");
  const [tweak, setTweak] = useState("");
  const [draft, setDraft] = useState<GeneratedTheme | null>(null);
  const [source, setSource] = useState("");
  const [mine, setMine] = useState<SavedTheme[]>([]);
  const [gallery, setGallery] = useState<SavedTheme[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const [owned, community] = await Promise.all([api.myThemes(cookie), api.themeGallery("", cookie)]);
    setMine(owned.themes.flatMap((theme) => {
      const saved = readSavedTheme(theme);
      return saved ? [saved] : [];
    }));
    setGallery(community.themes.flatMap((theme) => {
      const saved = readSavedTheme(theme);
      return saved ? [saved] : [];
    }));
  }

  useEffect(() => {
    void load().catch((cause) => setError(message(cause)));
  }, [cookie]);

  async function generate() {
    setBusy(true);
    setError("");
    try {
      const result = await api.generateTheme({ prompt, ...(tweak.trim() ? { tweak } : {}), ...(draft ? { previous: draft } : {}) }, cookie);
      const theme = parseGeneratedTheme(result.theme);
      if (!theme) throw new Error("Sophia returned a theme this app could not read. Try generating again.");
      setDraft(theme);
      themes.setPreview(theme);
      setSource(result.source);
      markQuest("theme");
      const detail = result.notice ? NOTICES[result.notice] : "";
      setNotice(detail || (result.adjustments.length ? t("themeStudio.someColorsWereAdjusted") : t("themeStudio.previewIsLiveAcross")));
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      await api.saveTheme({ prompt, theme: draft }, cookie);
      await load();
      setNotice(t("themeStudio.savedToMyThemes"));
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  async function apply(id: string) {
    try {
      await api.applyTheme({ themeId: id, scope: "app" }, cookie);
      themes.setPreview(null);
      await themes.refresh();
      setNotice(t("themeStudio.appliedAcrossSophiaThis"));
    } catch (cause) {
      setError(message(cause));
    }
  }

  async function restoreDefault() {
    await saveChromeTheme("floating");
    themes.setPreview(null);
    try {
      await api.clearAppliedTheme({ scope: "app" }, cookie);
      await themes.refresh();
      setNotice(t("themeStudio.restoredSophiaSFloating"));
    } catch (cause) {
      setError(message(cause));
    }
  }

  const preview = draft?.light;
  return <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12 }}>
    <Text style={{ fontSize: 22 }}>{t("app.themes")}</Text>
    <Text>{t("themeStudio.describeALookSophia")}</Text>
    <TextInput value={prompt} onChangeText={setPrompt} maxLength={180} style={{ borderWidth: 1, borderRadius: 12, padding: 10, minHeight: 72 }} />
    <TextInput value={tweak} onChangeText={setTweak} placeholder="darker" maxLength={120} style={{ borderWidth: 1, borderRadius: 12, padding: 10 }} />
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {TWEAKS.map((value) => <Pressable key={value} onPress={() => setTweak(value)} style={{ borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 }}><Text>{value}</Text></Pressable>)}
    </View>
    <ActionButton title={draft ? t("sophiaCards.regenerate") : t("themeStudio.generate")} onPress={() => void generate()} busy={busy} />
    <ActionButton title={t("app.restoreSophiaDefault")} onPress={() => void restoreDefault()} secondary />
    <ActionButton title={t("themeStudio.saveToMyThemes")} onPress={() => void save()} disabled={!draft} secondary />
    {draft ? <ActionButton title={t("themeStudio.dismissPreview")} onPress={() => themes.setPreview(null)} secondary /> : null}
    {source === "mock" ? <Text>{t("themeStudio.previewBuiltOnThis")}</Text> : null}
    {source === "fallback" ? <Text>{t("themeStudio.theModelDidNot")}</Text> : null}
    {preview ? <Card>
      <Text style={{ color: preview.text }}>{draft?.emoji} {draft?.name}</Text>
      <View style={{ alignSelf: "flex-start", backgroundColor: preview.bubbleTheirs, borderRadius: draft?.cornerRadius, padding: 8, marginTop: 8 }}>
        <Text style={{ color: preview.textOnTheirs }}>{t("themeStudio.aMessageFromSomeone")}</Text>
      </View>
      <View style={{ alignSelf: "flex-end", backgroundColor: preview.bubbleMine, borderRadius: draft?.cornerRadius, padding: 8, marginTop: 8 }}>
        <Text style={{ color: preview.textOnMine }}>{t("themeStudio.yourReply")}</Text>
      </View>
    </Card> : null}
    {!!error && <Notice text={error} />}
    {!!notice && <Notice text={notice} tone="success" />}
    <Text style={{ fontWeight: "700" }}>{t("themeStudio.myThemes")}</Text>
    {mine.map((theme) => <Card key={theme.id}>
      <Text>{theme.emoji} {theme.name}</Text>
      <ActionButton title={t("themeStudio.useInTheApp")} onPress={() => void apply(theme.id)} secondary />
      <ActionButton title={theme.published ? t("themeStudio.unpublish") : t("themeStudio.publish")} onPress={() => void api.publishTheme(theme.id, !theme.published, cookie).then(load)} secondary />
    </Card>)}
    <Text style={{ fontWeight: "700" }}>{t("themeStudio.themeGallery")}</Text>
    {gallery.map((theme) => <Card key={theme.id}>
      <Text>{theme.emoji} {theme.name}</Text>
      <ActionButton title={t("themeStudio.install")} onPress={() => void api.installTheme(theme.id, cookie).then(load)} secondary />
      <ActionButton title={t("themeStudio.like")} onPress={() => void api.likeTheme(theme.id, cookie)} secondary />
      <ActionButton title={t("themeStudio.report")} onPress={() => void api.reportTheme(theme.id, cookie).then(() => setNotice(t("themeStudio.reported")))} secondary />
    </Card>)}
  </KeyboardAwareScrollView>;
}
