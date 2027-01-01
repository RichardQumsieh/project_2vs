import { Ionicons } from "@expo/vector-icons";
import * as Notifications from "expo-notifications";
import * as Haptics from "expo-haptics";
import React, { Suspense, lazy, memo, useCallback, useEffect, useRef, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import {
  AppState,
  ActivityIndicator,
  Alert,
  BackHandler,
  I18nManager,
  Image,
  FlatList,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  Share,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { KeyboardAvoidingView, KeyboardAwareScrollView, KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { AlertToastHost } from "./src/alert-toast-ui";
import { ConnectivityBanner } from "./src/connectivity-banner";
import * as SystemUI from "expo-system-ui";
import Animated, { Easing, FadeIn as RFadeIn, useAnimatedStyle, useSharedValue, withTiming , withRepeat, cancelAnimation} from "react-native-reanimated";
import { PageDeck, type DeckSide } from "./src/page-deck";
import { backFrom, recordOpen, type NavHistory, type NavPlace } from "./src/nav-history";
import { dismissKeyboard, useDismissKeyboardOnChange } from "./src/keyboard-dismiss";
import { ChatDive, useDiveBackdropStyle, useDiveProgress, type DiveOrigin } from "./src/chat-dive";
import { PressableScale, useReduceMotion } from "./src/motion";
import { playUi, prepareSounds, setSoundsEnabled, soundsEnabled, subscribeSounds } from "./src/sounds";
import { SophiaBookmark } from "./src/sophia-bookmark";
import { messagePreviewText } from "../frontend/lib/chat-payload";
import {
  applyAppLockSetting,
  bootstrapDevice,
  conversationPlaintext,
  isUnlocked,
  restoreRememberedDevice,
  wipeRememberedDevices,
} from "../frontend/lib/session";
import { api, ApiError, clearApiCookie, restoreApiCookie, setApiCookie, type Conversation, type SessionUser, type TotpSetup, type User } from "./src/api";
import { appLockEnabled } from "../frontend/lib/app-lock-policy";
import { AppLockGate } from "./src/app-lock-gate";
import { currentLockDelayMs, subscribeAppLockSetting, type LockDelayMs } from "./src/app-lock";
import { loadAppLock, loadLockDelayMs, saveAppLockEnabled, saveLockDelayMs } from "./src/app-lock-store";
import { setSessionRejectedHandler } from "./src/session-guard";
import { CallProvider, useCallControls } from "./src/call-session";
import { appLocale, dirIcon, restartForLanguage, saveAppLanguage, syncLayoutDirection, t, type CopyKey } from "./src/i18n";
import { APP_LANGUAGES, languageLabel, type AppLanguage } from "./src/i18n-core";
import { wipeDecryptedCache } from "./src/media-cache";
import { NativeThread } from "./src/native-thread";
import { useDrafts } from "./src/draft-store";
import { draftPreview } from "./src/draft-model";
import { NotificationSettings } from "./src/notification-settings";
import { UsageMeterCard } from "./src/usage-meter-card";
import { UsageScreen } from "./src/usage-screen";
import { BillingPaywallScreen } from "./src/billing-paywall-screen";
import { UpgradePromptModal } from "./src/upgrade-prompt-modal";
import { subscribeBillingNav, type UpgradePromptReason } from "./src/billing-nav";
import { EmailSecurityRow } from "./src/account-recovery";
import { AuthStory } from "./src/auth-story";
import { CheckForUpdatesRow, UpdateNoticeHost } from "./src/app-update-ui";
import { installedApp, requestUpdateSheet } from "./src/app-update-service";
import { installedLabel } from "./src/app-update";
import { registerBackgroundNotifications } from "./src/notification-task";
import { currentPushToken, registerPushOnSignIn } from "./src/push-registration";
import { useInAppAiIcon } from "./src/app-icons";
import { MobileThemeProvider, useMobileTheme } from "./src/theme-provider";
import { ThemeStudio } from "./src/theme-studio";
import { rememberQuickReply } from "../frontend/lib/notifications/reply-store";
import { FloatingBackdrop, useCalmMotion } from "./src/floating-backdrop";
import { useChromeTheme, useColors } from "./src/theme";
import { AppErrorBoundary } from "./src/app-error-boundary";
import { startReviewTracking } from "./src/review-prompt";
import { useScreenColors, type ScreenColors } from "./src/screen-colors";
import { BlurView } from "expo-blur";
import { saveChromeTheme, type ChromeTheme } from "./src/theme-preference";
import { PersonBadge } from "./src/person-badge";
import { ProfileCard } from "./src/profile-screen";
import { publishMyProfile, resetMyProfile, subscribeMyProfile } from "./src/profile-store";
import { StatusLine } from "./src/status-line";
import { statusLabel } from "../frontend/lib/profile-status";
import { avatarBackdropFor } from "./src/avatar-backdrop";
const LazyAvatarStage = lazy(() => import("./src/avatar-stage"));
import { getCharacter, useAvatarCharacter } from "./src/avatar-characters";
import { DEFAULT_FILL_FRAME, type AvatarFrame } from "./src/avatar-framing";
import { AvatarRoom } from "./src/avatar-room";
import { sophiaViewModeStore, useSophiaViewMode } from "./src/chat-mode";
import { avatarCharacterStore, type CharacterId } from "./src/avatar-characters";
import { sophiaConductor } from "./src/sophia-conductor";
import { avatarActionForPage, type AvatarAction } from "./src/avatar-director";
import type { SophiaActionDirective } from "./src/avatar-motion";
import { mergeInboxRows, mergeRequestRows } from "./src/inbox-rows";
import { SophiaMemoryScreen } from "./src/sophia-memory-screen";
import { InterviewHost } from "./src/interview-screen";
import { JourneysHost } from "./src/journeys-ui";
import { MomentsScreen } from "./src/moments-screen";
import { PulseScreen } from "./src/pulse-screen";
import { TimeCapsulesScreen } from "./src/time-capsules-screen";
import { SavedScreen } from "./src/saved-screen";
import { MyFilesScreen } from "./src/my-files-screen";
import { DailyYouScreen } from "./src/daily-you-screen";
import { HelpSupportScreen } from "./src/help-support-screen";
import { supportPushTarget } from "./src/help-support-model";
import { goBackWithinHelp, requestSupportTicket } from "./src/support-nav";
import { tLegal } from "./src/i18n-legal";
import { needsConsentPrompt } from "./src/legal-policies";
import { LegalReconsentModal } from "./src/legal-reconsent-modal";
import { PrivacyDataScreen } from "./src/privacy-data-screen";
import { ReportContentModal, type ReportTarget } from "./src/report-content-modal";
import { onOpenMyFilesRequest } from "./src/sophia-library-nav";
import { importLocalSongsOnce } from "./src/sophia-library-import";
import { SavedFeedbackHost } from "./src/saved-feedback-ui";
import { HorizonScreen } from "./src/horizon-screen";
import { WelcomeTourHost } from "./src/welcome-tour";
import { WelcomeBackHost } from "./src/companion-modal";
import { requestWelcomeTour } from "./src/welcome-tour-store";
import { TabBar, type TabSpec } from "./src/tab-bar";
import { TabPager } from "./src/tab-pager";
import { emitTabReselect, setTabBadge, subscribeTabReselect } from "./src/tab-events";
import { unreadTotal } from "./src/receipts-model";
import { subscribeChatRead, subscribeInboxRefresh } from "./src/chat-events";
import { ContactLinkPreview, MyQrSheet, QrScanner } from "./src/contact-qr-ui";
import { AddPeopleSheet } from "./src/add-people-screen";
import { NewGroupFlow } from "./src/new-group-flow";
import { GroupAvatar } from "./src/group-avatar";
import { MessageRequestsBanner, MessageRequestsSheet } from "./src/message-requests-sheet";
import { parseContactLink } from "./src/contact-qr";
import { ConnectedAppsScreen } from "./src/connected-apps-screen";
import { LoadingExperience } from "./src/loading-experience";
import { LivingStudio } from "./src/living-studio";
import { bindIdleAudioRelease } from "./src/idle-audio";
import { MusicQuickBar } from "./src/music-quick-bar";
import { CozyStudio } from "./src/cozy-studio";
import { GlobalMiniPlayer } from "./src/global-mini-player";
import { subscribeOpenMusicInStudio } from "./src/music-share-nav";
import { bootMusicRuntime, onMusicRuntime } from "./src/music-controller";
import { LivingStudioBuilder } from "./src/studio-screen";
import { requestOpenStudio, subscribeOpenStudio } from "./src/studio-nav";
import { requestChatBrief, requestChatInfo, requestChatJump, requestChatSearch, type InfoTabRequest } from "./src/chat-info-bridge";
import { clearLocalSearchIndex } from "./src/local-search";
import { clearAutoTranslateCache, setGlobalAutoTranslate, useAutoTranslateSettings } from "./src/auto-translate";
import { clearCloudTranslationCache } from "./src/chat-assist-api";
import { InboxSearch, type AiSearchTarget } from "./src/inbox-search";
import { headerActions, menuItems, type MenuItem } from "./src/chat-header-model";
import { AgentPersonaScreen, NegotiationsScreen } from "./src/agent-screens";
import { KnowledgeScreen } from "./src/knowledge-screen";
import { DailyBriefCard } from "./src/daily-brief-card";
import { GlowsRow } from "./src/glows-row";
import { SUBPAGE_TITLES, isSubpage as isSubpageOf, isTab, pageForNavTarget, type Page, type Tab } from "./src/app-pages";
import { opensLegacyLibrary, parseLayoutLink, requestSettings, subscribeSettingsRequest, takeSettingsRequest, type LayoutLink } from "./src/living-merge";
import { PUSH_MS, EASE_OUT_CURVE, type PushDirection } from "./src/page-transition";
import { directionCode, pageEntering, pageExiting } from "./src/page-transition-anim";
import { ProgressRing, QuestCard, QuestToast, QuestsScreen, useQuests } from "./src/quests-ui";
import { markQuest } from "./src/quest-store";
import { questProgress, type QuestId } from "./src/quests";
import type { NavTarget } from "../frontend/lib/living/ui-spec";
import { ActionButton, Avatar, C, Card, EmptyState, Eyebrow, FadeIn, Heading, Input, LoadingLine, Notice, RoundAction } from "./src/ui";

/** Header titles for settings sub-pages, translated at render. */
const SUBPAGE_TITLE_KEYS: Partial<Record<Page, CopyKey>> = {
  themes: "pages.themes",
  notifications: "pages.notifications",
  "sophia-memory": "pages.memory",
  "connected-apps": "pages.connectedApps",
  capsules: "capsule.title",
  saved: "saved.title",
  "my-files": "myFiles.title",
  agent: "pages.agent",
  negotiations: "pages.negotiations",
  knowledge: "pages.knowledge",
  quests: "pages.quests",
  usage: "pages.usage",
  help: "support.title",
  billing: "billing.title",
};

/** Inbox · Glows · Studio · Horizon · Pulse · You. The top-right avatar is a shortcut to the You tab. */
const TABS: TabSpec[] = [
  { id: "inbox", title: t("app.inbox"), icon: "chatbubbles-outline", selected: "chatbubbles" },
  { id: "moments", title: t("tabs.glows"), icon: "sparkles-outline", selected: "sparkles" },
  { id: "studio", title: t("tabs.studio"), icon: "construct-outline", selected: "construct" },
  { id: "horizon", title: t("tab.horizon"), icon: "compass-outline", selected: "compass" },
  { id: "pulse", title: t("tabs.pulse"), icon: "pulse-outline", selected: "pulse" },
  { id: "you", title: t("app.you"), icon: "person-circle-outline", selected: "person-circle" },
];
function deferAfterFirstPaint(fn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const raf = requestAnimationFrame(() => { timer = setTimeout(fn, 0); });
  return () => {
    cancelAnimationFrame(raf);
    if (timer !== null) clearTimeout(timer);
  };
}

function message(error: unknown) {
  return error instanceof Error ? error.message : t("app.somethingWrong");
}
function prettyTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}
function conversationName(item: Conversation) {
  return item.type === "GROUP" ? item.title || t("app.groupConversation") : item.peer?.displayName || `@${item.peer?.username || "person"}`;
}

export default function App() {
  useEffect(() => {
    return deferAfterFirstPaint(() => { prepareSounds(); });
  }, []);
  useEffect(() => bindIdleAudioRelease(), []);
  useEffect(() => startReviewTracking(), []);
  useEffect(() => {
    // Arabic lays the whole app out right to left. The native direction only changes on a reload,
    // so a mismatch (first Arabic start, or a language picked "for next time") reloads once.
    if (syncLayoutDirection()) void restartForLanguage().catch(() => undefined);
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AppErrorBoundary>
      <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
        <SafeAreaProvider><AppContent /><ConnectivityBanner /><UpdateNoticeHost /><AlertToastHost /></SafeAreaProvider>
      </KeyboardProvider>
      </AppErrorBoundary>
    </GestureHandlerRootView>
  );
}

function AppContent() {
  const [cookie, setCookie] = useState<string | null>(null);
  const [profile, setProfile] = useState<SessionUser | null>(null);
  const [booting, setBooting] = useState(true);
  const [page, setPage] = useState<Page>("inbox");
  const [legalPrompt, setLegalPrompt] = useState<{ visible: boolean; needsAgeGate: boolean }>({ visible: false, needsAgeGate: false });
  useEffect(() => {
    if (!cookie || !profile) {
      setLegalPrompt({ visible: false, needsAgeGate: false });
      return;
    }
    let active = true;
    api.legalConsent(cookie)
      .then((res) => {
        if (active && needsConsentPrompt(res)) {
          setLegalPrompt({ visible: true, needsAgeGate: Boolean(res.needsAgeGate) });
        }
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [cookie, profile]);
  const [activeTab, setActiveTab] = useState<Tab>("inbox");
  // Sophia is the first page; chats lie underneath and are reached by turning her page.
  const [deck, setDeck] = useState<DeckSide>("home");
  // Where each open sub-page was opened from, so Back returns there (see nav-history.ts).
  const navHistory = useRef<NavHistory>([]);
  const placeRef = useRef<NavPlace>({ deck: "home" });
  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [musicStudioOpen, setMusicStudioOpen] = useState(false);
  const [musicInitialFlow, setMusicInitialFlow] = useState<"none" | "now">("none");
  useEffect(() => {
    return deferAfterFirstPaint(() => { void bootMusicRuntime().catch(() => undefined); });
  }, []);
  useEffect(() => onMusicRuntime((runtime) => {
    if (runtime.studioOpen) setMusicStudioOpen(true);
  }), []);
  // Chat cards, the attach menu and You → Living Studio open the Studio page from anywhere.
  // An old Living canvas link (saved mini-app navigation, "library") opens Living Studio and scrolls to the
  // screens, mini-apps and themes that moved there.
  const [studioLibraryFocus, setStudioLibraryFocus] = useState(0);
  const openStudioRef = useRef<() => void>(() => undefined);
  openStudioRef.current = () => { setChatOpen(false); setDeck("app"); navigate("studio"); };
  useEffect(() => subscribeOpenStudio(() => openStudioRef.current()), []);
  const [chatOrigin, setChatOrigin] = useState<DiveOrigin | null>(null);
  // "My files" can be opened focused on one file from chat result cards or the music player.
  const [libraryFocus, setLibraryFocus] = useState<string | null>(null);
  const [billingOpenTopup, setBillingOpenTopup] = useState(false);
  const [upgradePrompt, setUpgradePrompt] = useState<UpgradePromptReason | null>(null);

  useEffect(() => {
    return subscribeBillingNav((ev) => {
      if (ev.kind === "open_paywall") {
        setBillingOpenTopup(false);
        setDeck("app");
        navigate("billing");
      } else if (ev.kind === "open_topup") {
        setBillingOpenTopup(true);
        setDeck("app");
        navigate("billing");
      } else if (ev.kind === "prompt") {
        setUpgradePrompt(ev.reason);
      }
    });
  }, [navigate]);
  const [aiSearchTarget, setAiSearchTarget] = useState<AiSearchTarget | null>(null);
  const openMyFilesRef = useRef<(focusId: string | null) => void>(() => undefined);
  openMyFilesRef.current = (focusId) => { setLibraryFocus(focusId); setChatOpen(false); setDeck("app"); navigate("my-files"); };
  useEffect(() => onOpenMyFilesRequest((request) => openMyFilesRef.current(request.focusId)), []);
  // Once per person: copy songs that were only kept on this phone into My files in the cloud.
  const libraryImportUser = cookie && profile ? profile.id : null;
  useEffect(() => {
    if (!cookie || !libraryImportUser) return;
    void importLocalSongsOnce(cookie, libraryImportUser);
  }, [cookie, libraryImportUser]);
  const dive = useDiveProgress();
  const diveBackdrop = useDiveBackdropStyle(dive);
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const [pushDirection, setPushDirection] = useState<PushDirection>("tab");
  // Same direction, readable by the leaving page's exit animation (see pageExiting).
  const pushDirectionSV = useSharedValue(directionCode("tab"));
  const setDirection = (next: PushDirection) => { pushDirectionSV.value = directionCode(next); setPushDirection(next); };
  // Bottom tab bar: floats over the content and slides away while a settings sub-page is open,
  // so the content area never jumps in height mid-transition.
  const [tabBarHeight, setTabBarHeight] = useState(72);
  const tabBarShown = useSharedValue(1);
  const motionEasing = Easing.bezier(EASE_OUT_CURVE[0], EASE_OUT_CURVE[1], EASE_OUT_CURVE[2], EASE_OUT_CURVE[3]);
  useEffect(() => {
    tabBarShown.value = withTiming(isSubpageOf(page) ? 0 : 1, { duration: reduceMotion ? 0 : PUSH_MS, easing: motionEasing });
  }, [page, reduceMotion]);
  const tabBarInsetStyle = useAnimatedStyle(() => ({ paddingBottom: tabBarShown.value * tabBarHeight }));
  // The tab pages stay mounted underneath a settings sub-page; they drift aside and dim as it slides over
  // (the same parallax the push used before), then hide so a see-through theme never shows them through it.
  const { width: windowWidth } = useWindowDimensions();
  const tabLayerStyle = useAnimatedStyle(() => {
    const covered = 1 - tabBarShown.value;
    const drift = reduceMotion ? 0 : (I18nManager.isRTL ? 1 : -1) * 0.3 * windowWidth * covered;
    return { opacity: covered > 0.995 ? 0 : reduceMotion ? 1 - covered : 1 - 0.3 * covered, transform: [{ translateX: drift }] };
  });
  const [avatarAction, setAvatarAction] = useState<AvatarAction>("idle");
  const [avatarAutomatic, setAvatarAutomatic] = useState(true);
  const [avatarDirectives, setAvatarDirectives] = useState<SophiaActionDirective[]>([]);
  const [avatarSpeech, setAvatarSpeech] = useState<{ text: string; startedAt: number } | null>(null);
  const [avatarFrame, setAvatarFrame] = useState<AvatarFrame>(DEFAULT_FILL_FRAME);
  const colors = useColors();
  const chrome = useChromeTheme();
  const calmMotion = useCalmMotion();

  const [bootError, setBootError] = useState(false);
  const [bootAttempt, setBootAttempt] = useState(0);
  const [pendingTour, setPendingTour] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);

  // Stay signed in and unlocked: restore the session and the keystore-sealed keys on every open.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        setBootError(false);
        // Load the (default OFF) App lock first so the key restore knows whether to run.
        await loadAppLock().catch(() => undefined);
        const saved = await restoreApiCookie();
        if (!saved) return;
        let response;
        try {
          response = await api.me(saved);
        } catch (error) {
          // Only a rejected session ends the stay-unlocked state. A flaky network must not sign anyone out.
          if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
            await wipeRememberedDevices().catch(() => undefined);
            await clearApiCookie().catch(() => undefined);
            return;
          }
          if (alive) setBootError(true);
          return;
        }
        // Reopen the E2EE keys from secure device storage. A failure leaves the one-time setup prompt in the chat.
        await restoreRememberedDevice(response).catch(() => undefined);
        if (alive) { setCookie(saved); setProfile(response.user); }
      } finally {
        if (alive) setBooting(false);
      }
    })();
    return () => { alive = false; };
  }, [bootAttempt]);

  const signIn = useCallback(async (session: string, password?: string, options?: { isNewUser?: boolean }) => {
    const response = await api.me(session);
    setApiCookie(session);
    await loadAppLock().catch(() => undefined);
    if (password) {
      // One-time key setup (new account or new device). It is best-effort: if it needs a history
      // recovery code, the chat shows the one-time setup step instead of blocking sign-in.
      try { await bootstrapDevice(password); } catch (error) { console.warn("[sophia-mobile] device key setup deferred", error instanceof Error ? error.message : error); }
    }
    setCookie(session);
    setProfile(response.user);
    setPendingTour(Boolean(options?.isNewUser));
    setPage("inbox"); setActiveTab("inbox"); setDeck("home"); navHistory.current = [];
  }, []);

  // A new photo, cover or status saved on the profile screen shows across the app at once.
  useEffect(() => subscribeMyProfile((next) => setProfile((current) => current && current.id === next.id ? { ...current, ...next } : current)), []);
  useEffect(() => { if (profile) publishMyProfile(profile); else resetMyProfile(); }, [profile?.id]);

  const signOut = useCallback(async () => {
    clearLocalSearchIndex();
    clearAutoTranslateCache();
    clearCloudTranslationCache();
    const session = cookie;
const token = currentPushToken();
    await wipeDecryptedCache().catch(() => undefined);
    // Sign-out wipes the stay-unlocked keys from the keystore as well as the in-memory keys.
    await wipeRememberedDevices().catch(() => undefined);
    setCookie(null); setProfile(null); setPage("inbox"); setActiveTab("inbox"); setDeck("home"); setActiveConversation(null); setChatOpen(false); navHistory.current = [];
    if (session && token) await api.unregisterPushDevice(token, session).catch(() => undefined);
    if (session) await api.logout(session).catch(() => undefined);
    await clearApiCookie().catch(() => undefined);
  }, [cookie]);

  // The server revoked this session (signed out elsewhere, password reset): wipe the keys and sign in again.
  useEffect(() => {
    if (!cookie) return;
    setSessionRejectedHandler(() => {
      void wipeDecryptedCache().catch(() => undefined);
      void wipeRememberedDevices().catch(() => undefined);
      void clearApiCookie().catch(() => undefined);
      setCookie(null); setProfile(null); setPage("inbox"); setActiveTab("inbox"); setDeck("home"); setActiveConversation(null); setChatOpen(false); navHistory.current = [];
    });
    return () => setSessionRejectedHandler(null);
  }, [cookie]);

  useEffect(() => {
    if (!cookie) return;
    void registerBackgroundNotifications();
    void registerPushOnSignIn(cookie);
    void api.clearNotificationBadge(cookie).then(() => Notifications.setBadgeCountAsync(0)).catch(() => undefined);
    const opened = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as { conversationId?: unknown; kind?: unknown };
      const conversationId = typeof data.conversationId === "string" ? data.conversationId : "";
      if (data.kind === "app-update") { requestUpdateSheet(); return; }
      const support = supportPushTarget(data);
      if (support) { setChatOpen(false); setDeck("app"); navigate("help"); requestSupportTicket(support.ticketId); return; }
      const reply = typeof response.userText === "string" ? response.userText.trim() : "";
      if (conversationId && reply) rememberQuickReply(conversationId, reply);
      if (!conversationId || data.kind === "call") return;
      void api.conversations(cookie).then((result) => {
        const match = result.conversations.find((item) => item.id === conversationId);
        if (!match) return;
        setChatOrigin(null);
        setActiveConversation(match);
        setChatOpen(true);
      }).catch(() => undefined);
    });
    return () => opened.remove();
  }, [cookie]);

  const effectivePage: Page = chatOpen ? "chat" : deck === "home" ? "avatar" : page;
  placeRef.current = deck === "home" ? { deck: "home" } : { deck: "app", page, tab: activeTab };
  useEffect(() => {
    if (!cookie) return;
    const conversationId = effectivePage === "chat" ? activeConversation?.id ?? null : null;
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void api.setNotificationPresence({ conversationId, foreground: true }, cookie).catch(() => undefined);
    }, 45_000);
    void api.setNotificationPresence({ conversationId, foreground: true }, cookie).catch(() => undefined);
    return () => {
      clearInterval(timer);
      void api.setNotificationPresence({ conversationId: null, foreground: false }, cookie).catch(() => undefined);
    };
  }, [cookie, effectivePage, activeConversation?.id]);

  useEffect(() => {
    if (effectivePage !== "avatar") {
      setAvatarDirectives((current) => current.length > 0 ? [] : current);
      setAvatarSpeech((current) => current ? null : current);
    }
    if (!avatarAutomatic) return;
    const timer = setTimeout(() => setAvatarAction(avatarActionForPage(effectivePage)), effectivePage === "avatar" ? 1400 : 950);
    setAvatarAction("walking");
    return () => clearTimeout(timer);
  }, [effectivePage, activeConversation?.id, avatarAutomatic]);

  // Paint the window behind React the same colour as the app, so no transition or keyboard ever flashes white.
  useEffect(() => { void SystemUI.setBackgroundColorAsync(colors.bg).catch(() => undefined); }, [colors.bg]);

  const isSubpage = isSubpageOf(page);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (chatOpen) { dismissKeyboard(); setChatOpen(false); return true; }
      // Sophia's studio opened from a chats sub-page (e.g. You -> Sophia): Back returns there.
      if (deck === "home" && navHistory.current.length > 0) { dismissKeyboard(); goBackFromStudio(); return true; }
      if (deck === "home") return false;
      if (isSubpage) { dismissKeyboard(); goBack(); return true; }
      // Other tabs step back to Inbox first, like most apps with a bottom bar.
      if (activeTab !== "inbox") { dismissKeyboard(); navigate("inbox"); return true; }
      // Top of chats: turn the page back to Sophia.
      dismissKeyboard();
      setDeck("home");
      return true;
    });
    return () => sub.remove();
  });

  function goQuest(id: QuestId) {
    const target: Record<QuestId, Page> = { message: "inbox", avatar: "avatar", miniapp: "studio", agent: "agent", dealroom: "agent", theme: "themes" };
    navigate(target[id]);
  }

  function navigate(next: Page) {
    void Haptics.selectionAsync().catch(() => undefined);
    if (next === "avatar") {
      if (deck !== "home") navHistory.current = recordOpen(navHistory.current, placeRef.current, "avatar");
      setDeck("home"); markQuest("avatar"); return;
    }
    if (next === "chat") { if (activeConversation) setChatOpen(true); return; }
    const tab = isTab(next);
    if (tab) navHistory.current = [];
    else if (deck === "home" || page !== next) navHistory.current = recordOpen(navHistory.current, placeRef.current, next);
    setDirection(tab ? "tab" : "forward");
    setPage(next);
    if (tab) setActiveTab(next as Tab);
  }

  /** Tapping the tab you're already on scrolls it back to the top. */
  function reselectTab(tab: Tab) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    if (page !== tab) { navigate(tab); return; }
    emitTabReselect(tab);
  }

  /** Where a Sophia-generated screen or mini-app may navigate (a fixed allow-list). */
  function navigateTo(to: NavTarget) {
    if (to === "avatar") { setChatOpen(false); navigate("avatar"); return; }
    setChatOpen(false);
    setDeck("app");
    // "today" and "plan" are kept as nav targets for saved mini-apps; both pages are gone, so they open Inbox (where the Daily brief lives).
    const target = pageForNavTarget(to);
    if (opensLegacyLibrary(to)) setStudioLibraryFocus((n) => n + 1);
    if (target !== "avatar") navigate(target);
  }

  function openConversationById(conversationId: string) {
    if (!cookie) return;
    void api.conversations(cookie).then((result) => {
      const found = result.conversations.find((conversation) => conversation.id === conversationId);
      if (found) openConversation(found);
    }).catch(() => undefined);
  }

  /** Restore a recorded place (Sophia's studio, a tab, or the sub-page underneath). */
  function restorePlace(place: NavPlace) {
    if (place.deck === "home") { setDeck("home"); return; }
    setDeck("app");
    setActiveTab(place.tab);
    setPage(place.page);
  }

  function goBack() {
    void Haptics.selectionAsync().catch(() => undefined);
    // Help has its own views (contact form, My tickets, ticket thread). Leave Help only from its root.
    if (goBackWithinHelp(page)) { dismissKeyboard(); return; }
    setDirection("back");
    // Sub-pages return to where they were opened from (the studio, Inbox for Quests, You for settings).
    const result = backFrom(navHistory.current, page, activeTab);
    navHistory.current = result.history;
    restorePlace(result.place);
  }

  function goBackFromStudio() {
    const history = navHistory.current;
    const place = history[history.length - 1];
    navHistory.current = history.slice(0, -1);
    if (place) restorePlace(place);
  }

  function openConversation(conversation: Conversation, origin?: DiveOrigin) {
    setChatOrigin(origin ?? null);
    setActiveConversation(conversation);
    setChatOpen(true);
  }

  const lockGate = cookie ? <AppLockGate onSignOut={() => void signOut()} /> : null;

  // Contact links (QR codes) opened from outside: keep the code until signed in, then show the preview.
  useEffect(() => subscribeOpenMusicInStudio(() => {
    setChatOpen(false);
    setMusicInitialFlow("now");
    setMusicStudioOpen(true);
  }), []);

  const [viewMode, setViewMode] = useSophiaViewMode(profile?.id);

  useEffect(() => {
    // Warm the 3D model after the first interactive paint so chat opens instantly.
    // Chat-only users never load Three.js or the 3D stage at all.
    if (!profile?.id || viewMode === "chat") return;
    if (sophiaViewModeStore.loadForUser(profile.id) === "chat") return;
    return deferAfterFirstPaint(() => {
      void import("./src/avatar-stage").then((mod) => mod.preloadAvatar()).catch(() => undefined);
    });
  }, [profile?.id, viewMode]);
  const [contactLinkCode, setContactLinkCode] = useState<string | null>(null);
  // Kept until signed in, so a link opened from outside still lands on the right page.
  const [layoutLink, setLayoutLink] = useState<LayoutLink | null>(null);
  useDismissKeyboardOnChange([
    effectivePage,
    deck,
    page,
    activeTab,
    chatOpen,
    activeConversation?.id ?? null,
    musicStudioOpen,
    tourOpen,
    contactLinkCode,
    viewMode,
  ]);
  useEffect(() => {
    const handle = (url: string | null | undefined) => {
      const code = parseContactLink(url);
      if (code) { setContactLinkCode(code); return; }
      const link = parseLayoutLink(url);
      if (link) setLayoutLink(link);
    };
    void Linking.getInitialURL().then(handle).catch(() => undefined);
    const sub = Linking.addEventListener("url", (event) => handle(event.url));
    return () => sub.remove();
  }, []);

  const layoutLinkHandler = useRef<(link: LayoutLink) => void>(() => undefined);
  layoutLinkHandler.current = (link) => {
    setChatOpen(false);
    setMusicStudioOpen(false);
    setDeck("app");
    if (link === "library") navigateTo("living");
    else if (link === "settings") { navigate("you"); requestSettings(); }
    else navigate(link);
  };
  useEffect(() => {
    if (!layoutLink || !cookie || !profile || booting || bootError) return;
    layoutLinkHandler.current(layoutLink);
    setLayoutLink(null);
  }, [layoutLink, cookie, profile, booting, bootError]);

  if (booting) return <Startup />;
  if (bootError) return <OfflineStart onRetry={() => { setBooting(true); setBootAttempt((value) => value + 1); }} />;
  if (!cookie || !profile) return <AuthStory onSignedIn={signIn} />;
  const themedChrome = page === "inbox";
  const titleKey = SUBPAGE_TITLE_KEYS[page];
  const title = titleKey ? t(titleKey) : SUBPAGE_TITLES[page] ?? null;
  const floating = chrome === "floating";
  const dark = colors.scheme === "dark";
  const headerBg = themedChrome ? colors.bg : floating ? "transparent" : colors.bg;
  const tabBarBg = floating ? "rgba(8,12,24,0.92)" : dark ? colors.paper : "#FFFEFC";
  const entering = pageEntering(pushDirection, reduceMotion);
  const exiting = pageExiting(pushDirectionSV, reduceMotion);

  const home = (live: boolean, stageReady: boolean, stageSettled: boolean) => <View style={{ flex: 1, backgroundColor: colors.bg }}>
    {live && stageReady && viewMode === "studio" ? <Suspense fallback={null}><LazyAvatarStage
      fill
      active={live && stageSettled && deck === "home"}
      person={profile}
      action={avatarAction}
      directives={avatarDirectives}
      speechText={avatarSpeech?.text ?? ""}
      speechStartedAt={avatarSpeech?.startedAt ?? null}
      frame={avatarFrame}
      backdrop={avatarBackdropFor(colors)}
      conductor={sophiaConductor}
    /></Suspense> : null}
    <AvatarRoom
      onFrame={setAvatarFrame}
      cookie={cookie}
      automatic={avatarAutomatic}
      onAutomaticChange={setAvatarAutomatic}
      onDirectives={setAvatarDirectives}
      conductor={sophiaConductor}
      onOpenChat={openConversation}
      onExit={() => setDeck("app")}
      onOpenConnectedApps={() => { navigate("connected-apps"); setDeck("app"); }}
      onOpenSaved={() => { navigate("saved"); setDeck("app"); }}
      viewMode={viewMode}
      onViewModeChange={setViewMode}
      onOpenMyFiles={() => { setLibraryFocus(null); navigate("my-files"); setDeck("app"); }}
      onOpenDailyYou={() => { navigate("daily-you"); setDeck("app"); }}
      initialTarget={aiSearchTarget}
      onTargetHandled={() => setAiSearchTarget(null)}
    />
  </View>;

  const shell = <View style={styles.fill}>
    <Animated.View style={[styles.fill, { backgroundColor: colors.bg }, diveBackdrop]}>
      {floating ? <FloatingBackdrop calm={calmMotion} /> : null}
      <View style={[styles.appHeader, { paddingTop: insets.top, backgroundColor: headerBg }, themedChrome && { borderBottomColor: colors.line }]}>
        <View style={styles.headerRow}>
          {isSubpage ? <RoundAction icon={dirIcon("chevron-back")} accessibilityLabel={t("app.goBack")} onPress={goBack} /> : (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={t("app.turnBackToSophia")}
              pressedScale={0.9}
              haptic
              onPress={() => setDeck("home")}
              style={styles.sophiaHeaderBtn}
            >
              <Brand />
            </PressableScale>
          )}
          <Animated.View key={title ?? "brand"} entering={RFadeIn.duration(200)} style={{ flex: 1 }}>
            {isSubpage ? <Text numberOfLines={1} style={[styles.subpageTitle, { color: colors.ink }]}>{title}</Text> : <Text style={[styles.headerWordmark, { color: colors.ink }]}>sophia</Text>}
          </Animated.View>
          <View style={styles.avatarHeaderSlot} />
        </View>
        <View style={[styles.headerRightCluster, { top: insets.top + 7 }]}>
          <MusicQuickBar onOpenStudio={() => { setMusicInitialFlow("none"); setMusicStudioOpen(true); }} onOpenNowPlaying={() => { setMusicInitialFlow("now"); setMusicStudioOpen(true); }} />
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={t("you.openProfile")}
            pressedScale={0.92}
            haptic
            onPress={() => (page === "you" && !isSubpage ? reselectTab("you") : navigate("you"))}
            style={styles.youHeaderBtn}
          >
            {profile.avatarUrl ? <PersonBadge person={profile} size={36} /> : <Brand />}
          </PressableScale>
        </View>
      </View>

      <Animated.View style={[styles.main, { backgroundColor: floating ? "transparent" : colors.bg }, tabBarInsetStyle]}>
        <Animated.View pointerEvents={isSubpage ? "none" : "auto"} accessibilityElementsHidden={isSubpage} importantForAccessibility={isSubpage ? "no-hide-descendants" : "auto"} style={[styles.fill, tabLayerStyle]}>
          <TabPager active={activeTab} reduceMotion={reduceMotion} render={(tab) => tab === "inbox" ? <Inbox cookie={cookie} profile={profile} onOpen={openConversation} onOpenAiChat={(target) => { setAiSearchTarget(target); setDeck("home"); }} onQuest={goQuest} onQuests={() => navigate("quests")} onSeeAllGlows={() => navigate("moments")} />
            : tab === "moments" ? <MomentsScreen cookie={cookie} profile={profile} />
            : tab === "studio" ? <LivingStudioBuilder cookie={cookie} onOpenConversation={(conversation) => openConversation(conversation)} library={<LivingStudio embedded cookie={cookie} onNavigate={navigateTo} onOpenConversation={(conversation) => openConversation(conversation)} />} libraryFocus={studioLibraryFocus} onLibraryFocusHandled={() => setStudioLibraryFocus(0)} />
            : tab === "horizon" ? <HorizonScreen />
            : tab === "pulse" ? <PulseScreen cookie={cookie} profile={profile} onOpenMemory={() => navigate("sophia-memory")} onOpenCapsules={() => navigate("capsules")} onOpenStudio={() => navigate("studio")} onOpenHorizon={() => navigate("horizon")} />
            : <You profile={profile} cookie={cookie} onSignOut={signOut} onThemes={() => navigate("themes")} onNotifications={() => navigate("notifications")} onAvatar={() => navigate("avatar")} onMemory={() => navigate("sophia-memory")} onConnectedApps={() => navigate("connected-apps")} onAgent={() => navigate("agent")} onQuests={() => navigate("quests")} onUsage={() => navigate("usage")} onBilling={() => { setBillingOpenTopup(false); navigate("billing"); }} onTopup={() => { setBillingOpenTopup(true); navigate("billing"); }} onCapsules={() => navigate("capsules")} onSaved={() => navigate("saved")} onMyFiles={() => { setLibraryFocus(null); navigate("my-files"); }} onDailyYou={() => navigate("daily-you")} onPrivacyData={() => navigate("privacy-data")} onHelp={() => navigate("help")} />} />
        </Animated.View>
        {isSubpage ? <Animated.View key={page} entering={entering} exiting={exiting} style={[StyleSheet.absoluteFill, { backgroundColor: floating ? "transparent" : colors.bg }]}>
          {page === "themes" && <ThemeStudio cookie={cookie} />}
          {page === "notifications" && <NotificationSettings cookie={cookie} />}
          {page === "sophia-memory" && <SophiaMemoryScreen cookie={cookie} />}
          {page === "connected-apps" && <ConnectedAppsScreen cookie={cookie} />}
          {page === "agent" && <AgentPersonaScreen onOpenNegotiations={() => navigate("negotiations")} onOpenKnowledge={() => navigate("knowledge")} />}
          {page === "knowledge" && <KnowledgeScreen />}
          {page === "usage" && <UsageScreen cookie={cookie} />}
          {page === "quests" && <QuestsScreen onGo={goQuest} />}
          {page === "negotiations" && <NegotiationsScreen onOpenChat={openConversationById} />}
          {page === "capsules" && <TimeCapsulesScreen />}
          {page === "my-files" && <MyFilesScreen cookie={cookie} focusId={libraryFocus} onFocusHandled={() => setLibraryFocus(null)} />}
          {page === "daily-you" && <DailyYouScreen cookie={cookie} />}
          {page === "help" && <HelpSupportScreen cookie={cookie} userId={profile.id} />}
          {page === "billing" && <BillingPaywallScreen cookie={cookie} initialOpenTopup={billingOpenTopup} />}
          {page === "privacy-data" && <PrivacyDataScreen cookie={cookie} onAccountDeleted={signOut} />}
          <LegalReconsentModal visible={legalPrompt.visible} cookie={cookie} needsAgeGate={legalPrompt.needsAgeGate} onAccepted={() => setLegalPrompt({ visible: false, needsAgeGate: false })} />
          {page === "saved" && <SavedScreen cookie={cookie} onOpenChat={(id) => { setDeck("app"); openConversationById(id); }} onOpenStudio={() => navigate("avatar")} />}
        </Animated.View> : null}
      </Animated.View>

      <UpgradePromptModal
        reason={upgradePrompt}
        onClose={() => setUpgradePrompt(null)}
        onViewPlans={() => { setBillingOpenTopup(false); setDeck("app"); navigate("billing"); }}
        onBuyCredits={() => { setBillingOpenTopup(true); setDeck("app"); navigate("billing"); }}
      />
      <GlobalMiniPlayer
        studioVisible={musicStudioOpen}
        bottomOffset={isSubpage ? insets.bottom + 14 : tabBarHeight + 10}
        onOpenStudio={() => { setMusicInitialFlow("now"); setMusicStudioOpen(true); }}
      />
      <TabBar
        tabs={TABS}
        youAvatar={(selected, accent) => <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: selected ? accent : "transparent" }}>
          <PersonBadge person={profile} size={24} />
        </View>}
        active={activeTab}
        onSelect={(tab) => navigate(tab)}
        onReselect={reselectTab}
        colors={colors}
        floating={floating}
        dark={dark}
        background={tabBarBg}
        bottomInset={insets.bottom}
        shown={tabBarShown}
        onHeight={setTabBarHeight}
        reduceMotion={reduceMotion}
        disabled={isSubpage}
      />
      <QuestToast bottom={insets.bottom + (isSubpage ? 24 : 84)} />
    </Animated.View>
  </View>;

  return <MobileThemeProvider cookie={cookie}><CallProvider cookie={cookie} userId={profile.id}>
    <View style={[styles.fill, { backgroundColor: colors.bg }]}>
      <StatusBar barStyle={colors.statusBar} />
      <PageDeck
        side={deck}
        onSideChange={setDeck}
        canTurnFromApp={!isSubpage && !chatOpen && !musicStudioOpen && !tourOpen && !contactLinkCode && activeTab === "inbox"}
        homeReservedBottom={insets.bottom + 180}
        homeBackground={colors.bg}
        appBackground={colors.bg}
        renderHome={home}
        app={shell}
        reduceMotion={reduceMotion}
      />
      <SavedFeedbackHost bottom={insets.bottom + 96} />
      {activeConversation ? <ChatDive
        key={activeConversation.id}
        open={chatOpen}
        origin={chatOrigin}
        background={colors.bg}
        dive={dive}
        reduceMotion={reduceMotion}
        onClosed={() => setActiveConversation(null)}
        header={<ChatHeader conversation={activeConversation} cookie={cookie} onBack={() => setChatOpen(false)} />}
      >
        <NativeChat conversation={activeConversation} cookie={cookie} />
      </ChatDive> : null}
      <SophiaBookmark visible={deck === "app"} top={insets.top + 150} onOpen={() => { setChatOpen(false); setDeck("home"); }} />
      <WelcomeTourHost userId={profile.id} triggerOnMount={pendingTour} onVisibilityChange={setTourOpen} />
      <WelcomeBackHost userId={profile.id} suppressed={tourOpen || pendingTour} />
      <InterviewHost cookie={cookie} person={profile} paused={tourOpen} />
      <JourneysHost cookie={cookie} profile={profile} />
      <ContactLinkPreview code={contactLinkCode} cookie={cookie} onClose={() => setContactLinkCode(null)} onOpenConversation={(conversation) => { setContactLinkCode(null); openConversation(conversation); }} />
      <CozyStudio visible={musicStudioOpen} initialFlow={musicInitialFlow} onClose={() => { setMusicStudioOpen(false); setMusicInitialFlow("none"); }} onOpen={() => { setMusicInitialFlow("none"); setMusicStudioOpen(true); }} />
      {lockGate}
    </View>
  </CallProvider></MobileThemeProvider>;
}

