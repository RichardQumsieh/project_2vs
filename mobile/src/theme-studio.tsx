import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { BlurView } from "expo-blur";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { parseGeneratedTheme, readSavedTheme, type GeneratedTheme, type SavedTheme } from "../../frontend/lib/themes/tokens";
import { API_URL, ApiError, api } from "./api";
import {
  APP_ICON_VARIANTS,
  getActiveAppIcon,
  applyCustomIconBadge,
  clearCustomIconBadge,
  customIconDisplayUri,
  isPinShortcutSupported,
  useCustomIconBadge,
  pinAiIconShortcut,
  setActiveAppIcon,
  setCustomIconShownInApp,
  type AppIconId,
} from "./app-icons";
import {
  ACCENT_SWATCHES,
  CHAT_COLOR_PRESETS,
  INCOMING_DARK_SWATCHES,
  INCOMING_LIGHT_SWATCHES,
  OUTGOING_SWATCHES,
  type ChatBubbleStyleId,
  type ChatColorConfig,
} from "./chat-colors-model";
import { setChatColors, useChatColors } from "./chat-colors-store";
import {
  LiveScene,
  SampleChatPreview,
  StaticPresetScene,
  WallpaperPreviewModal,
} from "./chat-live-bg";
import {
  CHAT_LIVE_BG_TEMPLATES,
  STATIC_WALLPAPER_PRESETS,
  wallpaperChoiceKey,
  wallpaperChoiceLabel,
  type ChatWallpaperChoice,
  type CustomLiveBgSpec,
} from "./chat-live-bg-model";
import {
  getGlobalChatWallpaper,
  loadGlobalChatWallpaper,
  loadSavedWallpapers,
  saveCustomWallpaper,
  setGlobalChatWallpaper,
  subscribeGlobalChatWallpaper,
} from "./chat-live-bg-store";
import { t } from "./i18n";
import { PressableScale } from "./motion";
import { markQuest } from "./quest-store";
import { withExternalActivity } from "./app-lock";
import { GlassOrbs } from "./chat-glass";
import { useColors } from "./theme";
import { saveChromeTheme } from "./theme-preference";
import { useMobileTheme } from "./theme-provider";

type StudioTab = "wallpapers" | "colors" | "icons" | "saved";
type AiDesignKind = "full" | "live-wallpaper" | "static-wallpaper" | "icon" | "colors";

type AiDraft = {
  name: string;
  summary: string;
  source: string;
  notice?: string;
  imageNotice?: string;
  theme: GeneratedTheme | null;
  liveWallpaper: CustomLiveBgSpec;
  chatColors: ChatColorConfig;
  matchedLauncherIcon: AppIconId;
  staticWallpaperUri?: string;
  iconAssetUri?: string;
  kind: AiDesignKind;
};

const AI_PROMPTS = [
  "Northern lights over a quiet fjord",
  "Warm desert sunset in Amman",
  "Cyberpunk Tokyo neon rain",
  "Minimalist sage botanical silk",
  "Golden champagne evening bokeh",
];

const AI_REFINES = ["More vibrant", "Darker", "Softer", "Faster motion", "Calmer", "Warmer"];

const BUBBLE_SHAPES: readonly { id: ChatBubbleStyleId; label: string }[] = [
  { id: "rounded", label: "Rounded" },
  { id: "soft", label: "Soft" },
  { id: "cloud", label: "Cloud" },
  { id: "square", label: "Crisp" },
];

function errorMessage(error: unknown) {
  if (error instanceof ApiError && error.code === "theme_storage") {
    return "Themes are not ready on the server yet. Run npx prisma db push on the server, then try again.";
  }
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}

function defaultColorConfig(): ChatColorConfig {
  return CHAT_COLOR_PRESETS[0]!.config;
}