function ChatHeader({ conversation, cookie, onBack }: { conversation: Conversation; cookie: string; onBack: () => void }) {
  const colors = useColors();
  const calls = useCallControls();
  const { width } = useWindowDimensions();
  const [menu, setMenu] = useState(false);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const name = conversationName(conversation);
  const group = conversation.type === "GROUP";
  const inline = headerActions(width);
  const openInfo = (tab: InfoTabRequest) => { requestChatInfo(conversation.id, tab); };
  const run = (item: MenuItem) => {
    setMenu(false);
    if (item === "search") requestChatSearch(conversation.id);
    else if (item === "brief") requestChatBrief(conversation.id);
    else if (item === "video") void calls.startCall(conversation, "video");
    else if (item === "info") openInfo("board");
    else if (item === "media") openInfo("media");
    else if (item === "members") openInfo("members");
    else if (item === "report" && conversation.peer) {
      setReportTarget({
        targetType: "user",
        targetId: conversation.peer.id,
        targetUserId: conversation.peer.id,
        conversationId: conversation.id,
        displayLabel: name,
      });
    } else if (item === "block" && conversation.peer) {
      const peerId = conversation.peer.id;
      Alert.alert(tLegal("blockConfirmTitle"), tLegal("blockConfirmBody"), [
        { text: t("cancel"), style: "cancel" },
        {
          text: tLegal("menuBlockUser"),
          style: "destructive",
          onPress: () => {
            void api.blockUser(peerId).then(() => {
              Alert.alert(tLegal("blockSuccess"));
              onBack();
            }).catch(() => undefined);
          },
        },
      ]);
    } else if (item === "delete") confirmDeleteChat(conversation, onBack);
  };
  return <View style={styles.chatHeader}>
    <PressableScale accessibilityRole="button" accessibilityLabel={t("app.goBack")} haptic pressedScale={0.88} hitSlop={4} onPress={onBack} style={styles.chatBack}>
      <Ionicons name={dirIcon("chevron-back")} size={22} color={colors.ink} />
    </PressableScale>
    <Pressable accessibilityRole="button" accessibilityLabel={t("app.chatInfoA11y", { name })} onPress={() => openInfo("board")} style={styles.chatIdentity}>
      {group ? <GroupAvatar conversationId={conversation.id} title={name} photoUrl={conversation.photoUrl} size={34} /> : <PersonBadge person={conversation.peer} title={name} size={34} />}
      <View style={styles.chatIdentityText}>
        <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.chatHeaderTitle, { color: colors.ink }]}>{name}</Text>
        <View style={styles.chatSubtitle}>
          <Ionicons name="shield-checkmark" size={11} color={C.green} />
          {!group && statusLabel(conversation.peer?.status)
            ? <StatusLine status={conversation.peer?.status} size={11.5} style={styles.chatSubtitleText} />
            : <Text numberOfLines={1} style={[styles.chatSubtitleText, { color: colors.muted }]}>{t("private")}</Text>}
        </View>
      </View>
    </Pressable>
    <View style={styles.headerActions}>
      {inline.includes("search") && <Pressable accessibilityRole="button" accessibilityLabel={t("search.inChatPlaceholder")} onPress={() => requestChatSearch(conversation.id)} style={styles.headerIcon}>
        <Ionicons name="search-outline" size={20} color={colors.purple} />
      </Pressable>}
      {inline.includes("info") && <Pressable accessibilityRole="button" accessibilityLabel={t("app.chatInfo")} onPress={() => openInfo("board")} style={styles.headerIcon}>
        <Ionicons name="information-circle-outline" size={21} color={colors.purple} />
      </Pressable>}
      {inline.includes("audio") && <Pressable accessibilityRole="button" accessibilityLabel={t("voiceCall")} onPress={() => void calls.startCall(conversation, "audio")} style={styles.headerIcon}>
        <Ionicons name="call-outline" size={20} color={colors.purple} />
      </Pressable>}
      {inline.includes("video") && <Pressable accessibilityRole="button" accessibilityLabel={t("videoCall")} onPress={() => void calls.startCall(conversation, "video")} style={styles.headerIcon}>
        <Ionicons name="videocam-outline" size={20} color={colors.purple} />
      </Pressable>}
      <Pressable accessibilityRole="button" accessibilityLabel={t("app.moreChatOptions")} onPress={() => setMenu(true)} style={styles.headerIcon}>
        <Ionicons name="ellipsis-horizontal" size={20} color={colors.purple} />
      </Pressable>
    </View>
    <ChatHeaderMenu visible={menu} items={menuItems(width, group)} group={group} onClose={() => setMenu(false)} onPick={run} />
    <ReportContentModal target={reportTarget} cookie={cookie} onClose={() => setReportTarget(null)} onBlocked={() => onBack()} />
  </View>;
}

const MENU_COPY: Record<MenuItem, { label: string; icon: keyof typeof Ionicons.glyphMap }> = {
  search: { label: t("search.inChatPlaceholder"), icon: "search-outline" },
  brief: { label: t("chatBrief.menuItem"), icon: "sparkles-outline" },
  video: { label: t("app.videoCall"), icon: "videocam-outline" },
  info: { label: t("app.chatInfo"), icon: "information-circle-outline" },
  media: { label: t("app.sharedMedia"), icon: "images-outline" },
  members: { label: t("app.members"), icon: "people-outline" },
  report: { label: tLegal("menuReportUser"), icon: "flag-outline" },
  block: { label: tLegal("menuBlockUser"), icon: "ban-outline" },
  delete: { label: t("app.deleteChat"), icon: "trash-outline" },
};

/** The "⋯" menu: a small card under the header's right edge; tapping outside closes it. */
function ChatHeaderMenu({ visible, items, group, onClose, onPick }: { visible: boolean; items: MenuItem[]; group: boolean; onClose: () => void; onPick: (item: MenuItem) => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
    <Pressable accessibilityLabel={t("app.closeMenu")} style={StyleSheet.absoluteFill} onPress={onClose} />
    <View style={[styles.chatMenu, { top: insets.top + 54, backgroundColor: colors.paper, borderColor: colors.line }]}>
      {items.map((item) => {
        const copy = MENU_COPY[item];
        const danger = item === "delete";
        const label = danger && group ? t("app.deleteOrLeaveGroup") : copy.label;
        return <Pressable key={item} accessibilityRole="menuitem" accessibilityLabel={label} onPress={() => onPick(item)} style={({ pressed }) => [styles.chatMenuItem, danger && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }, pressed && { opacity: 0.6 }]}>
          <Ionicons name={copy.icon} size={19} color={danger ? "#FB7185" : colors.purple} />
          <Text numberOfLines={1} style={[styles.chatMenuText, { color: danger ? "#FB7185" : colors.ink }]}>{label}</Text>
        </Pressable>;
      })}
    </View>
  </Modal>;
}