export function ThemeStudio({ cookie }: { cookie: string }) {
  const colors = useColors();
  const themes = useMobileTheme();
  const chatColors = useChatColors();
  const insets = useSafeAreaInsets();
  const isDark = colors.scheme === "dark";

  const [tab, setTab] = useState<StudioTab>("wallpapers");
  const [previewDark, setPreviewDark] = useState(isDark);
  const [globalWallpaper, setGlobalWallpaperState] = useState<ChatWallpaperChoice | null>(() => getGlobalChatWallpaper());
  const [savedWallpapers, setSavedWallpapers] = useState<ChatWallpaperChoice[]>([]);
  const [previewChoice, setPreviewChoice] = useState<ChatWallpaperChoice | null>(null);

  const [activeIcon, setActiveIcon] = useState<AppIconId>("default");
  // Shared live state, so the card, the launch screen and the header stay in sync.
  const customBadge = useCustomIconBadge();
  const [pinSupported, setPinSupported] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [iconBusy, setIconBusy] = useState(false);

  const [mine, setMine] = useState<SavedTheme[]>([]);
  const [gallery, setGallery] = useState<SavedTheme[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // AI Designer state
  const [aiOpen, setAiOpen] = useState(false);
  const [aiKind, setAiKind] = useState<AiDesignKind>("full");
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiRefine, setAiRefine] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiDraft, setAiDraft] = useState<AiDraft | null>(null);
  const [aiPreviewMode, setAiPreviewMode] = useState<"live" | "static">("live");

  const loadAll = useCallback(async () => {
    const [wp, savedWp, icon] = await Promise.all([
      loadGlobalChatWallpaper(),
      loadSavedWallpapers(),
      getActiveAppIcon(),
    ]);
    setGlobalWallpaperState(wp);
    setSavedWallpapers(savedWp);
    setActiveIcon(icon);

    try {
      const [owned, community] = await Promise.all([api.myThemes(cookie), api.themeGallery("", cookie)]);
      setMine(owned.themes.flatMap((item) => {
        const saved = readSavedTheme(item);
        return saved ? [saved] : [];
      }));
      setGallery(community.themes.flatMap((item) => {
        const saved = readSavedTheme(item);
        return saved ? [saved] : [];
      }));
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, [cookie]);

  useEffect(() => {
    void loadAll();
    const unsub = subscribeGlobalChatWallpaper((next) => setGlobalWallpaperState(next));
    return unsub;
  }, [loadAll]);

  useEffect(() => {
    setPreviewDark(isDark);
  }, [isDark]);

  const currentWallpaperKey = wallpaperChoiceKey(globalWallpaper);
  const activeColors = chatColors ?? defaultColorConfig();

  async function applyGlobalWallpaper(choice: ChatWallpaperChoice | null) {
    setError("");
    const next = choice && choice.kind !== "none" ? choice : null;
    await setGlobalChatWallpaper(next);
    setGlobalWallpaperState(next);
    setNotice(next ? `"${wallpaperChoiceLabel(next)}" applied to all chats.` : "Restored default chat background for all chats.");
  }

  async function updateColors(next: ChatColorConfig | null) {
    void Haptics.selectionAsync().catch(() => undefined);
    await setChatColors(next);
    setNotice(next ? "Chat colours updated across all chats." : "Restored default chat colours.");
  }

  async function pickLauncherIcon(id: AppIconId) {
    setIconBusy(true);
    setError("");
    try {
      const res = await setActiveAppIcon(id);
      if (res.ok) {
        setActiveIcon(id);
        setNotice(res.message);
      } else {
        setNotice(res.message);
      }
    } finally {
      setIconBusy(false);
    }
  }

  async function runAiDesign(refineText?: string) {
    const trimmedPrompt = aiPrompt.trim();
    if (trimmedPrompt.length < 2) {
      setAiError("Describe a mood, scene, or colour palette first.");
      return;
    }
    setAiBusy(true);
    setAiError("");
    try {
      const refine = (refineText ?? aiRefine).trim();
      const res = await api.aiDesignTheme(
        {
          prompt: trimmedPrompt,
          kind: aiKind,
          ...(refine ? { refine } : {}),
          ...(aiDraft?.theme ? { previous: aiDraft.theme } : {}),
        },
        cookie,
      );
      const parsedTheme = parseGeneratedTheme(res.theme);
      const staticUri = res.staticWallpaperPath ? API_URL + res.staticWallpaperPath : undefined;
      const iconUri = res.iconAssetPath ? API_URL + res.iconAssetPath : undefined;
      setAiDraft({
        name: res.name,
        summary: res.summary,
        source: res.source,
        notice: res.notice,
        imageNotice: res.imageNotice,
        theme: parsedTheme,
        liveWallpaper: res.liveWallpaper,
        chatColors: res.chatColors,
        matchedLauncherIcon: res.matchedLauncherIcon,
        staticWallpaperUri: staticUri,
        iconAssetUri: iconUri,
        kind: aiKind,
      });
      setAiPreviewMode(aiKind === "static-wallpaper" && staticUri ? "static" : "live");
      setAiRefine("");
      markQuest("theme");
    } catch (cause) {
      setAiError(errorMessage(cause));
    } finally {
      setAiBusy(false);
    }
  }

  async function applyAiDraft() {
    if (!aiDraft) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);

    if (aiDraft.kind === "static-wallpaper" && aiDraft.staticWallpaperUri) {
      const wp: ChatWallpaperChoice = { kind: "static-image", uri: aiDraft.staticWallpaperUri, name: aiDraft.name };
      await applyGlobalWallpaper(wp);
      setSavedWallpapers(await saveCustomWallpaper(wp));
    } else if (aiDraft.kind === "live-wallpaper" || aiDraft.kind === "full") {
      const wp: ChatWallpaperChoice = aiPreviewMode === "static" && aiDraft.staticWallpaperUri
        ? { kind: "static-image", uri: aiDraft.staticWallpaperUri, name: aiDraft.name }
        : { kind: "custom-live", spec: aiDraft.liveWallpaper };
      await applyGlobalWallpaper(wp);
      setSavedWallpapers(await saveCustomWallpaper(wp));
    }

    if (aiDraft.kind === "colors" || aiDraft.kind === "full") {
      await setChatColors(aiDraft.chatColors);
    }

    if (aiDraft.kind === "icon" && aiDraft.iconAssetUri) {
      const badge = await applyCustomIconBadge({
        uri: aiDraft.iconAssetUri,
        name: aiDraft.name,
        matchedLauncherIcon: aiDraft.matchedLauncherIcon,
      });
      setTab("icons");
      setNotice(`"${aiDraft.name}" is now your AI icon inside Sophia. Android can't swap the home-screen app icon for an AI image, so use "Add to home screen" on the Icons tab to place it there as a shortcut.`);
      setAiOpen(false);
      return;
    }

    setNotice(`Applied "${aiDraft.name}" to your chats.`);
    setAiOpen(false);
  }

  async function saveAiDraftToMyThemes() {
    if (!aiDraft) return;
    setAiBusy(true);
    setAiError("");
    try {
      if (aiDraft.theme) {
        await api.saveTheme({ prompt: aiPrompt.trim() || aiDraft.name, theme: aiDraft.theme }, cookie);
      }
      const wp: ChatWallpaperChoice = aiPreviewMode === "static" && aiDraft.staticWallpaperUri
        ? { kind: "static-image", uri: aiDraft.staticWallpaperUri, name: aiDraft.name }
        : { kind: "custom-live", spec: aiDraft.liveWallpaper };
      setSavedWallpapers(await saveCustomWallpaper(wp));
      if (aiDraft.iconAssetUri && aiDraft.kind === "icon") {
        const badge = await applyCustomIconBadge({
          uri: aiDraft.iconAssetUri,
          name: aiDraft.name,
          matchedLauncherIcon: aiDraft.matchedLauncherIcon,
        });
      }
      await loadAll();
      setNotice(`Saved "${aiDraft.name}" to My themes.`);
      setAiOpen(false);
    } catch (cause) {
      setAiError(errorMessage(cause));
    } finally {
      setAiBusy(false);
    }
  }

  async function applySavedCloudTheme(id: string) {
    try {
      await api.applyTheme({ themeId: id, scope: "app" }, cookie);
      themes.setPreview(null);
      await themes.refresh();
      setNotice(t("themeStudio.appliedAcrossSophiaThis"));
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  useEffect(() => {
    let alive = true;
    if (Platform.OS !== "android") return;
    void isPinShortcutSupported().then((ok) => {
      if (alive) setPinSupported(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function addAiIconToHomeScreen() {
    if (!customBadge || pinBusy) return;
    setPinBusy(true);
    try {
      // The launcher shows its own confirmation, which briefly backgrounds Sophia; don't let the app lock treat that as leaving.
      const result = await withExternalActivity(() => pinAiIconShortcut(customBadge));
      setNotice(result.message);
    } finally {
      setPinBusy(false);
    }
  }

  async function toggleAiIconInApp(show: boolean) {
    await setCustomIconShownInApp(show);
    setNotice(show ? "Your AI icon now shows on the launch screen and in the header." : "Sophia's default mark is back inside the app. Your AI icon stays saved.");
  }

  async function removeAiIcon() {
    await clearCustomIconBadge();
    setNotice("AI icon removed. A shortcut already on your home screen can be removed there like any other shortcut.");
  }

  async function restoreAllDefaults() {
    await saveChromeTheme("floating");
    await setGlobalChatWallpaper(null);
    await setChatColors(null);
    themes.setPreview(null);
    try {
      await api.clearAppliedTheme({ scope: "app" }, cookie);
      await themes.refresh();
    } catch {
      // ignore if server has no applied theme
    }
    setNotice("Restored Sophia's default wallpaper and colours.");
  }

  const aiPreviewWallpaper: ChatWallpaperChoice | null = useMemo(() => {
    if (!aiDraft) return null;
    if (aiPreviewMode === "static" && aiDraft.staticWallpaperUri) {
      return { kind: "static-image", uri: aiDraft.staticWallpaperUri, name: aiDraft.name };
    }
    return { kind: "custom-live", spec: aiDraft.liveWallpaper };
  }, [aiDraft, aiPreviewMode]);

  const cardBg = colors.paper;
  const borderCol = colors.line;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAwareScrollView
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.scroll}
      >
        {/* Header */}
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.heading, { color: colors.ink }]}>{t("app.themes")}</Text>
            <Text style={{ color: colors.muted, fontSize: 13 }}>
              Wallpapers, app icons, chat colours, and AI design
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Toggle light or dark preview"
            onPress={() => setPreviewDark((v) => !v)}
            style={[styles.pillToggle, { backgroundColor: cardBg, borderColor: borderCol }]}
          >
            <Ionicons name={previewDark ? "moon" : "sunny"} size={14} color={colors.purple} />
            <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "600" }}>
              {previewDark ? "Dark" : "Light"}
            </Text>
          </Pressable>
        </View>

        {/* Prominent AI Designer CTA */}
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Open AI Theme Designer"
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            setAiError("");
            setAiOpen(true);
          }}
          style={[styles.aiBanner, { backgroundColor: colors.purple }]}
        >
          <View style={styles.aiBannerIcon}>
            <Ionicons name="sparkles" size={20} color="#FFFFFF" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.aiBannerTitle}>AI Theme Designer</Text>
            <Text style={styles.aiBannerSub}>
              Generate live or static wallpapers, icons & custom chat palettes
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.88)" />
        </PressableScale>

        {/* Live Chat Hero Preview */}
        <SampleChatPreview
          wallpaper={globalWallpaper}
          dark={previewDark}
          chatColors={chatColors}
          active={!aiOpen && previewChoice === null}
          height={216}
        />

        {!!notice && (
          <View style={[styles.banner, { backgroundColor: colors.lilac, borderColor: borderCol }]}>
            <Ionicons name="checkmark-circle" size={16} color={colors.purple} />
            <Text style={[styles.bannerText, { color: colors.ink }]}>{notice}</Text>
          </View>
        )}
        {!!error && (
          <View style={[styles.banner, { backgroundColor: colors.paper, borderColor: colors.red }]}>
            <Ionicons name="alert-circle" size={16} color={colors.red} />
            <Text style={[styles.bannerText, { color: colors.red }]}>{error}</Text>
          </View>
        )}

        {/* Segmented Tabs */}
        <View style={[styles.tabBar, { backgroundColor: cardBg, borderColor: borderCol }]}>
          {(
            [
              { id: "wallpapers", label: "Wallpapers", icon: "image-outline" },
              { id: "colors", label: "Colours", icon: "color-palette-outline" },
              { id: "icons", label: "Icons", icon: "apps-outline" },
              { id: "saved", label: "My Themes", icon: "bookmark-outline" },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setTab(item.id);
                }}
                style={[styles.tabBtn, active && { backgroundColor: colors.purple }]}
              >
                <Ionicons name={item.icon} size={14} color={active ? "#FFFFFF" : colors.muted} />
                <Text style={[styles.tabText, { color: active ? "#FFFFFF" : colors.muted }]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* TAB 1: WALLPAPERS */}
        {tab === "wallpapers" && (
          <View style={{ gap: 16 }}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: colors.ink }]}>Live Animated Wallpapers</Text>
              {globalWallpaper ? (
                <Pressable onPress={() => void applyGlobalWallpaper(null)}>
                  <Text style={{ color: colors.purple, fontSize: 12, fontWeight: "600" }}>Reset default</Text>
                </Pressable>
              ) : null}
            </View>
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: -10 }}>
              Tap any wallpaper to preview with sample bubbles and apply to all chats.
            </Text>

            <View style={styles.grid}>
              {CHAT_LIVE_BG_TEMPLATES.map((tpl) => {
                const choice: ChatWallpaperChoice = { kind: "live", templateId: tpl.id };
                const selected = currentWallpaperKey === wallpaperChoiceKey(choice);
                return (
                  <PressableScale
                    key={tpl.id}
                    accessibilityRole="button"
                    accessibilityLabel={tpl.name + " live wallpaper"}
                    onPress={() => setPreviewChoice(choice)}
                    style={[
                      styles.gridTile,
                      {
                        borderColor: selected ? colors.purple : borderCol,
                        borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
                      },
                    ]}
                  >
                    <LiveScene spec={tpl} dark={previewDark} active={!aiOpen && previewChoice === null} preview />
                    <View style={styles.liveChip}>
                      <Ionicons name="sparkles" size={10} color="#FFFFFF" />
                      <Text style={styles.liveChipText}>Live</Text>
                    </View>
                    {selected ? (
                      <View style={[styles.checkBadge, { backgroundColor: colors.purple }]}>
                        <Ionicons name="checkmark" size={12} color="#FFFFFF" />
                      </View>
                    ) : null}
                    <View style={styles.gridScrim}>
                      <Text numberOfLines={1} style={styles.gridTitle}>{tpl.name}</Text>
                      <Text numberOfLines={1} style={styles.gridSub}>{tpl.subtitle}</Text>
                    </View>
                  </PressableScale>
                );
              })}
            </View>

            <Text style={[styles.sectionTitle, { color: colors.ink }]}>Static Wallpapers</Text>
            <View style={styles.grid}>
              {STATIC_WALLPAPER_PRESETS.map((preset) => {
                const choice: ChatWallpaperChoice = { kind: "static-preset", presetId: preset.id };
                const selected = currentWallpaperKey === wallpaperChoiceKey(choice);
                return (
                  <PressableScale
                    key={preset.id}
                    accessibilityRole="button"
                    accessibilityLabel={preset.name + " static wallpaper"}
                    onPress={() => setPreviewChoice(choice)}
                    style={[
                      styles.gridTile,
                      {
                        borderColor: selected ? colors.purple : borderCol,
                        borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
                      },
                    ]}
                  >
                    <StaticPresetScene preset={preset} dark={previewDark} />
                    {selected ? (
                      <View style={[styles.checkBadge, { backgroundColor: colors.purple }]}>
                        <Ionicons name="checkmark" size={12} color="#FFFFFF" />
                      </View>
                    ) : null}
                    <View style={styles.gridScrim}>
                      <Text numberOfLines={1} style={styles.gridTitle}>{preset.name}</Text>
                      <Text numberOfLines={1} style={styles.gridSub}>{preset.subtitle}</Text>
                    </View>
                  </PressableScale>
                );
              })}
            </View>
          </View>
        )}

        {/* TAB 2: CHAT COLOURS */}
        {tab === "colors" && (
          <View style={{ gap: 16 }}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: colors.ink }]}>Colour Presets</Text>
              {chatColors ? (
                <Pressable onPress={() => void updateColors(null)}>
                  <Text style={{ color: colors.purple, fontSize: 12, fontWeight: "600" }}>Reset default</Text>
                </Pressable>
              ) : null}
            </View>

            <View style={styles.presetGrid}>
              {CHAT_COLOR_PRESETS.map((preset) => {
                const selected = chatColors?.presetId === preset.id;
                const outBg = previewDark ? preset.config.outgoingDark : preset.config.outgoingLight;
                const inBg = previewDark ? preset.config.incomingDark : preset.config.incomingLight;
                const acc = previewDark ? preset.config.accentDark : preset.config.accentLight;
                return (
                  <PressableScale
                    key={preset.id}
                    onPress={() => void updateColors(preset.config)}
                    style={[
                      styles.presetCard,
                      {
                        backgroundColor: cardBg,
                        borderColor: selected ? colors.purple : borderCol,
                        borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
                      },
                    ]}
                  >
                    <View style={styles.swatchPair}>
                      <View style={[styles.swatchDot, { backgroundColor: outBg }]} />
                      <View style={[styles.swatchDot, { backgroundColor: inBg, borderWidth: 1, borderColor: borderCol }]} />
                      <View style={[styles.swatchDot, { backgroundColor: acc }]} />
                    </View>
                    <Text numberOfLines={1} style={[styles.presetName, { color: colors.ink }]}>{preset.name}</Text>
                    <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11 }}>{preset.subtitle}</Text>
                  </PressableScale>
                );
              })}
            </View>

            <View style={[styles.panel, { backgroundColor: cardBg, borderColor: borderCol }]}>
              <Text style={[styles.panelTitle, { color: colors.ink }]}>Outgoing bubble</Text>
              <View style={styles.swatchRow}>
                {OUTGOING_SWATCHES.map((hex) => {
                  const selected = (previewDark ? activeColors.outgoingDark : activeColors.outgoingLight) === hex;
                  return (
                    <Pressable
                      key={hex}
                      onPress={() =>
                        void updateColors({
                          ...activeColors,
                          presetId: undefined,
                          ...(previewDark ? { outgoingDark: hex, outgoingDarkEnd: hex } : { outgoingLight: hex, outgoingLightEnd: hex }),
                        })
                      }
                      style={[
                        styles.colorCircle,
                        { backgroundColor: hex, borderColor: selected ? colors.ink : "transparent" },
                      ]}
                    />
                  );
                })}
              </View>

              <Text style={[styles.panelTitle, { color: colors.ink, marginTop: 10 }]}>Incoming bubble</Text>
              <View style={styles.swatchRow}>
                {(previewDark ? INCOMING_DARK_SWATCHES : INCOMING_LIGHT_SWATCHES).map((hex) => {
                  const selected = (previewDark ? activeColors.incomingDark : activeColors.incomingLight) === hex;
                  return (
                    <Pressable
                      key={hex}
                      onPress={() =>
                        void updateColors({
                          ...activeColors,
                          presetId: undefined,
                          ...(previewDark ? { incomingDark: hex } : { incomingLight: hex }),
                        })
                      }
                      style={[
                        styles.colorCircle,
                        { backgroundColor: hex, borderColor: selected ? colors.purple : borderCol },
                      ]}
                    />
                  );
                })}
              </View>

              <Text style={[styles.panelTitle, { color: colors.ink, marginTop: 10 }]}>Accent colour</Text>
              <View style={styles.swatchRow}>
                {ACCENT_SWATCHES.map((hex) => {
                  const selected = (previewDark ? activeColors.accentDark : activeColors.accentLight) === hex;
                  return (
                    <Pressable
                      key={hex}
                      onPress={() =>
                        void updateColors({
                          ...activeColors,
                          presetId: undefined,
                          ...(previewDark ? { accentDark: hex } : { accentLight: hex }),
                        })
                      }
                      style={[
                        styles.colorCircle,
                        { backgroundColor: hex, borderColor: selected ? colors.ink : "transparent" },
                      ]}
                    />
                  );
                })}
              </View>

              <Text style={[styles.panelTitle, { color: colors.ink, marginTop: 10 }]}>Bubble shape</Text>
              <View style={styles.shapeRow}>
                {BUBBLE_SHAPES.map((shape) => {
                  const selected = (activeColors.bubbleStyle ?? "rounded") === shape.id;
                  return (
                    <Pressable
                      key={shape.id}
                      onPress={() => void updateColors({ ...activeColors, bubbleStyle: shape.id })}
                      style={[
                        styles.shapeChip,
                        {
                          backgroundColor: selected ? colors.purple : colors.bg,
                          borderColor: selected ? colors.purple : borderCol,
                        },
                      ]}
                    >
                      <Text style={{ color: selected ? "#FFFFFF" : colors.ink, fontSize: 12, fontWeight: "600" }}>
                        {shape.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        )}

        {/* TAB 3: APP ICONS */}
        {tab === "icons" && (
          <View style={{ gap: 14 }}>
            <Text style={[styles.sectionTitle, { color: colors.ink }]}>Android Launcher Icons</Text>
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: -8 }}>
              Choose how Sophia appears on your home screen. Switching updates the Android launcher icon via activity-alias.
            </Text>

            <View style={styles.iconGrid}>
              {APP_ICON_VARIANTS.map((variant) => {
                const selected = activeIcon === variant.id;
                return (
                  <PressableScale
                    key={variant.id}
                    disabled={iconBusy}
                    onPress={() => void pickLauncherIcon(variant.id)}
                    style={[
                      styles.iconCard,
                      {
                        backgroundColor: cardBg,
                        borderColor: selected ? colors.purple : borderCol,
                        borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
                      },
                    ]}
                  >
                    <View style={[styles.appIconGlyph, { backgroundColor: variant.bgStart }]}>
                      <View style={[styles.appIconRing, { borderColor: variant.fg }]}>
                        <Ionicons name="sparkles" size={20} color={variant.fg} />
                      </View>
                    </View>
                    <Text numberOfLines={1} style={[styles.iconName, { color: colors.ink }]}>{variant.name}</Text>
                    <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11 }}>{variant.subtitle}</Text>
                    {selected ? (
                      <View style={[styles.checkBadge, { backgroundColor: colors.purple }]}>
                        <Ionicons name="checkmark" size={12} color="#FFFFFF" />
                      </View>
                    ) : null}
                  </PressableScale>
                );
              })}
            </View>

            <View
              style={[
                styles.aiIconCard,
                {
                  borderColor: isDark ? "rgba(255,255,255,0.14)" : "rgba(39,36,51,0.08)",
                  backgroundColor: isDark ? "rgba(24,22,34,0.62)" : "rgba(255,255,255,0.66)",
                },
              ]}
            >
              <GlassOrbs variant={1} />
              <BlurView pointerEvents="none" intensity={isDark ? 36 : 48} tint={isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
              <Text style={[styles.panelTitle, { color: colors.ink }]}>Your AI icon</Text>
              {customBadge ? (
                <>
                  <View style={styles.aiIconRow}>
                    <Image source={{ uri: customIconDisplayUri(customBadge) ?? customBadge.uri }} style={styles.aiIconPreview} resizeMode="cover" />
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text numberOfLines={1} style={{ color: colors.ink, fontWeight: "700", fontSize: 15 }}>{customBadge.name}</Text>
                      <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17 }}>
                        Android only lets an app use the icons built into it as its home-screen icon, so your AI icon can't replace the launcher icon above. Instead, add it to your home screen as a shortcut that opens Sophia, and show it inside Sophia.
                      </Text>
                    </View>
                  </View>

                  {pinSupported ? (
                    <PressableScale
                      disabled={pinBusy}
                      onPress={() => void addAiIconToHomeScreen()}
                      style={[styles.aiIconPrimary, { backgroundColor: colors.purple, opacity: pinBusy ? 0.6 : 1 }]}
                    >
                      {pinBusy ? <ActivityIndicator color="#FFFFFF" size="small" /> : <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />}
                      <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 14 }}>Add to home screen</Text>
                    </PressableScale>
                  ) : null}

                  <View style={[styles.aiIconToggleRow, { borderColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(39,36,51,0.07)" }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.ink, fontWeight: "600", fontSize: 14 }}>Show inside Sophia</Text>
                      <Text style={{ color: colors.muted, fontSize: 12 }}>On the launch screen and in the header.</Text>
                    </View>
                    <Switch
                      value={customBadge.showInApp !== false}
                      onValueChange={(value) => void toggleAiIconInApp(value)}
                      trackColor={{ true: colors.purple }}
                      accessibilityLabel="Show AI icon inside Sophia"
                    />
                  </View>

                  <PressableScale onPress={() => void removeAiIcon()} style={styles.aiIconRemove}>
                    <Ionicons name="trash-outline" size={16} color={colors.muted} />
                    <Text style={{ color: colors.muted, fontWeight: "600", fontSize: 13 }}>Remove AI icon</Text>
                  </PressableScale>
                </>
              ) : (
                <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17 }}>
                  Open the AI Theme Designer above and choose Icon to create an icon of Sophia in your own style. It can live on your home screen as a shortcut and appear inside Sophia.
                </Text>
              )}
            </View>
          </View>
        )}

        {/* TAB 4: MY THEMES */}
        {tab === "saved" && (
          <View style={{ gap: 14 }}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: colors.ink }]}>Saved AI Wallpapers</Text>
              <Pressable onPress={() => void restoreAllDefaults()}>
                <Text style={{ color: colors.purple, fontSize: 12, fontWeight: "600" }}>Restore defaults</Text>
              </Pressable>
            </View>

            {savedWallpapers.length === 0 ? (
              <View style={[styles.panel, { backgroundColor: cardBg, borderColor: borderCol }]}>
                <Text style={{ color: colors.muted, fontSize: 13 }}>
                  No custom AI wallpapers saved yet. Tap "AI Theme Designer" above to create one!
                </Text>
              </View>
            ) : (
              <View style={styles.grid}>
                {savedWallpapers.map((wp, idx) => {
                  const selected = currentWallpaperKey === wallpaperChoiceKey(wp);
                  return (
                    <PressableScale
                      key={wallpaperChoiceKey(wp) + "-" + idx}
                      onPress={() => setPreviewChoice(wp)}
                      style={[
                        styles.gridTile,
                        {
                          borderColor: selected ? colors.purple : borderCol,
                          borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
                        },
                      ]}
                    >
                      {wp.kind === "custom-live" ? (
                        <LiveScene spec={wp.spec} dark={previewDark} active={!aiOpen && previewChoice === null} preview />
                      ) : wp.kind === "static-image" ? (
                        <Image source={{ uri: wp.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                      ) : null}
                      <View style={styles.gridScrim}>
                        <Text numberOfLines={1} style={styles.gridTitle}>{wallpaperChoiceLabel(wp)}</Text>
                      </View>
                    </PressableScale>
                  );
                })}
              </View>
            )}

            <Text style={[styles.sectionTitle, { color: colors.ink }]}>My Cloud Themes</Text>
            {mine.length === 0 ? (
              <Text style={{ color: colors.muted, fontSize: 13 }}>No saved cloud themes yet.</Text>
            ) : (
              mine.map((item) => (
                <View key={item.id} style={[styles.savedRow, { backgroundColor: cardBg, borderColor: borderCol }]}>
                  <View style={[styles.savedSwatch, { backgroundColor: item.tokens.dark.primary }]}>
                    <Text style={{ fontSize: 16 }}>{item.emoji || "🎨"}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.ink, fontWeight: "700", fontSize: 14 }}>{item.name}</Text>
                    <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>
                      {item.prompt || "Custom theme"}
                    </Text>
                  </View>
                  <PressableScale
                    onPress={() => void applySavedCloudTheme(item.id)}
                    style={[styles.smallBtn, { backgroundColor: colors.purple }]}
                  >
                    <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "700" }}>Apply</Text>
                  </PressableScale>
                </View>
              ))
            )}

            {gallery.length > 0 ? (
              <>
                <Text style={[styles.sectionTitle, { color: colors.ink, marginTop: 6 }]}>Community Gallery</Text>
                {gallery.slice(0, 8).map((item) => (
                  <View key={item.id} style={[styles.savedRow, { backgroundColor: cardBg, borderColor: borderCol }]}>
                    <View style={[styles.savedSwatch, { backgroundColor: item.tokens.dark.accent }]}>
                      <Text style={{ fontSize: 16 }}>{item.emoji || "✨"}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.ink, fontWeight: "700", fontSize: 14 }}>{item.name}</Text>
                      <Text style={{ color: colors.muted, fontSize: 12 }}>{item.likeCount} likes</Text>
                    </View>
                    <PressableScale
                      onPress={() => void applySavedCloudTheme(item.id)}
                      style={[styles.smallBtn, { backgroundColor: colors.bg, borderColor: borderCol, borderWidth: 1 }]}
                    >
                      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>Apply</Text>
                    </PressableScale>
                  </View>
                ))}
              </>
            ) : null}
          </View>
        )}
      </KeyboardAwareScrollView>

      {/* Global Wallpaper Preview Modal */}
      <WallpaperPreviewModal
        visible={previewChoice !== null}
        choice={previewChoice}
        allowSingleChat={false}
        onClose={() => setPreviewChoice(null)}
        onApplyAll={(chosen) => void applyGlobalWallpaper(chosen)}
      />

      {/* AI Theme Designer Modal */}
      <Modal visible={aiOpen} animationType="slide" onRequestClose={() => setAiOpen(false)}>
        <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: Math.max(16, insets.top) }}>
          <View style={[styles.aiModalHeader, { borderBottomColor: borderCol }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.modalTitle, { color: colors.ink }]}>AI Theme Designer</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                Describe your look — Sophia builds live motion, art, icons & colours
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close AI Designer"
              onPress={() => setAiOpen(false)}
              style={[styles.closeCircle, { backgroundColor: cardBg }]}
            >
              <Ionicons name="close" size={18} color={colors.ink} />
            </Pressable>
          </View>

          <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={styles.aiModalScroll} keyboardShouldPersistTaps="handled">
            {/* Kind selector */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {(
                [
                  { id: "full", label: "Full Theme" },
                  { id: "live-wallpaper", label: "Live Wallpaper" },
                  { id: "static-wallpaper", label: "Static Art" },
                  { id: "icon", label: "Icon Emblem" },
                  { id: "colors", label: "Chat Colours" },
                ] as const
              ).map((item) => {
                const active = aiKind === item.id;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => setAiKind(item.id)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? colors.purple : cardBg,
                        borderColor: active ? colors.purple : borderCol,
                      },
                    ]}
                  >
                    <Text style={{ color: active ? "#FFFFFF" : colors.ink, fontSize: 12, fontWeight: "600" }}>
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Prompt input */}
            <TextInput
              value={aiPrompt}
              onChangeText={setAiPrompt}
              placeholder="e.g. Northern lights over dark water with emerald bubbles..."
              placeholderTextColor={colors.muted}
              multiline
              maxLength={220}
              style={[styles.aiInput, { backgroundColor: cardBg, borderColor: borderCol, color: colors.ink }]}
            />

            {/* Inspiration chips */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {AI_PROMPTS.map((idea) => (
                <Pressable
                  key={idea}
                  onPress={() => setAiPrompt(idea)}
                  style={[styles.ideaChip, { backgroundColor: cardBg, borderColor: borderCol }]}
                >
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{idea}</Text>
                </Pressable>
              ))}
            </ScrollView>

            <PressableScale
              disabled={aiBusy}
              onPress={() => void runAiDesign()}
              style={[styles.generateBtn, { backgroundColor: colors.purple, opacity: aiBusy ? 0.7 : 1 }]}
            >
              {aiBusy ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Ionicons name="sparkles" size={16} color="#FFFFFF" />
              )}
              <Text style={styles.generateBtnText}>
                {aiBusy ? "Designing with AI..." : aiDraft ? "Regenerate" : "Generate"}
              </Text>
            </PressableScale>

            {!!aiError && (
              <View style={[styles.banner, { backgroundColor: colors.paper, borderColor: colors.red }]}>
                <Ionicons name="alert-circle" size={16} color={colors.red} />
                <Text style={[styles.bannerText, { color: colors.red }]}>{aiError}</Text>
              </View>
            )}

            {/* Live AI Result Preview */}
            {aiDraft ? (
              <View style={{ gap: 12, marginTop: 4 }}>
                <View style={styles.sectionHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.sectionTitle, { color: colors.ink }]}>{aiDraft.name}</Text>
                    <Text style={{ color: colors.muted, fontSize: 12 }}>{aiDraft.summary}</Text>
                  </View>
                  {aiDraft.staticWallpaperUri ? (
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      <Pressable
                        onPress={() => setAiPreviewMode("live")}
                        style={[
                          styles.miniToggle,
                          { backgroundColor: aiPreviewMode === "live" ? colors.purple : cardBg, borderColor: borderCol },
                        ]}
                      >
                        <Text style={{ color: aiPreviewMode === "live" ? "#FFFFFF" : colors.ink, fontSize: 11, fontWeight: "700" }}>Live</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => setAiPreviewMode("static")}
                        style={[
                          styles.miniToggle,
                          { backgroundColor: aiPreviewMode === "static" ? colors.purple : cardBg, borderColor: borderCol },
                        ]}
                      >
                        <Text style={{ color: aiPreviewMode === "static" ? "#FFFFFF" : colors.ink, fontSize: 11, fontWeight: "700" }}>Static AI</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>

                {aiDraft.imageNotice ? (
                  <View style={[styles.banner, { backgroundColor: colors.lilac, borderColor: borderCol }]}>
                    <Ionicons name="information-circle-outline" size={16} color={colors.purple} />
                    <Text style={[styles.bannerText, { color: colors.ink }]}>{aiDraft.imageNotice}</Text>
                  </View>
                ) : null}

                {aiDraft.kind === "icon" && aiDraft.iconAssetUri ? (
                  <View style={[styles.panel, { backgroundColor: cardBg, borderColor: borderCol, alignItems: "center", gap: 10 }]}>
                    <Image source={{ uri: aiDraft.iconAssetUri }} style={{ width: 112, height: 112, borderRadius: 28 }} />
                    <Text style={{ color: colors.muted, fontSize: 12, textAlign: "center" }}>
                      Sophia stars in every AI icon. Use it inside Sophia and add it to your home screen as a shortcut; Android keeps the launcher icon itself among the built-in ones.
                    </Text>
                  </View>
                ) : (
                  <SampleChatPreview
                    wallpaper={aiPreviewWallpaper}
                    dark={previewDark}
                    chatColors={aiDraft.chatColors}
                    active={aiOpen}
                    height={230}
                  />
                )}

                {/* Refine / Iterate bar */}
                <Text style={{ color: colors.muted, fontSize: 12, fontWeight: "600" }}>Refine this design</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {AI_REFINES.map((chip) => (
                    <Pressable
                      key={chip}
                      disabled={aiBusy}
                      onPress={() => void runAiDesign(chip)}
                      style={[styles.ideaChip, { backgroundColor: cardBg, borderColor: borderCol }]}
                    >
                      <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "600" }}>{chip}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TextInput
                    value={aiRefine}
                    onChangeText={setAiRefine}
                    placeholder="Custom tweak (e.g. softer teal glow)..."
                    placeholderTextColor={colors.muted}
                    maxLength={120}
                    style={[styles.refineInput, { backgroundColor: cardBg, borderColor: borderCol, color: colors.ink }]}
                  />
                  <PressableScale
                    disabled={aiBusy || !aiRefine.trim()}
                    onPress={() => void runAiDesign(aiRefine)}
                    style={[styles.smallBtn, { backgroundColor: colors.purple, opacity: aiBusy || !aiRefine.trim() ? 0.5 : 1 }]}
                  >
                    <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "700" }}>Refine</Text>
                  </PressableScale>
                </View>

                {/* Apply / Save Actions */}
                <View style={{ flexDirection: "row", gap: 10, marginTop: 6 }}>
                  <PressableScale
                    disabled={aiBusy}
                    onPress={() => void saveAiDraftToMyThemes()}
                    style={[styles.actionBtn, { backgroundColor: cardBg, borderColor: borderCol, borderWidth: 1 }]}
                  >
                    <Text style={{ color: colors.ink, fontWeight: "700", fontSize: 14 }}>Save to My themes</Text>
                  </PressableScale>
                  <PressableScale
                    disabled={aiBusy}
                    onPress={() => void applyAiDraft()}
                    style={[styles.actionBtn, { backgroundColor: colors.purple }]}
                  >
                    <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 14 }}>{aiDraft?.kind === "icon" ? "Use this icon" : "Apply now"}</Text>
                  </PressableScale>
                </View>
              </View>
            ) : null}
          </KeyboardAwareScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 14, paddingBottom: 40 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  heading: { fontSize: 24, fontWeight: "800", letterSpacing: -0.3 },
  pillToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  aiBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 20,
  },
  aiBannerIcon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  aiBannerTitle: { color: "#FFFFFF", fontSize: 15, fontWeight: "800" },
  aiBannerSub: { color: "rgba(255,255,255,0.88)", fontSize: 12, marginTop: 2 },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 11,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  bannerText: { flex: 1, fontSize: 12.5, lineHeight: 17, fontWeight: "500" },
  tabBar: {
    flexDirection: "row",
    padding: 4,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 9,
    borderRadius: 12,
  },
  tabText: { fontSize: 12, fontWeight: "700" },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  sectionTitle: { fontSize: 16, fontWeight: "700" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  gridTile: {
    width: "48%",
    height: 138,
    borderRadius: 18,
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  liveChip: {
    position: "absolute",
    top: 8,
    left: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "rgba(6,8,18,0.52)",
  },
  liveChipText: { color: "#FFFFFF", fontSize: 10, fontWeight: "700" },
  gridScrim: { paddingHorizontal: 10, paddingVertical: 8, backgroundColor: "rgba(6,8,18,0.52)" },
  gridTitle: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  gridSub: { color: "rgba(255,255,255,0.8)", fontSize: 11 },
  checkBadge: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  presetGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  presetCard: {
    width: "48%",
    padding: 12,
    borderRadius: 16,
    gap: 4,
  },
  swatchPair: { flexDirection: "row", gap: 6, marginBottom: 4 },
  swatchDot: { width: 18, height: 18, borderRadius: 9 },
  presetName: { fontSize: 13.5, fontWeight: "700" },
  panel: {
    padding: 14,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  panelTitle: { fontSize: 13, fontWeight: "700" },
  swatchRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  colorCircle: { width: 30, height: 30, borderRadius: 15, borderWidth: 2 },
  shapeRow: { flexDirection: "row", gap: 8 },
  shapeChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
  },
  iconGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  iconCard: {
    width: "48%",
    padding: 14,
    borderRadius: 18,
    alignItems: "center",
    gap: 6,
  },
  appIconGlyph: {
    width: 58,
    height: 58,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  appIconRing: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  iconName: { fontSize: 13.5, fontWeight: "700" },
  customBadgeImg: { width: 54, height: 54, borderRadius: 14 },
  aiIconCard: {
    padding: 16,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth * 2,
    gap: 12,
    overflow: "hidden",
  },
  aiIconRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  aiIconPreview: { width: 76, height: 76, borderRadius: 20 },
  aiIconPrimary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 46,
    borderRadius: 14,
  },
  aiIconToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  aiIconRemove: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 40,
  },
  savedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  savedSwatch: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  smallBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  aiModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  modalTitle: { fontSize: 19, fontWeight: "800" },
  closeCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  aiModalScroll: { padding: 16, gap: 12, paddingBottom: 40 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  ideaChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  aiInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 13,
    minHeight: 84,
    fontSize: 14,
    textAlignVertical: "top",
  },
  refineInput: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  generateBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 13,
    borderRadius: 16,
  },
  generateBtnText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  miniToggle: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
});