function OfflineStart({ onRetry }: { onRetry: () => void }) {
  const colors = useColors();
  return <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]}>
    <StatusBar barStyle={colors.statusBar} />
    <View style={{ flex: 1, justifyContent: "center", paddingHorizontal: 24, gap: 14 }}>
      <Text style={[styles.loginTitle, { color: colors.ink }]}>{t("app.canTReachSophia")}</Text>
      <Text style={[styles.loginCopy, { color: colors.muted }]}>{t("app.youReStillSigned")}</Text>
      <ActionButton title={t("app.tryAgain")} icon="refresh" onPress={onRetry} />
    </View>
  </SafeAreaView>;
}

function Startup() {
  return <><StatusBar barStyle="light-content" /><LoadingExperience /></>;
}


function Brand({ large = false }: { large?: boolean }) {
  const colors = useColors();
  const lightInk = colors.bg === "#070914";
  // The user's AI icon replaces the "s" mark while "Show inside Sophia" is on.
  const aiIcon = useInAppAiIcon();
  const [aiIconFailed, setAiIconFailed] = useState<string | null>(null);
  const showAiIcon = !!aiIcon && aiIconFailed !== aiIcon;
  return <View style={styles.brandRow}><View style={[styles.brandMark, large && { width: 58, height: 58, borderRadius: 20 }, lightInk && { backgroundColor: "#67E8F9" }, showAiIcon && { overflow: "hidden" }]}>{showAiIcon ? <Image source={{ uri: aiIcon! }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setAiIconFailed(aiIcon)} accessibilityIgnoresInvertColors /> : <Text style={[styles.brandLetter, large && { fontSize: 37 }, lightInk && { color: "#071018" }]}>s</Text>}</View>{large && <Text style={[styles.brandLarge, lightInk && { color: colors.ink }]}>sophia</Text>}</View>;
}

function ScrollPage({ children, refreshing, onRefresh, contentStyle, tab, scrollJump }: { children: React.ReactNode; refreshing?: boolean; onRefresh?: () => void; contentStyle?: object; tab?: Tab; scrollJump?: React.MutableRefObject<((y: number, animated: boolean) => void) | null> }) {
  // Tab pages scroll back to the top when their tab is tapped again.
  const ref = useRef<React.ComponentRef<typeof KeyboardAwareScrollView>>(null);
  useEffect(() => (tab ? subscribeTabReselect(tab, () => ref.current?.scrollTo({ y: 0, animated: true })) : undefined), [tab]);
  useEffect(() => {
    if (!scrollJump) return;
    scrollJump.current = (y, animated) => ref.current?.scrollTo({ y, animated });
    return () => { scrollJump.current = null; };
  }, [scrollJump]);
  return <KeyboardAwareScrollView ref={ref} bottomOffset={28} contentContainerStyle={[styles.pageContent, contentStyle]} keyboardShouldPersistTaps="handled" refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={C.purple} colors={[C.purple]} /> : undefined}>{children}</KeyboardAwareScrollView>;
}

function Inbox({ cookie, profile, onOpen, onOpenAiChat, onQuest, onQuests, onSeeAllGlows }: { cookie: string; profile: SessionUser; onOpen: (conversation: Conversation, origin?: DiveOrigin) => void; onOpenAiChat: (target: AiSearchTarget) => void; onQuest: (id: QuestId) => void; onQuests: () => void; onSeeAllGlows: () => void }) {
  const colors = useColors();
  const sc = useScreenColors();
  const [rows, setRows] = useState<Conversation[]>([]);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const drafts = useDrafts();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [requests, setRequests] = useState<Conversation[]>([]);
  const [showRequests, setShowRequests] = useState(false);
  const [showAddPeople, setShowAddPeople] = useState(false);
  const [showPeople, setShowPeople] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [qrView, setQrView] = useState<"mine" | "scan" | null>(null);
  // Bumped on pull-to-refresh so the Daily brief card reloads with the conversations.
  const [briefRefresh, setBriefRefresh] = useState(0);
  // Stable callbacks so memoized rows don't re-render when the Inbox does.
  const openRow = useCallback((row: Conversation) => {
    setRows((current) => current.map((item) => item.id === row.id && item.unreadCount ? { ...item, unreadCount: 0 } : item));
  }, []);
  // The parent passes a new onOpen each render; route through a ref so rows get a stable callback.
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const openConversation = useCallback((conversation: Conversation, origin?: DiveOrigin) => {
    onOpenRef.current(conversation, origin);
  }, []);
  const deleteRow = useCallback((row: Conversation) => {
    confirmDeleteChat(row, () => { setRows((current) => current.filter((item) => item.id !== row.id)); });
  }, []);
  const loadInFlight = useRef<Promise<void> | null>(null);
  const lastLoadAt = useRef(0);
  const load = useCallback(async (force = false) => {
    if (loadInFlight.current) return loadInFlight.current;
    if (!force && Date.now() - lastLoadAt.current < 3_000) {
      setRefreshing(false);
      return;
    }
    const run = (async () => {
      setError("");
      try {
        const [convos, reqs] = await Promise.all([
          api.conversations(cookie),
          api.messageRequests(cookie).catch(() => ({ requests: [] })),
        ]);
        lastLoadAt.current = Date.now();
        // Keep the same array (and row objects) when nothing visible changed, so the 30 s reload
        // does not re-render every row or decrypt the previews again.
        setRows((current) => mergeInboxRows(current, convos.conversations));
        setRequests((current) => mergeRequestRows(current, reqs.requests));
      }
      catch (e) { setError(message(e)); }
      finally { setLoading(false); setRefreshing(false); }
    })().finally(() => { loadInFlight.current = null; });
    loadInFlight.current = run;
    return run;
  }, [cookie]);
  useEffect(() => { void load(); }, [load]);
  // The Inbox tab badge: how many chats have unread messages.
  useEffect(() => { setTabBadge("inbox", unreadTotal(rows)); }, [rows]);
  // Badges stay current: a chat marked read clears its row now; the list reloads when a chat
  // closes, when the app comes back to the front, and every 30 s while it's in front.
  useEffect(() => subscribeChatRead((id) => setRows((current) => current.map((row) => row.id === id && row.unreadCount ? { ...row, unreadCount: 0 } : row))), []);
  useEffect(() => subscribeInboxRefresh(() => { void load(); }), [load]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => { if (state === "active") void load(); });
    const timer = setInterval(() => { if (AppState.currentState === "active") void load(); }, 45_000);
    return () => { subscription.remove(); clearInterval(timer); };
  }, [load]);
  useEffect(() => {
    if (!rows.length || !isUnlocked()) return;
    let alive = true;
    void (async () => {
      const next: Record<string, string> = {};
      for (const row of rows.slice(0, 40)) {
        try {
          const recent = await conversationPlaintext(row.id, 1);
          const last = recent[recent.length - 1];
          if (last) next[row.id] = messagePreviewText(last.plaintext);
        } catch {
          next[row.id] = t("encryptedPreview");
        }
      }
      if (alive) setPreviews(next);
    })();
    return () => { alive = false; };
  }, [rows]);
  return <View style={[styles.fill, { backgroundColor: sc.tone === "custom" ? colors.bg : sc.bg }]}>
    <ScrollPage refreshing={refreshing} onRefresh={() => { setRefreshing(true); setBriefRefresh((value) => value + 1); void load(true); }} contentStyle={styles.inboxPage} tab="inbox">
      <GlowsRow cookie={cookie} profile={profile} refreshKey={briefRefresh} variant="compact" onSeeAll={onSeeAllGlows} />
      <InboxSearch
        cookie={cookie}
        conversations={rows}
        onOpenChat={(conv) => onOpen(conv)}
        onOpenMessage={(conv, msgId) => {
          requestChatJump(conv.id, msgId);
          onOpen(conv);
        }}
        onOpenAiChat={onOpenAiChat}
      />
      <DailyBriefCard cookie={cookie} refreshKey={briefRefresh} />
      <QuestCard onGo={onQuest} onOpenAll={onQuests} />
      <FadeIn><Heading title={t("app.yourPeople")} subtitle={t("app.aQuieterPlaceFor")} titleColor={sc.ink} subtitleColor={sc.secondary} right={<View style={{ flexDirection: "row", gap: 8 }}><RoundAction icon="qr-code-outline" accessibilityLabel={t("app.myQrCode")} onPress={() => setQrView("mine")} tone={{ fill: sc.control, border: sc.controlBorder, icon: sc.controlIcon, activeFill: sc.accentSoft, activeBorder: sc.accentSoftBorder, activeIcon: sc.accent }} /><RoundAction icon="create-outline" accessibilityLabel={t("app.startAConversation")} active onPress={() => setShowPeople(true)} tone={{ fill: sc.control, border: sc.controlBorder, icon: sc.controlIcon, activeFill: sc.accentSoft, activeBorder: sc.accentSoftBorder, activeIcon: sc.accent }} /></View>} />
        <View style={[styles.encryptionCallout, { backgroundColor: sc.privacyWash, borderWidth: StyleSheet.hairlineWidth, borderColor: sc.privacyWashBorder }]}><Ionicons name="lock-closed" size={16} color={sc.privacy} /><Text style={[styles.encryptionCopy, { color: sc.privacy }]}>{t("app.privateConversationsAreEnd")}</Text></View>
        <MessageRequestsBanner count={requests.length} onPress={() => setShowRequests(true)} />
        {loading ? <InboxSkeleton /> : error ? <View style={{ gap: 8 }}><Notice text={error} /><ActionButton title={t("app.tryAgain")} icon="refresh-outline" onPress={() => { setLoading(true); void load(); }} secondary /></View> : rows.length ? <View style={[styles.conversationList, { backgroundColor: sc.card, borderColor: sc.cardBorder, shadowColor: sc.shadow, shadowOpacity: sc.shadowOpacity }]}>{sc.glass ? <BlurView pointerEvents="none" intensity={26} tint="dark" style={StyleSheet.absoluteFill} /> : null}{rows.map((row) => <InboxConversationRow key={row.id} conversation={row} preview={previews[row.id]} draft={drafts[row.id]?.text} onOpen={openConversation} onOpenRow={openRow} onDeleteRow={deleteRow} />)}</View> : <Card glassTint={sc.scheme === "dark" ? "dark" : "light"} style={{ backgroundColor: sc.card, borderColor: sc.cardBorder }}><EmptyState icon="chatbubbles-outline" title={t("app.yourInboxStartsHere")} detail={t("app.findSomeoneYouTrust")} tone={{ tile: sc.iconTile, icon: sc.icon, title: sc.ink, detail: sc.secondary }} action={<Pressable accessibilityRole="button" accessibilityLabel={t("app.findSomeone")} hitSlop={8} style={({ pressed }) => [styles.emptyAction, pressed && { opacity: 0.82 }]} onPress={() => setShowPeople(true)}><Text style={[styles.emptyActionText, { color: sc.accent }]}>{t("app.findSomeone")}</Text></Pressable>} /></Card>}
        <Text style={[styles.inboxFootnote, { color: sc.tertiary }]}>{t("app.messagesAreEncryptedOn")}</Text>
      </FadeIn>
    </ScrollPage>
    <PeopleSheet visible={showPeople} cookie={cookie} onClose={() => setShowPeople(false)} onOpen={(row) => { setShowPeople(false); onOpen(row); void load(); }} onQr={(view) => { setShowPeople(false); setTimeout(() => setQrView(view), 350); }} onAddPeople={() => { setShowPeople(false); setTimeout(() => setShowAddPeople(true), 280); }} onNewGroup={() => { setShowPeople(false); setTimeout(() => setNewGroupOpen(true), 300); }} />
    <NewGroupFlow visible={newGroupOpen} cookie={cookie} onClose={() => setNewGroupOpen(false)} onCreated={(row) => { setNewGroupOpen(false); onOpen(row); void load(); }} />
    <AddPeopleSheet visible={showAddPeople} cookie={cookie} profile={profile} onClose={() => setShowAddPeople(false)} onOpenConversation={(row) => { setShowAddPeople(false); onOpen(row); void load(); }} />
    <MessageRequestsSheet visible={showRequests} cookie={cookie} requests={requests} onClose={() => setShowRequests(false)} onAccepted={(row) => { setShowRequests(false); onOpen(row); void load(); }} onChanged={() => { void load(); }} />
    <MyQrSheet visible={qrView === "mine"} profile={profile} onClose={() => setQrView(null)} onScan={() => { setQrView(null); setTimeout(() => setQrView("scan"), 350); }} />
    <QrScanner visible={qrView === "scan"} cookie={cookie} onClose={() => setQrView(null)} onShowMyCode={() => { setQrView(null); setTimeout(() => setQrView("mine"), 350); }} onOpenConversation={(row) => { setQrView(null); onOpen(row); void load(); }} />
  </View>;
}

function InboxSkeleton() {
  const sc = useScreenColors();
  const reduceMotion = useReduceMotion();
  const pulse = useSharedValue(0.55);
  useEffect(() => {
    if (reduceMotion) { pulse.value = 0.75; return; }
    pulse.value = withRepeat(withTiming(1, { duration: 950, easing: Easing.inOut(Easing.sin) }), -1, true);
    return () => cancelAnimation(pulse);
  }, [pulse, reduceMotion]);
  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return <Animated.View accessibilityLabel={t("launch.loadingConversations")} style={[styles.conversationList, { backgroundColor: sc.card, borderColor: sc.cardBorder }, pulseStyle]}>
    {Array.from({ length: 6 }, (_, index) => <View key={index} style={[styles.conversationRow, { borderBottomColor: sc.separator }]}>
      <View style={[styles.skeletonAvatar, { backgroundColor: sc.skeleton }]} />
      <View style={styles.conversationCopy}>
        <View style={[styles.skeletonLine, { width: "46%", backgroundColor: sc.skeleton }]} />
        <View style={[styles.skeletonLine, { width: "78%", backgroundColor: sc.skeletonSoft }]} />
      </View>
    </View>)}
  </Animated.View>;
}

/** Asks first, then deletes (1:1: the chat for both people; group: admins delete it, members leave). */
function confirmDeleteChat(conversation: Conversation, done: () => void) {
  const group = conversation.type === "GROUP";
  Alert.alert(
    group ? t("app.deleteOrLeaveThis") : t("app.deleteThisChat"),
    group
      ? `If you are the admin, “${conversationName(conversation)}” is deleted for everyone. Otherwise you leave the group. This can't be undone.`
      : `The conversation with ${conversationName(conversation)} and its encrypted messages are deleted for both of you. This can't be undone.`,
    [
      { text: t("app.cancel"), style: "cancel" },
      { text: group ? t("app.deleteLeave") : t("app.deleteChat"), style: "destructive", onPress: () => {
        api.deleteConversation(conversation.id).then(done, (error: unknown) => Alert.alert(t("app.couldnTDeleteThe"), message(error)));
      } },
    ],
  );
}

/**
 * Memoized Inbox row: only re-renders when its own conversation, preview or draft changes.
 * Callbacks are stable; the row passes its conversation back to them.
 */
const InboxConversationRow = memo(function InboxConversationRow({ conversation, preview, draft, onOpen, onOpenRow, onDeleteRow }: {
  conversation: Conversation; preview?: string; draft?: string;
  onOpen: (conversation: Conversation, origin?: DiveOrigin) => void;
  onOpenRow: (conversation: Conversation) => void;
  onDeleteRow: (conversation: Conversation) => void;
}) {
  const onPress = useCallback((origin?: DiveOrigin) => { onOpenRow(conversation); onOpen(conversation, origin); }, [conversation, onOpen, onOpenRow]);
  const onDelete = useCallback(() => onDeleteRow(conversation), [conversation, onDeleteRow]);
  return <ConversationRow conversation={conversation} preview={preview} draft={draft} onPress={onPress} onDelete={onDelete} />;
});

function ConversationRow({ conversation, preview, draft, onPress, onDelete }: { conversation: Conversation; preview?: string; draft?: string; onPress: (origin?: DiveOrigin) => void; onDelete?: () => void }) {
  const sc = useScreenColors();
  const unread = !!conversation.unreadCount;
  const rowRef = useRef<React.ComponentRef<typeof View>>(null);
  // Measure the row so the conversation can swell out of exactly where it was tapped.
  const open = () => {
    let done = false;
    const go = (origin?: DiveOrigin) => { if (done) return; done = true; onPress(origin); };
    // Never let a slow or missing measurement swallow the tap.
    const timer = setTimeout(() => go(), 120);
    try {
      rowRef.current?.measureInWindow((x: number, y: number, width: number, height: number) => {
        clearTimeout(timer);
        go(width > 0 && Number.isFinite(x) && Number.isFinite(y) ? { x, y, width, height } : undefined);
      });
    } catch {
      clearTimeout(timer);
      go();
    }
    if (!rowRef.current) { clearTimeout(timer); go(); }
  };
  const name = conversationName(conversation);
  const group = conversation.type === "GROUP";
  const subtitle = preview || (group ? "Family & team space" : conversation.peer?.username ? `@${conversation.peer.username}` : "Private conversation");
  return <View ref={rowRef} collapsable={false}><PressableScale accessibilityRole="button" accessibilityLabel={name} accessibilityHint={t("app.longPressToDelete")} haptic sound="open" pressedScale={0.97} onPress={open} onLongPress={onDelete} style={({ pressed }) => [styles.conversationRow, styles.conversationRowBleed, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]}>
    {group ? <GroupAvatar conversationId={conversation.id} title={name} photoUrl={conversation.photoUrl} size={52} /> : <PersonBadge person={conversation.peer} title={name} size={52} />}
    <View style={styles.conversationCopy}><View style={styles.conversationTitleRow}><View style={styles.conversationNameRow}><Text numberOfLines={1} style={[styles.conversationTitle, styles.conversationTitleShrink, { color: sc.ink }]}>{name}</Text>{!group ? <StatusLine status={conversation.peer?.status} max={28} size={12} color={sc.tertiary} style={styles.conversationStatus} /> : null}</View><Text style={[styles.conversationTime, { color: unread ? sc.unreadTime : sc.tertiary }, unread && { fontWeight: "700" }]}>{conversation.lastMessageAt ? prettyTime(conversation.lastMessageAt) : ""}</Text></View>
      <View style={styles.conversationSubRow}><Text style={[styles.conversationSubtitle, { color: unread ? sc.unreadInk : sc.secondary }, unread && { fontWeight: "600" }]} numberOfLines={1}>{draft ? <><Text style={{ color: sc.danger, fontWeight: "700" }}>{t("drafts.label")}: </Text>{draftPreview(draft)}</> : subtitle}</Text>{unread && <View style={[styles.unreadBadge, { backgroundColor: sc.badge }]}><Text style={[styles.unreadText, { color: sc.badgeInk }]}>{(conversation.unreadCount ?? 0) > 99 ? "99+" : conversation.unreadCount}</Text></View>}</View>
    </View>
  </PressableScale></View>;
}

function PeopleSheet({ visible, cookie, onClose, onOpen, onQr, onAddPeople, onNewGroup }: { visible: boolean; cookie: string; onClose: () => void; onOpen: (conversation: Conversation) => void; onQr: (view: "mine" | "scan") => void; onAddPeople?: () => void; onNewGroup: () => void }) {
  const [mode, setMode] = useState<"direct" | "group">("direct");
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<User[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState("");
  useEffect(() => {
    if (!visible || query.trim().length < 2) { setPeople([]); return; }
    let live = true;
    const timer = setTimeout(() => {
      setBusy(true); setError("");
      api.lookupPeople(cookie, query.trim()).then((result) => { if (live) setPeople(result.users); })
        .catch((caught) => { if (live) setError(message(caught)); }).finally(() => { if (live) setBusy(false); });
    }, 260);
    return () => { live = false; clearTimeout(timer); };
  }, [cookie, query, visible]);
  async function start(user: User) {
    setStarting(user.id); setError("");
    try { onOpen(await api.createDirect(cookie, user.username)); }
    catch (e) { setError(message(e)); }
    finally { setStarting(""); }
  }
  return <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
    <KeyboardAvoidingView behavior="padding" style={styles.sheetScrim}><Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t("app.close")} /><View style={styles.sheet}>
      <View style={styles.sheetHandle} /><View style={styles.sheetHeader}><View><Eyebrow>{t("app.makeAConnection")}</Eyebrow><Text style={styles.sheetTitle}>{t("app.findYourPeople")}</Text></View><RoundAction icon="close" accessibilityLabel={t("app.closeSearch")} onPress={onClose} /></View>
      <View style={styles.groupModeRow}>{(["direct", "group"] as const).map((choice) => <Pressable key={choice} onPress={() => { setMode(choice); setError(""); }} style={[styles.groupModeButton, mode === choice && styles.groupModeButtonActive]}><Ionicons name={choice === "direct" ? "person-outline" : "people-outline"} size={15} color={mode === choice ? C.purple : C.muted} /><Text style={[styles.groupModeText, mode === choice && styles.groupModeTextActive]}>{choice === "direct" ? t("app.oneToOne") : t("app.groupChat")}</Text></Pressable>)}</View>
      {mode === "group" && <View style={{ gap: 12, paddingVertical: 8 }}>
        <Text style={styles.searchHint}>{t("groups.pickMembersHint")}</Text>
        <ActionButton title={t("groups.newGroup")} icon="people-outline" onPress={() => { setMode("direct"); onNewGroup(); }} />
      </View>}
      <View style={{ flexDirection: "row", gap: 8, marginBottom: 10 }}><Pressable accessibilityRole="button" accessibilityLabel={t("app.scanAQrCode")} onPress={() => onQr("scan")} style={styles.qrEntry}><Ionicons name="scan-outline" size={17} color={C.purple} /><Text style={styles.qrEntryText}>{t("app.scanQrCode")}</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel={t("app.myQrCode")} onPress={() => onQr("mine")} style={styles.qrEntry}><Ionicons name="qr-code-outline" size={17} color={C.purple} /><Text style={styles.qrEntryText}>{t("app.myQrCode")}</Text></Pressable>{onAddPeople ? <Pressable accessibilityRole="button" accessibilityLabel={t("addPeople.title")} onPress={onAddPeople} style={styles.qrEntry}><Ionicons name="sparkles-outline" size={17} color={C.purple} /><Text style={styles.qrEntryText}>{t("launch.discover")}</Text></Pressable> : null}</View>
      {mode === "direct" && <Input autoFocus value={query} onChangeText={setQuery} placeholder={t("app.searchByNameOr")} autoCapitalize="none" returnKeyType="search" />}
      {mode === "direct" && <View style={{ minHeight: 210, marginTop: 16 }}>
        {busy ? <LoadingLine label={t("app.findingPeople")} /> : error ? <Notice text={error} /> : query.trim().length < 2 ? <Text style={styles.searchHint}>{t("app.enterAtLeastTwo")}</Text> : people.length ? people.map((person) => {
          return <Pressable key={person.id} onPress={() => void start(person)} style={styles.personRow}>
          <PersonBadge person={person} size={45} /><View style={{ flex: 1 }}><Text style={styles.personName}>{person.displayName || person.username}</Text><Text style={styles.personUsername} numberOfLines={1}>@{person.username}{statusLabel(person.status) ? "  ·  " + statusLabel(person.status, { max: 40 }) : ""}</Text></View>{starting === person.id ? <ActivityIndicator color={C.purple} /> : <Ionicons name="arrow-forward-circle-outline" size={23} color={C.purple} />}
        </Pressable>;
        }) : <Text style={styles.searchHint}>{t("app.noOneFoundYet")}</Text>}
      </View>}
    </View></KeyboardAvoidingView>
  </Modal>;
}

/** Grouped inset card for Settings rows: elevated surface, hairline edge, clipped pressed fills. */
function SettingsGroup({ sc, children }: { sc: ScreenColors; children: React.ReactNode }) {
  return <View style={[styles.settingsGroup, { backgroundColor: sc.card, borderColor: sc.cardBorder, shadowColor: sc.shadow, shadowOpacity: sc.shadowOpacity }]}>
    {sc.glass ? <BlurView pointerEvents="none" intensity={26} tint="dark" style={StyleSheet.absoluteFill} /> : null}
    <View style={styles.settingsGroupInner}>{children}</View>
  </View>;
}

function ChromeThemeRow({ cookie }: { cookie: string }) {
  const sc = useScreenColors();
  const chrome = useChromeTheme();
  const themes = useMobileTheme();
  const label = chrome === "floating" ? "AI floating colours" : chrome === "light" ? "Light" : chrome === "dark" ? "Dark" : "System";
  function choose(next: ChromeTheme) {
    void saveChromeTheme(next).catch(() => undefined);
  }
  function restore() {
    void saveChromeTheme("floating");
    themes.setPreview(null);
    void api.clearAppliedTheme({ scope: "app" }, cookie).then(() => themes.refresh()).catch(() => undefined);
  }
  return <Pressable accessibilityRole="button" accessibilityLabel={t("app.appTheme")} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={() => Alert.alert(t("app.appTheme"), t("app.aiFloatingColoursIs"), [
    { text: t("app.aiFloatingColours"), onPress: () => choose("floating") },
    { text: t("app.system"), onPress: () => choose("system") },
    { text: t("app.light"), onPress: () => choose("light") },
    { text: t("app.dark"), onPress: () => choose("dark") },
    { text: t("app.restoreSophiaDefault"), onPress: restore },
    { text: t("app.cancel"), style: "cancel" },
  ])}><View style={[styles.settingIcon, { backgroundColor: sc.iconTile }]}><Ionicons name="color-wand-outline" size={18} color={sc.icon} /></View><View style={{ flex: 1 }}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("app.appTheme")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{label}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>;
}

/** Settings → Language. Saved per device; switching restarts Sophia so text and layout direction change together. */
/** Settings → Auto-translate chats (100% on-device via Google ML Kit). */
function AutoTranslateRow() {
  const sc = useScreenColors();
  const settings = useAutoTranslateSettings();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: settings.enabled }}
      accessibilityLabel={t("autoTranslate.settingsTitle")}
      accessibilityHint={t("autoTranslate.settingsDesc")}
      style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]}
      onPress={() => { void setGlobalAutoTranslate(!settings.enabled); }}
    >
      <View style={[styles.settingIcon, { backgroundColor: sc.iconTile }]}>
        <Ionicons name="language-outline" size={18} color={sc.icon} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.settingTitle, { color: sc.ink }]}>{t("autoTranslate.settingsTitle")}</Text>
        <Text style={[styles.settingMeta, { color: sc.secondary }]}>
          {settings.enabled ? t("autoTranslate.settingsOn") : t("autoTranslate.settingsOff")}
        </Text>
      </View>
      <Ionicons
        name={settings.enabled ? "checkmark-circle" : "ellipse-outline"}
        size={21}
        color={settings.enabled ? sc.accent : sc.chevron}
      />
    </Pressable>
  );
}

function LanguageRow() {
  const sc = useScreenColors();
  const current = appLocale();
  function confirm(next: AppLanguage) {
    if (next === current) return;
    const language = languageLabel(next);
    Alert.alert(t("settings.languageRestartTitle", { language }), t("settings.languageRestartBody"), [
      { text: t("settings.languageRestartNow"), onPress: () => {
        saveAppLanguage(next);
        void restartForLanguage().catch(() => Alert.alert(t("settings.language"), t("settings.languageSaved", { language })));
      } },
      { text: t("settings.languageRestartLater"), onPress: () => {
        saveAppLanguage(next);
        Alert.alert(t("settings.language"), t("settings.languageSaved", { language }));
      } },
      { text: t("cancel"), style: "cancel" },
    ]);
  }
  return <Pressable accessibilityRole="button" accessibilityLabel={t("settings.language") + ", " + languageLabel(current)} accessibilityHint={t("settings.languageHelp")} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={() => Alert.alert(t("settings.language"), t("settings.languageHelp"), [
    ...APP_LANGUAGES.map((item) => ({ text: (item.id === current ? "✓ " : "") + item.label, onPress: () => confirm(item.id) })),
    { text: t("cancel"), style: "cancel" as const },
  ])}><View style={[styles.settingIcon, { backgroundColor: sc.iconTile }]}><Ionicons name="language-outline" size={18} color={sc.icon} /></View><View style={{ flex: 1 }}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("settings.language")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{languageLabel(current)}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>;
}

function You({ profile, cookie, onSignOut, onThemes, onNotifications, onAvatar, onMemory, onConnectedApps, onAgent, onQuests, onUsage, onBilling, onTopup, onCapsules, onSaved, onMyFiles, onDailyYou, onPrivacyData, onHelp }: { profile: SessionUser; cookie: string; onSignOut: () => void; onThemes: () => void; onNotifications: () => void; onAvatar: () => void; onMemory: () => void; onConnectedApps: () => void; onAgent: () => void; onQuests: () => void; onUsage: () => void; onBilling: () => void; onTopup: () => void; onCapsules: () => void; onSaved: () => void; onMyFiles: () => void; onDailyYou: () => void; onPrivacyData: () => void; onHelp: () => void }) {
  const sc = useScreenColors();
  const [characterId, setCharacterId] = useAvatarCharacter();
  const activeCharacter = getCharacter(characterId);
  const [busy, setBusy] = useState(false);
  const reduceMotion = useReduceMotion();
  const scrollJump = useRef<((y: number, animated: boolean) => void) | null>(null);
  const contentY = useRef(25);
  const settingsY = useRef<number | null>(null);
  const pendingSettings = useRef(takeSettingsRequest());
  const openSettings = useCallback(() => {
    if (settingsY.current === null) { pendingSettings.current = true; return; }
    pendingSettings.current = false;
    if (scrollJump.current) scrollJump.current(Math.max(0, contentY.current + settingsY.current - 8), !reduceMotion);
    else setTimeout(() => scrollJump.current?.(Math.max(0, contentY.current + (settingsY.current ?? 0) - 8), !reduceMotion), 0);
  }, [reduceMotion]);
  useEffect(() => subscribeSettingsRequest(openSettings), [openSettings]);
  async function signOut() {
    setBusy(true);
    try { await onSignOut(); } finally { setBusy(false); }
  }
  return <ScrollPage tab="you" scrollJump={scrollJump}>
    <FadeIn onLayout={(event) => { contentY.current = event.nativeEvent.layout.y; }}><Heading title={t("app.aSpaceThatS")} subtitle={t("app.yourAccountPrivacyAnd")} titleColor={sc.ink} subtitleColor={sc.secondary} />
      <ProfileCard profile={profile} />
      <Pressable accessibilityRole="button" accessibilityLabel={t("you.settings")} accessibilityHint={t("you.settingsHint")} onPress={openSettings} style={({ pressed }) => [styles.settingRow, { minHeight: 60, paddingHorizontal: 14, marginBottom: 14, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: sc.cardBorder, borderBottomColor: sc.cardBorder, backgroundColor: pressed ? sc.pressed : sc.card }]}>
        <View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="settings-outline" size={18} color={sc.icon} /></View>
        <View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("you.settings")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("you.settingsHint")}</Text></View>
        <Ionicons name="arrow-down-outline" size={17} color={sc.chevron} />
      </Pressable>
      <View style={{ marginBottom: 12 }}>
        <UsageMeterCard cookie={cookie} compact onPress={onBilling} onUpgrade={onBilling} onTopup={onTopup} />
      </View>
      <Eyebrow color={sc.secondary}>{t("app.yourSophia")}</Eyebrow>
      <SettingsGroup sc={sc}>
      <PressableScale accessibilityRole="button" style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={() => requestOpenStudio(null)}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="construct" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("app.livingStudio")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("app.buildRealAppsWith")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></PressableScale>
      <PressableScale accessibilityRole="button" style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onAgent}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="git-compare" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("app.negotiatingAgent")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("app.rulesForTimesAnd")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></PressableScale>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={() => setCharacterId(characterId === "sophia" ? "oscar" : "sophia")}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name={characterId === "sophia" ? "sparkles" : "person-outline"} size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("launch.companionSetting", { name: activeCharacter.name })}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("launch.switchCompanion")}</Text></View><Ionicons name="swap-horizontal-outline" size={18} color={sc.icon} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onAvatar}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="body-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("app.talkWithSophia")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("app.fullLengthAvatarFace")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onMemory}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="book-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("memory.timelineTitle")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("memory.timelineHint")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onCapsules}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="hourglass-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("capsule.title")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("capsule.subtitle")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onSaved}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="bookmark-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("saved.title")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("saved.entryMeta")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onBilling}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="card-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("billing.title")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("billing.entryMeta")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onDailyYou}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="sunny-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("dailyYou.title")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("dailyYou.entryMeta")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onPrivacyData}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="shield-checkmark-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{tLegal("entryTitle")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{tLegal("entryMeta")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onMyFiles}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="folder-open-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("myFiles.title")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("myFiles.entryMeta")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onConnectedApps}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="apps-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("app.connectedApps")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("app.gmailOutlookAndCalendars")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={() => Alert.alert(t("app.yourPrivacy"), t("app.sophiaStoresEncryptedMessage"))}><View style={[styles.settingIcon,{backgroundColor:sc.privacyTile}]}><Ionicons name="lock-closed-outline" size={18} color={sc.privacy} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("app.privacySecurity")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("app.endToEndEncrypted")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      </SettingsGroup>
      <View onLayout={(event) => { settingsY.current = event.nativeEvent.layout.y; if (pendingSettings.current) openSettings(); }} style={{ paddingTop: 22, paddingBottom: 10 }}>
        <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: "700", color: sc.ink }}>{t("you.settings")}</Text>
      </View>
      <SettingsGroup sc={sc}>
      <ChromeThemeRow cookie={cookie} />
      <LanguageRow />
        <AutoTranslateRow />
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onThemes}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="color-palette-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("app.themes")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("app.generateAPaletteAnd")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onNotifications}><View style={[styles.settingIcon,{backgroundColor:sc.privacyTile}]}><Ionicons name="notifications-outline" size={18} color={sc.privacy} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("app.notifications")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("app.alertsWithoutMessageText")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onUsage}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="stats-chart-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("app.usage")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("app.howMuchYouUse")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <EmailSecurityRow cookie={cookie} />
      <QuestsRow onPress={onQuests} />
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={() => requestWelcomeTour()}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="play-circle-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("explore.appTour")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("explore.appTourMeta")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <AppLockRow />
      <SoundsRow />
      <Pressable accessibilityRole="button" hitSlop={4} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onHelp}><View style={[styles.settingIcon,{backgroundColor:sc.iconTile}]}><Ionicons name="help-buoy-outline" size={18} color={sc.icon} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("support.title")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{t("support.entryMeta")}</Text></View><Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} /></Pressable>
      <CheckForUpdatesRow />
      </SettingsGroup>
      <Card glassTint={sc.scheme === "dark" ? "dark" : "light"} style={{ ...styles.deviceInfo, backgroundColor: sc.deviceFill, borderColor: sc.cardBorder }}><Ionicons name="phone-portrait-outline" size={17} color={sc.secondary} /><Text style={[styles.deviceInfoText, { color: sc.secondary }]}>{t("app.thisAppIsSigned")}</Text></Card>
      <ActionButton title={t("app.signOut")} icon="log-out-outline" onPress={() => void signOut()} busy={busy} secondary tone={{ fill: sc.signOutFill, ink: sc.signOutInk }} />
      <Text style={[styles.versionText, { color: sc.tertiary }]}>{t("app.versionLine", { version: installedLabel(installedApp()) })}</Text>
    </FadeIn>
  </ScrollPage>;
}

function QuestsRow({ onPress }: { onPress: () => void }) {
  const sc = useScreenColors();
  const progress = questProgress(useQuests());
  return <Pressable accessibilityRole="button" accessibilityLabel={t("app.questsA11y", { done: progress.done, total: progress.total })} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={onPress}>
    <ProgressRing ratio={progress.ratio} size={36} stroke={4} />
    <View style={{flex:1}}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("app.tutorialQuests")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{progress.complete ? t("app.allDoneReplayAny") : t("app.questsProgressSkip", { done: progress.done, total: progress.total })}</Text></View>
    <Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} />
  </Pressable>;
}

function SoundsRow() {
  const sc = useScreenColors();
  const [on, setOn] = useState(soundsEnabled());
  useEffect(() => subscribeSounds(setOn), []);
  return <Pressable accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={t("app.sounds")} style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={() => setSoundsEnabled(!on)}>
    <View style={[styles.settingIcon, { backgroundColor: sc.iconTile }]}><Ionicons name={on ? "musical-notes-outline" : "volume-mute-outline"} size={18} color={sc.icon} /></View>
    <View style={{ flex: 1 }}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("app.sounds")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{on ? t("app.playfulTapsPageTurns") : t("app.off")}</Text></View>
    <Switch accessibilityLabel={t("app.sounds")} trackColor={{ false: sc.switchOff, true: sc.switchOn }} thumbColor="#FFFFFF" ios_backgroundColor={sc.switchOff} value={on} onValueChange={(next) => { setSoundsEnabled(next); if (next) playUi("tap"); }} />
  </Pressable>;
}

function AppLockRow() {
  const colors = useColors();
  const sc = useScreenColors();
  const [enabled, setEnabled] = useState(appLockEnabled());
  const [delay, setDelay] = useState<LockDelayMs>(currentLockDelayMs());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void loadAppLock().then((loaded) => { setEnabled(loaded.enabled); setDelay(loaded.delayMs); }).catch(() => undefined);
    return subscribeAppLockSetting(() => setEnabled(appLockEnabled()));
  }, []);
  const delayLabel = delay === 0 ? t("lockImmediate") : delay === 30_000 ? t("lock30") : t("lock60");
  async function toggle(next: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      await saveAppLockEnabled(next);
      await applyAppLockSetting(next);
      setEnabled(next);
    } catch {
      Alert.alert(t("appLockTitle"), t("appLockFailed"));
    } finally { setBusy(false); }
  }
  function chooseDelay(next: LockDelayMs) {
    setDelay(next);
    void saveLockDelayMs(next).catch(() => undefined);
  }
  return <Pressable
    accessibilityRole="button"
    accessibilityLabel={t("appLockTitle")}
    style={({ pressed }) => [styles.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]}
    onPress={() => enabled
      ? Alert.alert(t("appLockTitle"), t("lockHelp"), [
        { text: t("lockImmediate"), onPress: () => chooseDelay(0) },
        { text: t("lock30"), onPress: () => chooseDelay(30_000) },
        { text: t("lock60"), onPress: () => chooseDelay(60_000) },
        { text: t("cancel"), style: "cancel" },
      ])
      : Alert.alert(t("appLockTitle"), t("appLockHelp"))}
  ><View style={[styles.settingIcon, { backgroundColor: sc.iconTile }]}><Ionicons name="lock-closed-outline" size={18} color={sc.icon} /></View><View style={{ flex: 1 }}><Text style={[styles.settingTitle, { color: sc.ink }]}>{t("appLockTitle")}</Text><Text style={[styles.settingMeta, { color: sc.secondary }]}>{enabled ? `${t("appLockOnMeta")} · ${delayLabel}` : t("appLockOffMeta")}</Text></View><Switch accessibilityLabel={t("appLockTitle")} trackColor={{ false: sc.switchOff, true: sc.switchOn }} thumbColor="#FFFFFF" ios_backgroundColor={sc.switchOff} value={enabled} disabled={busy} onValueChange={(next) => void toggle(next)} /></Pressable>;
}

function NativeChat({ conversation, cookie }: { conversation: Conversation; cookie: string }) {
  return <NativeThread conversation={conversation} cookie={cookie} />;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg }, center: { alignItems: "center", justifyContent: "center" }, fill: { flex: 1 }, main: { flex: 1, overflow: "hidden" },
  authScrollContent: { flexGrow: 1 }, authenticatorCard: { gap: 12, padding: 14 }, authenticatorTitle: { color: C.ink, fontSize: 14, fontWeight: "700" }, authenticatorCopy: { color: C.muted, fontSize: 12, lineHeight: 18 }, authenticatorSecret: { color: C.purple, backgroundColor: C.lilac, borderRadius: 12, padding: 13, textAlign: "center", fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontWeight: "700", letterSpacing: 1 }, recoveryCodesCard: { gap: 14, padding: 15 }, recoveryCodes: { color: C.ink, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontSize: 13, lineHeight: 24, textAlign: "center" }, recoverySavedRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 }, recoverySavedText: { color: C.ink, fontSize: 12, lineHeight: 18, flex: 1 },
  appHeader: { minHeight: 59, paddingHorizontal: 20, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, position: "relative" },
  headerRow: { width: "100%", minHeight: 58, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  avatarHeaderSlot: { width: 80, height: 48 },
  headerRightCluster: { position: "absolute", end: 16, top: 7, flexDirection: "row", alignItems: "center", gap: 8, zIndex: 30, overflow: "visible" },
  sophiaHeaderBtn: { width: 36, height: 36 },
  youHeaderBtn: { width: 36, height: 36, borderRadius: 18, overflow: "hidden" },
  avatarHeaderStage: { position: "absolute", right: 20, top: 7, width: 44, height: 44 },
  avatarRoomHeader: { height: 350, minHeight: 350, alignItems: "center", paddingHorizontal: 20 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12 }, brandMark: { width: 30, height: 30, borderRadius: 11, backgroundColor: C.purple, alignItems: "center", justifyContent: "center" }, brandLetter: { color: "white", fontFamily: "Georgia", fontStyle: "italic", fontSize: 22, marginTop: -2 }, brandLarge: { color: C.ink, fontFamily: "Georgia", fontSize: 25, letterSpacing: -0.6 }, headerWordmark: { color: C.ink, fontFamily: "Georgia", fontSize: 20, letterSpacing: -0.5, marginLeft: 1, marginRight: "auto" }, profileImage: { width: 36, height: 36, borderRadius: 13 }, subpageTitle: { color: C.ink, fontSize: 15, fontWeight: "700", flex: 1, textAlign: "center" },
  securePill: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: C.greenWash, paddingHorizontal: 9, minHeight: 32, borderRadius: 20 }, securePillText: { color: C.green, fontSize: 10, fontWeight: "700" },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 0 },
  headerIcon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  skeletonAvatar: { width: 52, height: 52, borderRadius: 18 },
  skeletonLine: { height: 10, borderRadius: 6 },
  tabBarFloating: { position: "absolute", left: 0, right: 0, bottom: 0 },
  tabBar: { minHeight: 67, flexDirection: "row", backgroundColor: "#FFFEFC", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingHorizontal: 6, paddingTop: 5, paddingBottom: Platform.OS === "ios" ? 1 : 6 }, tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2, minHeight: 56 }, tabIcon: { height: 29, minWidth: 51, borderRadius: 15, alignItems: "center", justifyContent: "center", overflow: "hidden" }, tabIconActive: { backgroundColor: C.lilac, borderRadius: 15 }, tabText: { color: C.muted, fontSize: 10, fontWeight: "600" }, tabTextActive: { color: C.purple, fontWeight: "700" },
  startupLabel: { color: C.muted, fontSize: 13, marginTop: 14 }, loginScreen: { flex: 1, justifyContent: "center", paddingHorizontal: 27, paddingBottom: 30 }, loginTitle: { color: C.ink, fontFamily: "Georgia", fontSize: 41, lineHeight: 47, letterSpacing: -1.5, marginTop: 13 }, loginCopy: { color: C.muted, fontSize: 15, lineHeight: 23, marginTop: 12, maxWidth: 290 }, loginForm: { gap: 17, marginTop: 30 }, loginFoot: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, marginTop: 27 }, loginFootText: { color: C.muted, fontSize: 11 }, textAction: { alignItems: "center", padding: 10 }, textActionLabel: { color: C.purple, fontSize: 13, fontWeight: "600" },
  pageContent: { paddingHorizontal: 22, paddingTop: 25, paddingBottom: 34, gap: 14 },
  taskRow: { minHeight: 61, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 3, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line }, checkButton: { width: 23, height: 23, borderRadius: 8, borderWidth: 1.5, borderColor: C.lilac2, alignItems: "center", justifyContent: "center" }, checkButtonDone: { backgroundColor: C.green, borderColor: C.green }, taskTitle: { color: C.ink, fontSize: 13, fontWeight: "600" }, taskTitleDone: { color: C.muted, textDecorationLine: "line-through" }, taskDue: { color: C.muted, fontSize: 10, marginTop: 4 }, emptyAction: { marginTop: 14, paddingVertical: 7 }, emptyActionText: { color: C.purple, fontSize: 13, fontWeight: "700" },
  inboxPage: { paddingTop: 26 }, encryptionCallout: { flexDirection: "row", gap: 9, padding: 13, borderRadius: 15, backgroundColor: C.greenWash, marginBottom: 17 }, encryptionCopy: { color: C.green, fontSize: 11, lineHeight: 16, flex: 1 }, conversationList: { backgroundColor: "white", borderWidth: 1, borderColor: C.line, borderRadius: 22, paddingHorizontal: 13, overflow: "hidden", shadowOffset: { width: 0, height: 6 }, shadowRadius: 18, elevation: 1 }, conversationRowBleed: { marginHorizontal: -13, paddingHorizontal: 13 }, conversationRow: { flexDirection: "row", alignItems: "center", minHeight: 76, gap: 13, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, paddingVertical: 11 }, rowPressed: { opacity: 0.82 }, conversationCopy: { flex: 1, gap: 7 }, conversationTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 }, conversationTitle: { color: C.ink, fontSize: 14, fontWeight: "700", flex: 1 }, conversationNameRow: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }, conversationTitleShrink: { flex: 0, flexShrink: 1 }, conversationStatus: { flexShrink: 2, maxWidth: "55%" }, conversationTime: { color: C.faint, fontSize: 9 }, conversationSubRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, conversationSubtitle: { color: C.muted, fontSize: 11, flex: 1 }, unreadBadge: { minWidth: 21, height: 21, paddingHorizontal: 5, borderRadius: 11, backgroundColor: C.purple, alignItems: "center", justifyContent: "center" }, unreadText: { color: "white", fontSize: 10, fontWeight: "700" }, inboxFootnote: { color: C.faint, fontSize: 10, textAlign: "center", marginTop: 17 },
  sheetScrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(35,31,44,0.32)" }, sheet: { minHeight: "53%", maxHeight: "90%", paddingHorizontal: 23, paddingTop: 12, paddingBottom: Platform.OS === "ios" ? 30 : 22, backgroundColor: C.bg, borderTopStartRadius: 28, borderTopEndRadius: 28 }, sheetHandle: { width: 38, height: 4, borderRadius: 2, backgroundColor: C.lilac2, alignSelf: "center", marginBottom: 18 }, sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 18 }, sheetTitle: { color: C.ink, fontFamily: "Georgia", fontSize: 23, marginTop: 4 }, searchHint: { color: C.muted, fontSize: 12, lineHeight: 18, textAlign: "center", paddingTop: 30 }, personRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 62, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line }, personName: { color: C.ink, fontSize: 13, fontWeight: "700" }, personUsername: { color: C.muted, fontSize: 11, marginTop: 3 },
  qrEntry: { flex: 1, minHeight: 42, borderRadius: 14, borderWidth: 1, borderColor: C.lilac2, backgroundColor: C.lilac, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7 }, qrEntryText: { color: C.purple, fontSize: 12, fontWeight: "700" },
  groupModeRow: { flexDirection: "row", gap: 8, marginBottom: 13 }, groupModeButton: { minHeight: 37, paddingHorizontal: 12, borderRadius: 13, borderWidth: 1, borderColor: C.line, backgroundColor: C.paper, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, flex: 1 }, groupModeButtonActive: { backgroundColor: C.lilac, borderColor: C.lilac2 }, groupModeText: { color: C.muted, fontSize: 11, fontWeight: "600" }, groupModeTextActive: { color: C.purple }, memberCheck: { width: 22, height: 22, borderRadius: 8, borderWidth: 1.5, borderColor: C.lilac2, alignItems: "center", justifyContent: "center" }, memberCheckOn: { backgroundColor: C.purple, borderColor: C.purple }, groupCreateFooter: { paddingTop: 12, gap: 8 }, selectedCount: { color: C.muted, fontSize: 11, textAlign: "center" },
  createSpaceCard: { gap: 14 }, kindRow: { flexDirection: "row", gap: 9 }, kindOption: { flex: 1, minHeight: 43, borderRadius: 13, borderWidth: 1, borderColor: C.line, backgroundColor: "white", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }, kindOptionActive: { backgroundColor: C.lilac, borderColor: C.lilac2 }, kindLabel: { color: C.muted, fontSize: 12, fontWeight: "600" }, spaceCard: { marginBottom: 2, padding: 18, borderRadius: 22, borderWidth: 1, borderColor: C.line, backgroundColor: C.paper }, spaceCardSelected: { borderColor: C.lilac2, backgroundColor: "#FBF9FF" }, spaceTop: { flexDirection: "row", alignItems: "center", gap: 12 }, spaceIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: C.lilac, alignItems: "center", justifyContent: "center" }, spaceName: { color: C.ink, fontSize: 14, fontWeight: "700" }, spaceMeta: { color: C.muted, fontSize: 10, marginTop: 4 }, spaceDivider: { height: 1, backgroundColor: C.line, marginVertical: 13 }, spaceBottom: { flexDirection: "row", justifyContent: "space-between" },
  workspaceDetailCard: { marginTop: 12, gap: 14 }, workspaceDetailHeading: { flexDirection: "row", alignItems: "center", gap: 12 }, workspaceDetailName: { color: C.ink, fontFamily: "Georgia", fontSize: 23, marginTop: 5 }, workspaceSectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 4 }, workspaceSectionTitle: { color: C.ink, fontSize: 13, fontWeight: "700" }, workspaceHelp: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: -8 }, workspaceAddMembers: { gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 13 }, workspaceAddMemberRow: { minHeight: 50, flexDirection: "row", alignItems: "center", gap: 9 }, workspaceMemberNotice: { color: C.green, fontSize: 11, lineHeight: 16 }, workspaceMemberRow: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingVertical: 7 }, workspaceMemberSelect: { flex: 1, minHeight: 45, flexDirection: "row", alignItems: "center", gap: 9 }, workspaceMemberName: { color: C.ink, fontSize: 12, fontWeight: "600" }, workspaceMessageButton: { minHeight: 38, paddingHorizontal: 10, borderRadius: 12, backgroundColor: C.lilac, flexDirection: "row", alignItems: "center", gap: 5 }, workspaceMessageLabel: { color: C.purple, fontSize: 10, fontWeight: "700" }, workspaceGroupComposer: { gap: 11, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 13 }, workspaceInviteNotice: { backgroundColor: C.amberWash, borderRadius: 14, padding: 12, gap: 7 }, workspaceInviteTitle: { color: "#805820", fontSize: 12, fontWeight: "700" }, workspaceInviteLink: { color: C.ink, fontSize: 11, lineHeight: 17 }, workspaceInviteHint: { color: "#805820", fontSize: 10, lineHeight: 15 }, workspaceInvites: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 13, gap: 10 }, workspaceInviteRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }, revokeInviteLabel: { color: C.red, fontSize: 11, fontWeight: "700", padding: 6 },
  profileCard: { flexDirection: "row", alignItems: "center", gap: 14, marginBottom: 26 }, profileName: { color: C.ink, fontSize: 15, fontWeight: "700" }, profileHandle: { color: C.muted, fontSize: 11, marginTop: 4 }, verifiedMark: { width: 31, height: 31, borderRadius: 12, backgroundColor: C.greenWash, alignItems: "center", justifyContent: "center" }, settingsGroup: { borderRadius: 22, borderWidth: 1, overflow: "hidden", shadowOffset: { width: 0, height: 6 }, shadowRadius: 18, elevation: 1 },
  settingsGroupInner: { paddingHorizontal: 16 },
  settingRow: { minHeight: 72, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, flexDirection: "row", alignItems: "center", gap: 12 }, settingIcon: { width: 39, height: 39, borderRadius: 13, alignItems: "center", justifyContent: "center" }, settingTitle: { color: C.ink, fontSize: 13, fontWeight: "700" }, settingMeta: { color: C.muted, fontSize: 10, marginTop: 4 }, deviceInfo: { marginTop: 18, flexDirection: "row", alignItems: "flex-start", gap: 10, backgroundColor: "#F0EFF1" }, deviceInfoText: { color: C.muted, fontSize: 11, lineHeight: 16, flex: 1 }, versionText: { textAlign: "center", color: C.faint, fontSize: 10, paddingVertical: 15 }, consentCheck: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: C.lilac2, alignItems: "center", justifyContent: "center" }, consentCheckOn: { backgroundColor: C.purple, borderColor: C.purple },
  chatHeader: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8 },
  chatBack: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  chatIdentity: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 },
  chatIdentityText: { flex: 1, minWidth: 0 },
  chatHeaderTitle: { fontSize: 16, fontWeight: "700" },
  chatSubtitle: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 1 },
  chatSubtitleText: { fontSize: 11, fontWeight: "600" },
  chatMenu: { position: "absolute", right: 10, minWidth: 210, maxWidth: 280, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 4, elevation: 8, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
  chatMenuItem: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
  chatMenuText: { flex: 1, fontSize: 15, fontWeight: "600" },
});
