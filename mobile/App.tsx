import { Ionicons } from "@expo/vector-icons";
import { reloadAppAsync } from "expo";
import * as Notifications from "expo-notifications";
import * as Haptics from "expo-haptics";
import * as Localization from "expo-localization";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  FlatList,
  I18nManager,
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
import * as SystemUI from "expo-system-ui";
import Animated, { Easing, FadeIn as RFadeIn, ZoomIn, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { PageDeck, type DeckSide } from "./src/page-deck";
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
import { t } from "./src/i18n";
import { wipeDecryptedCache } from "./src/media-cache";
import { NativeThread } from "./src/native-thread";
import { NotificationSettings } from "./src/notification-settings";
import { UsageScreen } from "./src/usage-screen";
import { EmailSecurityRow, ForgotPasswordModal } from "./src/account-recovery";
import { CheckForUpdatesRow, UpdateNoticeHost } from "./src/app-update-ui";
import { installedApp, requestUpdateSheet } from "./src/app-update-service";
import { installedLabel } from "./src/app-update";
import { registerBackgroundNotifications } from "./src/notification-task";
import { currentPushToken, registerPushOnSignIn } from "./src/push-registration";
import { MobileThemeProvider, useMobileTheme } from "./src/theme-provider";
import { ThemeStudio } from "./src/theme-studio";
import { rememberQuickReply } from "../frontend/lib/notifications/reply-store";
import { FloatingBackdrop, useCalmMotion } from "./src/floating-backdrop";
import { useChromeTheme, useColors } from "./src/theme";
import { saveChromeTheme, type ChromeTheme } from "./src/theme-preference";
import { PersonBadge } from "./src/person-badge";
import { AvatarStage, avatarBackdropFor, preloadAvatar } from "./src/avatar-stage";
import { DEFAULT_FILL_FRAME, type AvatarFrame } from "./src/avatar-framing";
import { AvatarRoom } from "./src/avatar-room";
import type { StudioScene } from "../frontend/lib/sophia/studio-scene";
import { sophiaConductor } from "./src/sophia-conductor";
import { avatarActionForPage, type AvatarAction } from "./src/avatar-director";
import type { SophiaActionDirective } from "./src/avatar-motion";
import { SophiaMemoryScreen } from "./src/sophia-memory-screen";
import { InterviewHost } from "./src/interview-screen";
import { ConnectedAppsScreen } from "./src/connected-apps-screen";
import { LoadingExperience } from "./src/loading-experience";
import { LivingStudio } from "./src/living-studio";
import { LivingStudioBuilder } from "./src/studio-screen";
import { requestOpenStudio, subscribeOpenStudio } from "./src/studio-nav";
import { requestChatInfo, type InfoTabRequest } from "./src/chat-info-bridge";
import { headerActions, menuItems, type MenuItem } from "./src/chat-header-model";
import { AgentPersonaScreen, NegotiationsScreen } from "./src/agent-screens";
import { KnowledgeScreen } from "./src/knowledge-screen";
import { DailyBriefCard } from "./src/daily-brief-card";
import { SUBPAGE_TITLES, isSubpage as isSubpageOf, isTab, pageForNavTarget, subpageParent as parentOf, type Page, type Tab } from "./src/app-pages";
import { PUSH_MS, EASE_OUT_CURVE, type PushDirection } from "./src/page-transition";
import { directionCode, pageEntering, pageExiting } from "./src/page-transition-anim";
import { ProgressRing, QuestCard, QuestToast, QuestsScreen, useQuests } from "./src/quests-ui";
import { markQuest } from "./src/quest-store";
import { questProgress, type QuestId } from "./src/quests";
import type { NavTarget } from "../frontend/lib/living/ui-spec";
import { ActionButton, Avatar, C, Card, EmptyState, Eyebrow, FadeIn, Heading, Input, LoadingLine, Notice, RoundAction } from "./src/ui";

const TABS: { id: Tab; title: string; icon: keyof typeof Ionicons.glyphMap; selected: keyof typeof Ionicons.glyphMap }[] = [
  { id: "inbox", title: "Inbox", icon: "chatbubbles-outline", selected: "chatbubbles" },
  { id: "you", title: "You", icon: "person-outline", selected: "person" },
];
function message(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
function prettyTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}
function conversationName(item: Conversation) {
  return item.type === "GROUP" ? item.title || "Group conversation" : item.peer?.displayName || `@${item.peer?.username || "person"}`;
}

export default function App() {
  useEffect(() => { prepareSounds(); }, []);
  useEffect(() => {
    const rtl = Localization.getLocales()[0]?.languageCode === "ar";
    I18nManager.allowRTL(true);
    if (I18nManager.isRTL === rtl) return;
    I18nManager.forceRTL(rtl);
    void reloadAppAsync();
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
        <SafeAreaProvider><AppContent /><UpdateNoticeHost /><AlertToastHost /></SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

function AppContent() {
  const [cookie, setCookie] = useState<string | null>(null);
  const [profile, setProfile] = useState<SessionUser | null>(null);
  const [booting, setBooting] = useState(true);
  const [page, setPage] = useState<Page>("inbox");
  const [activeTab, setActiveTab] = useState<Tab>("inbox");
  // Sophia is the first page; chats lie underneath and are reached by turning her page.
  const [deck, setDeck] = useState<DeckSide>("home");
  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  // Chat cards, the attach menu and You → Living Studio open the Studio page from anywhere.
  const openStudioRef = useRef<() => void>(() => undefined);
  openStudioRef.current = () => { setChatOpen(false); setDeck("app"); navigate("studio"); };
  useEffect(() => subscribeOpenStudio(() => openStudioRef.current()), []);
  const [chatOrigin, setChatOrigin] = useState<DiveOrigin | null>(null);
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
  const tabBarSlideStyle = useAnimatedStyle(() => ({ opacity: tabBarShown.value, transform: [{ translateY: (1 - tabBarShown.value) * tabBarHeight }] }));
  const [avatarAction, setAvatarAction] = useState<AvatarAction>("idle");
  const [avatarAutomatic, setAvatarAutomatic] = useState(true);
  const [avatarDirectives, setAvatarDirectives] = useState<SophiaActionDirective[]>([]);
  const [avatarSpeech, setAvatarSpeech] = useState<{ text: string; startedAt: number } | null>(null);
  const [avatarFrame, setAvatarFrame] = useState<AvatarFrame>(DEFAULT_FILL_FRAME);
  const [studioScene, setStudioScene] = useState<StudioScene | null>(null);
  const colors = useColors();
  const chrome = useChromeTheme();
  const calmMotion = useCalmMotion();

  const [bootError, setBootError] = useState(false);
  const [bootAttempt, setBootAttempt] = useState(0);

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

  const signIn = useCallback(async (session: string, password?: string) => {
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
    setPage("inbox"); setActiveTab("inbox"); setDeck("home");
  }, []);

  useEffect(() => {
    // Warm Sophia's model and colours during boot so the Avatar Room opens straight to her.
    preloadAvatar();
  }, []);

  const signOut = useCallback(async () => {
    const session = cookie;
const token = currentPushToken();
    await wipeDecryptedCache().catch(() => undefined);
    // Sign-out wipes the stay-unlocked keys from the keystore as well as the in-memory keys.
    await wipeRememberedDevices().catch(() => undefined);
    setCookie(null); setProfile(null); setPage("inbox"); setActiveTab("inbox"); setDeck("home"); setActiveConversation(null); setChatOpen(false);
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
      setCookie(null); setProfile(null); setPage("inbox"); setActiveTab("inbox"); setDeck("home"); setActiveConversation(null); setChatOpen(false);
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
  useEffect(() => {
    if (!cookie) return;
    const conversationId = effectivePage === "chat" ? activeConversation?.id ?? null : null;
    const timer = setInterval(() => {
      void api.setNotificationPresence({ conversationId, foreground: true }, cookie).catch(() => undefined);
    }, 20_000);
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
      if (chatOpen) { setChatOpen(false); return true; }
      if (deck === "home") return false;
      if (isSubpage) { goBack(); return true; }
      // Top of chats: turn the page back to Sophia.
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
    if (next === "avatar") { setDeck("home"); markQuest("avatar"); return; }
    if (next === "chat") { if (activeConversation) setChatOpen(true); return; }
    const tab = isTab(next);
    setDirection(tab ? "tab" : "forward");
    setPage(next);
    if (tab) setActiveTab(next as Tab);
  }

  /** Where a Sophia-generated screen or mini-app may navigate (a fixed allow-list). */
  function navigateTo(to: NavTarget) {
    if (to === "avatar") { setChatOpen(false); setDeck("home"); return; }
    setChatOpen(false);
    setDeck("app");
    // "today" and "plan" are kept as nav targets for saved mini-apps; both pages are gone, so they open Inbox (where the Daily brief lives).
    const target = pageForNavTarget(to);
    if (target !== "avatar") navigate(target);
  }

  function openConversationById(conversationId: string) {
    if (!cookie) return;
    void api.conversations(cookie).then((result) => {
      const found = result.conversations.find((conversation) => conversation.id === conversationId);
      if (found) openConversation(found);
    }).catch(() => undefined);
  }

  function goBack() {
    void Haptics.selectionAsync().catch(() => undefined);
    setDirection("back");
    setPage(parentOf(page));
  }

  function openConversation(conversation: Conversation, origin?: DiveOrigin) {
    setChatOrigin(origin ?? null);
    setActiveConversation(conversation);
    setChatOpen(true);
  }

  const lockGate = cookie ? <AppLockGate onSignOut={() => void signOut()} /> : null;

  if (booting) return <Startup />;
  if (bootError) return <OfflineStart onRetry={() => { setBooting(true); setBootAttempt((value) => value + 1); }} />;
  if (!cookie || !profile) return <Login onSignedIn={signIn} />;
  const themedChrome = page === "inbox";
  const title = SUBPAGE_TITLES[page] ?? null;
  const floating = chrome === "floating";
  const dark = colors.scheme === "dark";
  const headerBg = themedChrome ? colors.bg : floating ? "transparent" : colors.bg;
  const tabBarBg = floating ? "rgba(8,12,24,0.92)" : dark ? colors.paper : "#FFFEFC";
  const entering = pageEntering(pushDirection, reduceMotion);
  const exiting = pageExiting(pushDirectionSV, reduceMotion);

  const home = (live: boolean) => <View style={{ flex: 1, backgroundColor: colors.bg }}>
    {live ? <AvatarStage
      fill
      person={profile}
      action={avatarAction}
      directives={avatarDirectives}
      speechText={avatarSpeech?.text ?? ""}
      speechStartedAt={avatarSpeech?.startedAt ?? null}
      frame={avatarFrame}
      backdrop={avatarBackdropFor(colors)}
      conductor={sophiaConductor}
      studioScene={studioScene}
    /> : null}
    <AvatarRoom
      onFrame={setAvatarFrame}
      cookie={cookie}
      automatic={avatarAutomatic}
      onAutomaticChange={setAvatarAutomatic}
      onDirectives={setAvatarDirectives}
      conductor={sophiaConductor}
      onOpenChat={openConversation}
      scene={studioScene}
      onSceneChange={setStudioScene}
      onExit={() => setDeck("app")}
      onOpenConnectedApps={() => { navigate("connected-apps"); setDeck("app"); }}
    />
  </View>;

  const shell = <View style={styles.fill}>
    <Animated.View style={[styles.fill, { backgroundColor: colors.bg }, diveBackdrop]}>
      {floating ? <FloatingBackdrop calm={calmMotion} /> : null}
      <View style={[styles.appHeader, { paddingTop: insets.top, backgroundColor: headerBg }, themedChrome && { borderBottomColor: colors.line }]}>
        <View style={styles.headerRow}>
          {isSubpage ? <RoundAction icon="chevron-back" accessibilityLabel="Go back" onPress={goBack} /> : <Brand />}
          <Animated.View key={title ?? "brand"} entering={RFadeIn.duration(200)} style={{ flex: 1 }}>
            {isSubpage ? <Text numberOfLines={1} style={[styles.subpageTitle, { color: colors.ink }]}>{title}</Text> : <Text style={[styles.headerWordmark, { color: colors.ink }]}>sophia</Text>}
          </Animated.View>
          <View style={styles.avatarHeaderSlot} />
        </View>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Turn back to Sophia"
          pressedScale={0.9}
          haptic
          onPress={() => setDeck("home")}
          style={[styles.avatarHeaderStage, { top: insets.top + 7 }]}
        >
          {deck === "app" ? <AvatarStage person={profile} size={44} action={avatarAction} /> : <View />}
        </PressableScale>
      </View>

      <Animated.View style={[styles.main, { backgroundColor: floating ? "transparent" : colors.bg }, tabBarInsetStyle]}>
        <Animated.View key={page} entering={entering} exiting={exiting} style={styles.fill}>
          {page === "inbox" && <Inbox cookie={cookie} onOpen={openConversation} onQuest={goQuest} onQuests={() => navigate("quests")} />}
          {page === "you" && <You profile={profile} cookie={cookie} onSignOut={signOut} onThemes={() => navigate("themes")} onNotifications={() => navigate("notifications")} onAvatar={() => navigate("avatar")} onMemory={() => navigate("sophia-memory")} onConnectedApps={() => navigate("connected-apps")} onLiving={() => navigate("living")} onAgent={() => navigate("agent")} onQuests={() => navigate("quests")} onUsage={() => navigate("usage")} />}
          {page === "themes" && <ThemeStudio cookie={cookie} />}
          {page === "notifications" && <NotificationSettings cookie={cookie} />}
          {page === "sophia-memory" && <SophiaMemoryScreen cookie={cookie} />}
          {page === "connected-apps" && <ConnectedAppsScreen cookie={cookie} />}
          {page === "agent" && <AgentPersonaScreen onOpenNegotiations={() => navigate("negotiations")} onOpenKnowledge={() => navigate("knowledge")} />}
          {page === "knowledge" && <KnowledgeScreen />}
          {page === "usage" && <UsageScreen cookie={cookie} />}
          {page === "quests" && <QuestsScreen onGo={goQuest} />}
          {page === "negotiations" && <NegotiationsScreen onOpenChat={openConversationById} />}
          {page === "studio" && <LivingStudioBuilder cookie={cookie} onOpenConversation={(conversation) => openConversation(conversation)} />}
          {page === "living" && <LivingStudio cookie={cookie} onNavigate={navigateTo} onOpenConversation={(conversation) => openConversation(conversation)} />}
        </Animated.View>
      </Animated.View>

      <Animated.View pointerEvents={isSubpage ? "none" : "auto"} accessibilityElementsHidden={isSubpage} importantForAccessibility={isSubpage ? "no-hide-descendants" : "auto"} onLayout={(event) => setTabBarHeight(event.nativeEvent.layout.height)} style={[styles.tabBar, styles.tabBarFloating, tabBarSlideStyle, { backgroundColor: tabBarBg, paddingBottom: insets.bottom + (Platform.OS === "ios" ? 1 : 6) }, floating ? { borderTopColor: "rgba(186,230,253,0.28)" } : dark ? { borderTopColor: colors.line } : null]} accessibilityRole="tablist">
        {TABS.map((tab) => {
          const selected = activeTab === tab.id;
          return <PressableScale key={tab.id} accessibilityRole="tab" accessibilityState={{ selected }} pressedScale={0.9} onPress={() => navigate(tab.id)} style={styles.tab}>
            <View style={styles.tabIcon}>
              {selected ? <Animated.View entering={reduceMotion ? RFadeIn : ZoomIn.springify().damping(16)} style={[StyleSheet.absoluteFill, styles.tabIconActive, (floating || dark) && { backgroundColor: colors.lilac }]} /> : null}
              <Ionicons name={selected ? tab.selected : tab.icon} size={20} color={selected ? colors.purple : colors.muted} />
            </View>
            <Text style={[styles.tabText, selected && styles.tabTextActive, floating && { color: selected ? "#67E8F9" : colors.muted }, !floating && dark && { color: selected ? colors.purple : colors.muted }]}>{tab.title}</Text>
          </PressableScale>;
        })}
      </Animated.View>
      <QuestToast bottom={insets.bottom + (isSubpage ? 24 : 84)} />
    </Animated.View>
  </View>;

  return <MobileThemeProvider cookie={cookie}><CallProvider cookie={cookie} userId={profile.id}>
    <View style={[styles.fill, { backgroundColor: colors.bg }]}>
      <StatusBar barStyle={colors.statusBar} />
      <PageDeck
        side={deck}
        onSideChange={setDeck}
        canTurnFromApp={!isSubpage && !chatOpen}
        homeReservedBottom={insets.bottom + 180}
        homeBackground={colors.bg}
        appBackground={colors.bg}
        renderHome={home}
        app={shell}
        reduceMotion={reduceMotion}
      />
      {activeConversation ? <ChatDive
        key={activeConversation.id}
        open={chatOpen}
        origin={chatOrigin}
        background={colors.bg}
        dive={dive}
        reduceMotion={reduceMotion}
        onClosed={() => setActiveConversation(null)}
        header={<ChatHeader conversation={activeConversation} onBack={() => setChatOpen(false)} />}
      >
        <NativeChat conversation={activeConversation} cookie={cookie} />
      </ChatDive> : null}
      <SophiaBookmark visible={deck === "app"} top={insets.top + 150} onOpen={() => { setChatOpen(false); setDeck("home"); }} />
      <InterviewHost cookie={cookie} person={profile} />
      {lockGate}
    </View>
  </CallProvider></MobileThemeProvider>;
}

function ChatHeader({ conversation, onBack }: { conversation: Conversation; onBack: () => void }) {
  const colors = useColors();
  const calls = useCallControls();
  const { width } = useWindowDimensions();
  const [menu, setMenu] = useState(false);
  const name = conversationName(conversation);
  const group = conversation.type === "GROUP";
  const inline = headerActions(width);
  const openInfo = (tab: InfoTabRequest) => { requestChatInfo(conversation.id, tab); };
  const run = (item: MenuItem) => {
    setMenu(false);
    if (item === "video") void calls.startCall(conversation, "video");
    else if (item === "info") openInfo("board");
    else if (item === "media") openInfo("media");
    else if (item === "members") openInfo("members");
    else if (item === "delete") confirmDeleteChat(conversation, onBack);
  };
  return <View style={[styles.chatHeader, { borderBottomColor: colors.line }]}>
    <PressableScale accessibilityRole="button" accessibilityLabel="Go back" haptic pressedScale={0.88} hitSlop={4} onPress={onBack} style={styles.chatBack}>
      <Ionicons name="chevron-back" size={22} color={colors.ink} />
    </PressableScale>
    <Pressable accessibilityRole="button" accessibilityLabel={name + ", chat info"} onPress={() => openInfo("board")} style={styles.chatIdentity}>
      {group ? <Avatar title={name} group size={34} /> : <PersonBadge person={conversation.peer} title={name} size={34} />}
      <View style={styles.chatIdentityText}>
        <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.chatHeaderTitle, { color: colors.ink }]}>{name}</Text>
        <View style={styles.chatSubtitle}>
          <Ionicons name="shield-checkmark" size={11} color={C.green} />
          <Text numberOfLines={1} style={[styles.chatSubtitleText, { color: colors.muted }]}>{t("private")}</Text>
        </View>
      </View>
    </Pressable>
    <View style={styles.headerActions}>
      {inline.includes("info") && <Pressable accessibilityRole="button" accessibilityLabel="Chat info" onPress={() => openInfo("board")} style={styles.headerIcon}>
        <Ionicons name="information-circle-outline" size={21} color={colors.purple} />
      </Pressable>}
      {inline.includes("audio") && <Pressable accessibilityRole="button" accessibilityLabel={t("voiceCall")} onPress={() => void calls.startCall(conversation, "audio")} style={styles.headerIcon}>
        <Ionicons name="call-outline" size={20} color={colors.purple} />
      </Pressable>}
      {inline.includes("video") && <Pressable accessibilityRole="button" accessibilityLabel={t("videoCall")} onPress={() => void calls.startCall(conversation, "video")} style={styles.headerIcon}>
        <Ionicons name="videocam-outline" size={20} color={colors.purple} />
      </Pressable>}
      <Pressable accessibilityRole="button" accessibilityLabel="More chat options" onPress={() => setMenu(true)} style={styles.headerIcon}>
        <Ionicons name="ellipsis-horizontal" size={20} color={colors.purple} />
      </Pressable>
    </View>
    <ChatHeaderMenu visible={menu} items={menuItems(width, group)} group={group} onClose={() => setMenu(false)} onPick={run} />
  </View>;
}

const MENU_COPY: Record<MenuItem, { label: string; icon: keyof typeof Ionicons.glyphMap }> = {
  video: { label: "Video call", icon: "videocam-outline" },
  info: { label: "Chat info", icon: "information-circle-outline" },
  media: { label: "Shared media", icon: "images-outline" },
  members: { label: "Members", icon: "people-outline" },
  delete: { label: "Delete chat", icon: "trash-outline" },
};

/** The "⋯" menu: a small card under the header's right edge; tapping outside closes it. */
function ChatHeaderMenu({ visible, items, group, onClose, onPick }: { visible: boolean; items: MenuItem[]; group: boolean; onClose: () => void; onPick: (item: MenuItem) => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
    <Pressable accessibilityLabel="Close menu" style={StyleSheet.absoluteFill} onPress={onClose} />
    <View style={[styles.chatMenu, { top: insets.top + 54, backgroundColor: colors.paper, borderColor: colors.line }]}>
      {items.map((item) => {
        const copy = MENU_COPY[item];
        const danger = item === "delete";
        const label = danger && group ? "Delete or leave group" : copy.label;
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
      <Text style={[styles.loginTitle, { color: colors.ink }]}>Can’t reach Sophia right now</Text>
      <Text style={[styles.loginCopy, { color: colors.muted }]}>You’re still signed in. Check your connection and try again.</Text>
      <ActionButton title="Try again" icon="refresh" onPress={onRetry} />
    </View>
  </SafeAreaView>;
}

function Startup() {
  return <><StatusBar barStyle="light-content" /><LoadingExperience /></>;
}


function Brand({ large = false }: { large?: boolean }) {
  const colors = useColors();
  const lightInk = colors.bg === "#070914";
  return <View style={styles.brandRow}><View style={[styles.brandMark, large && { width: 58, height: 58, borderRadius: 20 }, lightInk && { backgroundColor: "#67E8F9" }]}><Text style={[styles.brandLetter, large && { fontSize: 37 }, lightInk && { color: "#071018" }]}>s</Text></View>{large && <Text style={[styles.brandLarge, lightInk && { color: colors.ink }]}>sophia</Text>}</View>;
}

function Login({ onSignedIn }: { onSignedIn: (cookie: string, password?: string) => Promise<void> }) {
  const colors = useColors();
  const calmMotion = useCalmMotion();
  const floating = colors.bg === "#070914";
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [code, setCode] = useState("");
  const [signup, setSignup] = useState(false);
  const [mfa, setMfa] = useState(false);
  const [step, setStep] = useState<"credentials" | "authenticator" | "recoveryCodes">("credentials");
  const [totpSetup, setTotpSetup] = useState<TotpSetup | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [codesSaved, setCodesSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [forgotOpen, setForgotOpen] = useState(false);

  async function submit() {
    setBusy(true); setError("");
    try {
      if (step === "recoveryCodes") {
        if (!codesSaved) return;
        const session = await restoreApiCookie();
        if (!session) throw new Error("Sophia created your account but did not return a session. Please sign in.");
        await onSignedIn(session, password);
        return;
      }

      if (step === "authenticator") {
        if (!totpSetup) throw new Error("Authenticator setup expired. Go back and sign in again.");
        const normalizedCode = code.replace(/\D/g, "").slice(0, 6);
        if (normalizedCode.length !== 6) throw new Error("Enter the 6-digit code from your authenticator app.");
        const result = await api.confirmTotp({ setupToken: totpSetup.setupToken, code: normalizedCode });
        setRecoveryCodes(result.recoveryCodes);
        setCodesSaved(false);
        setCode("");
        setStep("recoveryCodes");
        return;
      }

      if (signup) {
        if (password !== passwordConfirm) throw new Error("Your passwords do not match.");
        const result = await api.register({
          username: username.trim(),
          displayName: displayName.trim() || username.trim(),
          email: email.trim(),
          password,
          passwordConfirm,
        });
        setTotpSetup(result);
        setStep("authenticator");
        setCode("");
        return;
      }

      const result = await api.login({ email: email.trim(), password, ...(mfa ? { code: code.trim() } : {}) });
      if ("mfaRequired" in result && result.mfaRequired) {
        setMfa(true);
        setError("Enter your authenticator code or an unused account recovery code.");
        return;
      }
      if ("setupRequired" in result && result.setupRequired) {
        setTotpSetup(result);
        setStep("authenticator");
        setCode("");
        setError("Finish setting up your authenticator to protect this account.");
        return;
      }
      const session = await restoreApiCookie();
      if (!session) throw new Error("Sophia signed you in but did not return a session. Please try again.");
      await onSignedIn(session, password);
      setPassword(""); setCode("");
    } catch (caught) { setError(message(caught)); }
    finally { setBusy(false); }
  }

  function changeMode(nextSignup: boolean) {
    setSignup(nextSignup);
    setMfa(false);
    setStep("credentials");
    setTotpSetup(null);
    setRecoveryCodes([]);
    setCodesSaved(false);
    setCode("");
    setError("");
  }

  return <SafeAreaView style={[styles.safe, floating && { backgroundColor: colors.bg }]}>
    {floating ? <FloatingBackdrop calm={calmMotion} /> : null}
    <StatusBar barStyle={floating ? "light-content" : "dark-content"} />
    <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" bottomOffset={24} contentContainerStyle={styles.authScrollContent}>
      <View style={styles.loginScreen}>
      <Brand large />
      <View style={{ marginTop: 32 }}><Eyebrow color={floating ? "#C4B5FD" : C.purple}>{step === "authenticator" ? "SECURE YOUR ACCOUNT" : step === "recoveryCodes" ? "SAVE THESE ONCE" : "YOUR DAY, IN GOOD HANDS"}</Eyebrow><Text style={[styles.loginTitle, floating && { color: colors.ink }]}>{step === "authenticator" ? "Add your authenticator." : step === "recoveryCodes" ? "Keep a way back in." : signup ? "Make room for Sophia." : <>A little more{`\n`}room to think.</>}</Text><Text style={[styles.loginCopy, floating && { color: colors.muted }]}>{step === "authenticator" ? "Add Sophia to an authenticator app, then enter the 6-digit code it shows." : step === "recoveryCodes" ? "These one-time codes can recover your account if you lose your authenticator. Save them somewhere private." : signup ? "Create your Sophia account and secure it with two-step verification." : "Your conversations and chief of staff, together in one calm space."}</Text></View>
      <View style={styles.loginForm}>
        {step === "credentials" && signup && <Input label="YOUR NAME" value={displayName} onChangeText={setDisplayName} placeholder="How people know you" autoComplete="name" editable={!busy} returnKeyType="next" />}
        {step === "credentials" && signup && <Input label="USERNAME" value={username} onChangeText={(value) => setUsername(value.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 24))} placeholder="3–24 letters, numbers, or _" autoCapitalize="none" autoCorrect={false} editable={!busy} returnKeyType="next" />}
        {step === "credentials" && <Input label="EMAIL ADDRESS" value={email} onChangeText={setEmail} placeholder="you@example.com" autoCapitalize="none" autoComplete="email" keyboardType="email-address" editable={!busy} returnKeyType="next" />}
        {step === "credentials" && <Input label="PASSWORD" value={password} onChangeText={setPassword} placeholder="Use a strong, unique password" secureTextEntry autoComplete={signup ? "new-password" : "password"} editable={!busy} returnKeyType={signup ? "next" : "done"} onSubmitEditing={signup ? undefined : submit} />}
        {step === "credentials" && signup && <Input label="CONFIRM PASSWORD" value={passwordConfirm} onChangeText={setPasswordConfirm} placeholder="Enter your password again" secureTextEntry autoComplete="new-password" editable={!busy} onSubmitEditing={submit} />}
        {step === "credentials" && mfa && <Input label="AUTHENTICATOR OR RECOVERY CODE" value={code} onChangeText={setCode} placeholder="6-digit code or recovery code" autoCapitalize="characters" autoCorrect={false} maxLength={32} editable={!busy} onSubmitEditing={submit} />}
        {step === "authenticator" && totpSetup && <Card style={styles.authenticatorCard}><Text style={styles.authenticatorTitle}>Set up your authenticator app</Text><Text style={styles.authenticatorCopy}>In your authenticator, add an account with this setup key. Keep it private.</Text><Text selectable style={styles.authenticatorSecret}>{totpSetup.secret}</Text><Text style={styles.authenticatorCopy}>Then enter the current 6-digit code below.</Text><Input label="6-DIGIT CODE" value={code} onChangeText={(value) => setCode(value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" keyboardType="number-pad" maxLength={6} editable={!busy} onSubmitEditing={submit} /></Card>}
        {step === "recoveryCodes" && <Card style={styles.recoveryCodesCard}><Text selectable style={styles.recoveryCodes}>{recoveryCodes.join("\n")}</Text><Pressable accessibilityRole="checkbox" accessibilityState={{ checked: codesSaved }} onPress={() => setCodesSaved((saved) => !saved)} style={styles.recoverySavedRow}><View style={[styles.consentCheck, codesSaved && styles.consentCheckOn]}>{codesSaved && <Ionicons name="checkmark" size={15} color="white" />}</View><Text style={styles.recoverySavedText}>I saved these recovery codes somewhere private.</Text></Pressable></Card>}
        {!!error && <Notice text={error} />}
        <ActionButton title={step === "authenticator" ? "Verify authenticator" : step === "recoveryCodes" ? "Continue to Sophia" : mfa ? "Verify and sign in" : signup ? "Create account" : "Sign in"} icon="arrow-forward" onPress={submit} busy={busy} disabled={step === "recoveryCodes" && !codesSaved} />
        {step === "credentials" && mfa && <Pressable onPress={() => { setMfa(false); setCode(""); setError(""); }} style={styles.textAction}><Text style={[styles.textActionLabel, floating && { color: "#67E8F9" }]}>Use a different account</Text></Pressable>}
        {step === "credentials" && !signup && <Pressable disabled={busy} onPress={() => setForgotOpen(true)} style={styles.textAction}><Text style={[styles.textActionLabel, floating && { color: "#67E8F9" }]}>Forgot password?</Text></Pressable>}
        {step === "credentials" && !mfa && <Pressable disabled={busy} onPress={() => changeMode(!signup)} style={styles.textAction}><Text style={[styles.textActionLabel, floating && { color: "#67E8F9" }]}>{signup ? "Already have an account? Sign in" : "New to Sophia? Create an account"}</Text></Pressable>}
        {step === "authenticator" && <Pressable disabled={busy} onPress={() => { setStep("credentials"); setTotpSetup(null); setCode(""); setError(signup ? "Your account is not active yet. Sign up again when you’re ready to finish setup." : "Sign in again when you’re ready to finish authenticator setup."); }} style={styles.textAction}><Text style={styles.textActionLabel}>{signup ? "Cancel account setup" : "Back to sign in"}</Text></Pressable>}
      </View>
      {step === "credentials" && <View style={styles.loginFoot}><Ionicons name="lock-closed-outline" size={15} color={floating ? "#86EFAC" : C.green} /><Text style={[styles.loginFootText, floating && { color: colors.muted }]}>Your account is protected with two-step verification.</Text></View>}
      </View>
    </KeyboardAwareScrollView>
    <ForgotPasswordModal visible={forgotOpen} onClose={() => setForgotOpen(false)} />
  </SafeAreaView>;
}

function ScrollPage({ children, refreshing, onRefresh, contentStyle }: { children: React.ReactNode; refreshing?: boolean; onRefresh?: () => void; contentStyle?: object }) {
  return <KeyboardAwareScrollView bottomOffset={28} contentContainerStyle={[styles.pageContent, contentStyle]} keyboardShouldPersistTaps="handled" refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={C.purple} colors={[C.purple]} /> : undefined}>{children}</KeyboardAwareScrollView>;
}

function Inbox({ cookie, onOpen, onQuest, onQuests }: { cookie: string; onOpen: (conversation: Conversation, origin?: DiveOrigin) => void; onQuest: (id: QuestId) => void; onQuests: () => void }) {
  const colors = useColors();
  const [rows, setRows] = useState<Conversation[]>([]);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [showPeople, setShowPeople] = useState(false);
  // Bumped on pull-to-refresh so the Daily brief card reloads with the conversations.
  const [briefRefresh, setBriefRefresh] = useState(0);
  const load = useCallback(async () => {
    setError("");
    try { setRows((await api.conversations(cookie)).conversations); }
    catch (e) { setError(message(e)); }
    finally { setLoading(false); setRefreshing(false); }
  }, [cookie]);
  useEffect(() => { void load(); }, [load]);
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
  return <View style={[styles.fill, { backgroundColor: colors.bg }]}>
    <ScrollPage refreshing={refreshing} onRefresh={() => { setRefreshing(true); setBriefRefresh((value) => value + 1); void load(); }} contentStyle={styles.inboxPage}>
      <DailyBriefCard cookie={cookie} refreshKey={briefRefresh} />
      <QuestCard onGo={onQuest} onOpenAll={onQuests} />
      <FadeIn><Heading title="Your people." subtitle="A quieter place for the conversations that matter." right={<RoundAction icon="create-outline" accessibilityLabel="Start a conversation" active onPress={() => setShowPeople(true)} />} />
        <View style={styles.encryptionCallout}><Ionicons name="lock-closed" size={16} color={C.green} /><Text style={styles.encryptionCopy}>Private conversations are end-to-end encrypted. Only you and the people in them can read messages.</Text></View>
        {loading ? <InboxSkeleton /> : error ? <Notice text={error} /> : rows.length ? <View style={[styles.conversationList, { backgroundColor: colors.paper, borderColor: colors.line }]}>{rows.map((row) => <ConversationRow key={row.id} onDelete={() => confirmDeleteChat(row, () => { setRows((current) => current.filter((item) => item.id !== row.id)); })} conversation={row} preview={previews[row.id]} onPress={(origin) => onOpen(row, origin)} />)}</View> : <Card><EmptyState icon="chatbubbles-outline" title="Your inbox starts here" detail="Find someone you trust and start a private conversation." action={<Pressable accessibilityRole="button" style={styles.emptyAction} onPress={() => setShowPeople(true)}><Text style={styles.emptyActionText}>Find someone</Text></Pressable>} /></Card>}
        <Text style={styles.inboxFootnote}>Messages are encrypted on your device before they leave it.</Text>
      </FadeIn>
    </ScrollPage>
    <PeopleSheet visible={showPeople} cookie={cookie} onClose={() => setShowPeople(false)} onOpen={(row) => { setShowPeople(false); onOpen(row); void load(); }} />
  </View>;
}

function InboxSkeleton() {
  const colors = useColors();
  return <View style={[styles.conversationList, { backgroundColor: colors.paper, borderColor: colors.line }]}>
    {Array.from({ length: 6 }, (_, index) => <View key={index} style={styles.conversationRow}>
      <View style={[styles.skeletonAvatar, { backgroundColor: colors.lilac }]} />
      <View style={styles.conversationCopy}>
        <View style={[styles.skeletonLine, { width: "46%", backgroundColor: colors.lilac }]} />
        <View style={[styles.skeletonLine, { width: "78%", backgroundColor: colors.line }]} />
      </View>
    </View>)}
  </View>;
}

/** Asks first, then deletes (1:1: the chat for both people; group: admins delete it, members leave). */
function confirmDeleteChat(conversation: Conversation, done: () => void) {
  const group = conversation.type === "GROUP";
  Alert.alert(
    group ? "Delete or leave this group?" : "Delete this chat?",
    group
      ? `If you are the admin, “${conversationName(conversation)}” is deleted for everyone. Otherwise you leave the group. This can't be undone.`
      : `The conversation with ${conversationName(conversation)} and its encrypted messages are deleted for both of you. This can't be undone.`,
    [
      { text: "Cancel", style: "cancel" },
      { text: group ? "Delete / leave" : "Delete chat", style: "destructive", onPress: () => {
        api.deleteConversation(conversation.id).then(done, (error: unknown) => Alert.alert("Couldn't delete the chat", message(error)));
      } },
    ],
  );
}

function ConversationRow({ conversation, preview, onPress, onDelete }: { conversation: Conversation; preview?: string; onPress: (origin?: DiveOrigin) => void; onDelete?: () => void }) {
  const colors = useColors();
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
  return <View ref={rowRef} collapsable={false}><PressableScale accessibilityRole="button" accessibilityLabel={name} accessibilityHint="Long press to delete this chat" haptic sound="open" pressedScale={0.97} onPress={open} onLongPress={onDelete} style={({ pressed }) => [styles.conversationRow, pressed && styles.rowPressed]}>
    {group ? <Avatar title={name} group size={52} /> : <PersonBadge person={conversation.peer} title={name} size={52} />}
    <View style={styles.conversationCopy}><View style={styles.conversationTitleRow}><Text numberOfLines={1} style={[styles.conversationTitle, { color: colors.ink }]}>{name}</Text><Text style={[styles.conversationTime, { color: colors.faint }]}>{conversation.lastMessageAt ? prettyTime(conversation.lastMessageAt) : ""}</Text></View>
      <View style={styles.conversationSubRow}><Text style={[styles.conversationSubtitle, { color: colors.muted }]} numberOfLines={1}>{subtitle}</Text>{!!conversation.unreadCount && <View style={styles.unreadBadge}><Text style={styles.unreadText}>{conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}</Text></View>}</View>
    </View>
  </PressableScale></View>;
}

function PeopleSheet({ visible, cookie, onClose, onOpen }: { visible: boolean; cookie: string; onClose: () => void; onOpen: (conversation: Conversation) => void }) {
  const [mode, setMode] = useState<"direct" | "group">("direct");
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<User[]>([]);
  const [selectedPeople, setSelectedPeople] = useState<User[]>([]);
  const [groupTitle, setGroupTitle] = useState("");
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
  function toggleGroupMember(user: User) {
    setSelectedPeople((current) => current.some((item) => item.id === user.id)
      ? current.filter((item) => item.id !== user.id)
      : current.length < 7 ? [...current, user] : current);
  }
  async function createGroup() {
    if (selectedPeople.length < 2) return;
    setStarting("group"); setError("");
    try {
      const conversation = await api.createGroup(cookie, {
        memberUserIds: selectedPeople.map((person) => person.id),
        ...(groupTitle.trim() ? { title: groupTitle.trim() } : {}),
      });
      onOpen(conversation);
    } catch (e) { setError(message(e)); }
    finally { setStarting(""); }
  }
  return <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
    <KeyboardAvoidingView behavior="padding" style={styles.sheetScrim}><Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" /><View style={styles.sheet}>
      <View style={styles.sheetHandle} /><View style={styles.sheetHeader}><View><Eyebrow>MAKE A CONNECTION</Eyebrow><Text style={styles.sheetTitle}>Find your people</Text></View><RoundAction icon="close" accessibilityLabel="Close search" onPress={onClose} /></View>
      <View style={styles.groupModeRow}>{(["direct", "group"] as const).map((choice) => <Pressable key={choice} onPress={() => { setMode(choice); setError(""); }} style={[styles.groupModeButton, mode === choice && styles.groupModeButtonActive]}><Ionicons name={choice === "direct" ? "person-outline" : "people-outline"} size={15} color={mode === choice ? C.purple : C.muted} /><Text style={[styles.groupModeText, mode === choice && styles.groupModeTextActive]}>{choice === "direct" ? "One to one" : "Group chat"}</Text></Pressable>)}</View>
      {mode === "group" && <View style={{ flexDirection: "row", gap: 8, marginBottom: 10 }}>{[{ name: "Family 🏡", label: "Family", icon: "home-outline" }, { name: "Work 💼", label: "Work", icon: "briefcase-outline" }].map((idea) => <PressableScale key={idea.label} accessibilityRole="button" accessibilityLabel={`Create a ${idea.label} group`} pressedScale={0.94} onPress={() => setGroupTitle(idea.name)} style={[styles.groupModeButton, groupTitle === idea.name && styles.groupModeButtonActive, { flex: 1, flexDirection: "row", gap: 6, justifyContent: "center" }]}><Ionicons name={idea.icon as keyof typeof Ionicons.glyphMap} size={16} color={C.purple} /><Text style={{ color: C.purple, fontWeight: "700" }}>{idea.label}</Text></PressableScale>)}</View>}
      {mode === "group" && <Input value={groupTitle} onChangeText={setGroupTitle} placeholder="Group name (optional)" maxLength={80} />}
      <Input autoFocus value={query} onChangeText={setQuery} placeholder="Search by name or username" autoCapitalize="none" returnKeyType="search" />
      <View style={{ minHeight: 210, marginTop: 16 }}>
        {busy ? <LoadingLine label="Finding people" /> : error ? <Notice text={error} /> : query.trim().length < 2 ? <Text style={styles.searchHint}>{mode === "group" ? "Choose at least two people. Groups can have up to eight members including you." : "Enter at least two characters to search."}</Text> : people.length ? people.map((person) => {
          const selected = selectedPeople.some((item) => item.id === person.id);
          return <Pressable key={person.id} onPress={() => mode === "group" ? toggleGroupMember(person) : void start(person)} style={styles.personRow}>
          <PersonBadge person={person} size={45} /><View style={{ flex: 1 }}><Text style={styles.personName}>{person.displayName || person.username}</Text><Text style={styles.personUsername}>@{person.username}</Text></View>{mode === "group" ? <View style={[styles.memberCheck, selected && styles.memberCheckOn]}>{selected && <Ionicons name="checkmark" size={15} color="white" />}</View> : starting === person.id ? <ActivityIndicator color={C.purple} /> : <Ionicons name="arrow-forward-circle-outline" size={23} color={C.purple} />}
        </Pressable>;
        }) : <Text style={styles.searchHint}>No one found yet. Check the spelling and try again.</Text>}
      </View>
      {mode === "group" && <View style={styles.groupCreateFooter}><Text style={styles.selectedCount}>{selectedPeople.length}/7 people selected</Text><ActionButton title="Create encrypted group" icon="arrow-forward" onPress={() => void createGroup()} busy={starting === "group"} disabled={selectedPeople.length < 2} /></View>}
    </View></KeyboardAvoidingView>
  </Modal>;
}

function ChromeThemeRow({ cookie }: { cookie: string }) {
  const colors = useColors();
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
  return <Pressable accessibilityRole="button" accessibilityLabel="App theme" style={styles.settingRow} onPress={() => Alert.alert("App theme", "AI floating colours is Sophia’s default. You can switch away and come back in one tap.", [
    { text: "AI floating colours", onPress: () => choose("floating") },
    { text: "System", onPress: () => choose("system") },
    { text: "Light", onPress: () => choose("light") },
    { text: "Dark", onPress: () => choose("dark") },
    { text: "Restore Sophia default", onPress: restore },
    { text: "Cancel", style: "cancel" },
  ])}><View style={[styles.settingIcon, { backgroundColor: C.lilac }]}><Ionicons name="color-wand-outline" size={18} color={C.purple} /></View><View style={{ flex: 1 }}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>App theme</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>{label}</Text></View><Ionicons name="chevron-forward" size={17} color={C.faint} /></Pressable>;
}

function You({ profile, cookie, onSignOut, onThemes, onNotifications, onAvatar, onMemory, onConnectedApps, onLiving, onAgent, onQuests, onUsage }: { profile: SessionUser; cookie: string; onSignOut: () => void; onThemes: () => void; onNotifications: () => void; onAvatar: () => void; onMemory: () => void; onConnectedApps: () => void; onLiving: () => void; onAgent: () => void; onQuests: () => void; onUsage: () => void }) {
  const colors = useColors();
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    try { await onSignOut(); } finally { setBusy(false); }
  }
  return <ScrollPage>
    <FadeIn><Heading title="A space that’s yours." subtitle="Your account, privacy, and Sophia." />
      <Card style={styles.profileCard}><PersonBadge person={profile} size={62} />
        <View style={{ flex: 1 }}><Text style={styles.profileName}>{profile.displayName || profile.username}</Text><Text style={styles.profileHandle}>@{profile.username}</Text></View>
        <View style={styles.verifiedMark}><Ionicons name="shield-checkmark" size={17} color={C.green} /></View>
      </Card>
      <Eyebrow>YOUR SOPHIA</Eyebrow>
      <PressableScale accessibilityRole="button" style={styles.settingRow} onPress={() => requestOpenStudio(null)}><View style={[styles.settingIcon,{backgroundColor:C.lilac}]}><Ionicons name="construct" size={18} color={C.purple} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>Living Studio</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>Build real apps with Sophia: camera, mic, games and more</Text></View><Ionicons name="chevron-forward" size={17} color={C.faint} /></PressableScale>
      <PressableScale accessibilityRole="button" style={styles.settingRow} onPress={onLiving}><View style={[styles.settingIcon,{backgroundColor:C.lilac}]}><Ionicons name="sparkles" size={18} color={C.purple} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>Living canvas</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>Sophia builds screens, themes and mini-apps on the fly</Text></View><Ionicons name="chevron-forward" size={17} color={C.faint} /></PressableScale>
      <PressableScale accessibilityRole="button" style={styles.settingRow} onPress={onAgent}><View style={[styles.settingIcon,{backgroundColor:C.lilac}]}><Ionicons name="git-compare" size={18} color={C.purple} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>Negotiating agent</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>Rules for times and money; you approve anything binding</Text></View><Ionicons name="chevron-forward" size={17} color={C.faint} /></PressableScale>
      <Pressable accessibilityRole="button" style={styles.settingRow} onPress={onAvatar}><View style={[styles.settingIcon,{backgroundColor:C.lilac}]}><Ionicons name="body-outline" size={18} color={C.purple} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>Talk with Sophia</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>Full-length avatar, face to face</Text></View><Ionicons name="chevron-forward" size={17} color={C.faint} /></Pressable>
      <Pressable accessibilityRole="button" style={styles.settingRow} onPress={onMemory}><View style={[styles.settingIcon,{backgroundColor:C.lilac}]}><Ionicons name="book-outline" size={18} color={C.purple} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>What Sophia knows about me</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>View or delete notes from your talks with her</Text></View><Ionicons name="chevron-forward" size={17} color={C.faint} /></Pressable>
      <Pressable accessibilityRole="button" style={styles.settingRow} onPress={onConnectedApps}><View style={[styles.settingIcon,{backgroundColor:C.lilac}]}><Ionicons name="apps-outline" size={18} color={C.purple} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>Connected apps</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>Gmail, Outlook and calendars Sophia can use</Text></View><Ionicons name="chevron-forward" size={17} color={C.faint} /></Pressable>
      <Pressable style={styles.settingRow} onPress={() => Alert.alert("Your privacy", "Sophia stores encrypted message content. Your message text stays on your devices; the server routes encrypted envelopes.")}><View style={[styles.settingIcon,{backgroundColor:C.greenWash}]}><Ionicons name="lock-closed-outline" size={18} color={C.green} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>Privacy & security</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>End-to-end encrypted conversations</Text></View><Ionicons name="chevron-forward" size={17} color={C.faint} /></Pressable>
      <ChromeThemeRow cookie={cookie} />
      <Pressable style={styles.settingRow} onPress={onThemes}><View style={[styles.settingIcon,{backgroundColor:C.lilac}]}><Ionicons name="color-palette-outline" size={18} color={C.purple} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>Themes</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>Generate a palette and wallpaper</Text></View><Ionicons name="chevron-forward" size={17} color={C.faint} /></Pressable>
      <Pressable style={styles.settingRow} onPress={onNotifications}><View style={[styles.settingIcon,{backgroundColor:C.greenWash}]}><Ionicons name="notifications-outline" size={18} color={C.green} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>Notifications</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>Alerts without message text</Text></View><Ionicons name="chevron-forward" size={17} color={C.faint} /></Pressable>
      <Pressable style={styles.settingRow} onPress={onUsage}><View style={[styles.settingIcon,{backgroundColor:C.lilac}]}><Ionicons name="stats-chart-outline" size={18} color={C.purple} /></View><View style={{flex:1}}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>Usage</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>How much you use Sophia, AI and storage</Text></View><Ionicons name="chevron-forward" size={17} color={C.faint} /></Pressable>
      <EmailSecurityRow cookie={cookie} />
      <QuestsRow onPress={onQuests} />
      <AppLockRow />
      <SoundsRow />
      <CheckForUpdatesRow />
      <Card style={styles.deviceInfo}><Ionicons name="phone-portrait-outline" size={17} color={C.muted} /><Text style={styles.deviceInfoText}>This app is signed in with a protected session. Message keys are set up separately on this device when you open a conversation.</Text></Card>
      <ActionButton title="Sign out" icon="log-out-outline" onPress={() => void signOut()} busy={busy} secondary />
      <Text style={styles.versionText}>Sophia Mobile · {installedLabel(installedApp())} · Connected to Sophia securely</Text>
    </FadeIn>
  </ScrollPage>;
}

function QuestsRow({ onPress }: { onPress: () => void }) {
  const colors = useColors();
  const progress = questProgress(useQuests());
  return <Pressable accessibilityRole="button" accessibilityLabel={"Tutorial and quests, " + progress.done + " of " + progress.total + " done"} style={styles.settingRow} onPress={onPress}>
    <ProgressRing ratio={progress.ratio} size={36} stroke={4} />
    <View style={{flex:1}}><Text style={[styles.settingTitle, colors.bg === "#070914" && { color: colors.ink }]}>Tutorial & quests</Text><Text style={[styles.settingMeta, colors.bg === "#070914" && { color: colors.muted }]}>{progress.complete ? "All done. Replay any time" : progress.done + " of " + progress.total + " done. Skip or replay any time"}</Text></View>
    <Ionicons name="chevron-forward" size={17} color={C.faint} />
  </Pressable>;
}

function SoundsRow() {
  const colors = useColors();
  const dark = colors.bg === "#070914";
  const [on, setOn] = useState(soundsEnabled());
  useEffect(() => subscribeSounds(setOn), []);
  return <Pressable accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel="Sounds" style={styles.settingRow} onPress={() => setSoundsEnabled(!on)}>
    <View style={[styles.settingIcon, { backgroundColor: C.lilac }]}><Ionicons name={on ? "musical-notes-outline" : "volume-mute-outline"} size={18} color={C.purple} /></View>
    <View style={{ flex: 1 }}><Text style={[styles.settingTitle, dark && { color: colors.ink }]}>Sounds</Text><Text style={[styles.settingMeta, dark && { color: colors.muted }]}>{on ? "Playful taps, page turns and send sounds" : "Off"}</Text></View>
    <Switch accessibilityLabel="Sounds" value={on} onValueChange={(next) => { setSoundsEnabled(next); if (next) playUi("tap"); }} />
  </Pressable>;
}

function AppLockRow() {
  const colors = useColors();
  const dark = colors.bg === "#070914";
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
    style={styles.settingRow}
    onPress={() => enabled
      ? Alert.alert(t("appLockTitle"), t("lockHelp"), [
        { text: t("lockImmediate"), onPress: () => chooseDelay(0) },
        { text: t("lock30"), onPress: () => chooseDelay(30_000) },
        { text: t("lock60"), onPress: () => chooseDelay(60_000) },
        { text: t("cancel"), style: "cancel" },
      ])
      : Alert.alert(t("appLockTitle"), t("appLockHelp"))}
  ><View style={[styles.settingIcon, { backgroundColor: C.lilac }]}><Ionicons name="lock-closed-outline" size={18} color={C.purple} /></View><View style={{ flex: 1 }}><Text style={[styles.settingTitle, dark && { color: colors.ink }]}>{t("appLockTitle")}</Text><Text style={[styles.settingMeta, dark && { color: colors.muted }]}>{enabled ? `${t("appLockOnMeta")} · ${delayLabel}` : t("appLockOffMeta")}</Text></View><Switch accessibilityLabel={t("appLockTitle")} value={enabled} disabled={busy} onValueChange={(next) => void toggle(next)} /></Pressable>;
}

function NativeChat({ conversation, cookie }: { conversation: Conversation; cookie: string }) {
  return <NativeThread conversation={conversation} cookie={cookie} />;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg }, center: { alignItems: "center", justifyContent: "center" }, fill: { flex: 1 }, main: { flex: 1, overflow: "hidden" },
  authScrollContent: { flexGrow: 1 }, authenticatorCard: { gap: 12, padding: 14 }, authenticatorTitle: { color: C.ink, fontSize: 14, fontWeight: "700" }, authenticatorCopy: { color: C.muted, fontSize: 12, lineHeight: 18 }, authenticatorSecret: { color: C.purple, backgroundColor: C.lilac, borderRadius: 12, padding: 13, textAlign: "center", fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontWeight: "700", letterSpacing: 1 }, recoveryCodesCard: { gap: 14, padding: 15 }, recoveryCodes: { color: C.ink, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontSize: 13, lineHeight: 24, textAlign: "center" }, recoverySavedRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 }, recoverySavedText: { color: C.ink, fontSize: 12, lineHeight: 18, flex: 1 },
  appHeader: { minHeight: 59, paddingHorizontal: 20, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, position: "relative" },
  headerRow: { width: "100%", minHeight: 58, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  avatarHeaderSlot: { width: 44, height: 48 },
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
  emptyAction: { marginTop: 14, paddingVertical: 7 }, emptyActionText: { color: C.purple, fontSize: 13, fontWeight: "700" },
  inboxPage: { paddingTop: 26 }, encryptionCallout: { flexDirection: "row", gap: 9, padding: 13, borderRadius: 15, backgroundColor: C.greenWash, marginBottom: 17 }, encryptionCopy: { color: C.green, fontSize: 11, lineHeight: 16, flex: 1 }, conversationList: { backgroundColor: "white", borderWidth: 1, borderColor: C.line, borderRadius: 22, paddingHorizontal: 13 }, conversationRow: { flexDirection: "row", alignItems: "center", minHeight: 76, gap: 13, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, paddingVertical: 11 }, rowPressed: { opacity: 0.82 }, conversationCopy: { flex: 1, gap: 7 }, conversationTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 }, conversationTitle: { color: C.ink, fontSize: 14, fontWeight: "700", flex: 1 }, conversationTime: { color: C.faint, fontSize: 9 }, conversationSubRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, conversationSubtitle: { color: C.muted, fontSize: 11, flex: 1 }, unreadBadge: { minWidth: 21, height: 21, paddingHorizontal: 5, borderRadius: 11, backgroundColor: C.purple, alignItems: "center", justifyContent: "center" }, unreadText: { color: "white", fontSize: 10, fontWeight: "700" }, inboxFootnote: { color: C.faint, fontSize: 10, textAlign: "center", marginTop: 17 },
  sheetScrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(35,31,44,0.32)" }, sheet: { minHeight: "53%", maxHeight: "90%", paddingHorizontal: 23, paddingTop: 12, paddingBottom: Platform.OS === "ios" ? 30 : 22, backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28 }, sheetHandle: { width: 38, height: 4, borderRadius: 2, backgroundColor: C.lilac2, alignSelf: "center", marginBottom: 18 }, sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 18 }, sheetTitle: { color: C.ink, fontFamily: "Georgia", fontSize: 23, marginTop: 4 }, searchHint: { color: C.muted, fontSize: 12, lineHeight: 18, textAlign: "center", paddingTop: 30 }, personRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 62, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line }, personName: { color: C.ink, fontSize: 13, fontWeight: "700" }, personUsername: { color: C.muted, fontSize: 11, marginTop: 3 },
  groupModeRow: { flexDirection: "row", gap: 8, marginBottom: 13 }, groupModeButton: { minHeight: 37, paddingHorizontal: 12, borderRadius: 13, borderWidth: 1, borderColor: C.line, backgroundColor: C.paper, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, flex: 1 }, groupModeButtonActive: { backgroundColor: C.lilac, borderColor: C.lilac2 }, groupModeText: { color: C.muted, fontSize: 11, fontWeight: "600" }, groupModeTextActive: { color: C.purple }, memberCheck: { width: 22, height: 22, borderRadius: 8, borderWidth: 1.5, borderColor: C.lilac2, alignItems: "center", justifyContent: "center" }, memberCheckOn: { backgroundColor: C.purple, borderColor: C.purple }, groupCreateFooter: { paddingTop: 12, gap: 8 }, selectedCount: { color: C.muted, fontSize: 11, textAlign: "center" },
  createSpaceCard: { gap: 14 }, kindRow: { flexDirection: "row", gap: 9 }, kindOption: { flex: 1, minHeight: 43, borderRadius: 13, borderWidth: 1, borderColor: C.line, backgroundColor: "white", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }, kindOptionActive: { backgroundColor: C.lilac, borderColor: C.lilac2 }, kindLabel: { color: C.muted, fontSize: 12, fontWeight: "600" }, spaceCard: { marginBottom: 2, padding: 18, borderRadius: 22, borderWidth: 1, borderColor: C.line, backgroundColor: C.paper }, spaceCardSelected: { borderColor: C.lilac2, backgroundColor: "#FBF9FF" }, spaceTop: { flexDirection: "row", alignItems: "center", gap: 12 }, spaceIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: C.lilac, alignItems: "center", justifyContent: "center" }, spaceName: { color: C.ink, fontSize: 14, fontWeight: "700" }, spaceMeta: { color: C.muted, fontSize: 10, marginTop: 4 }, spaceDivider: { height: 1, backgroundColor: C.line, marginVertical: 13 }, spaceBottom: { flexDirection: "row", justifyContent: "space-between" },
  workspaceDetailCard: { marginTop: 12, gap: 14 }, workspaceDetailHeading: { flexDirection: "row", alignItems: "center", gap: 12 }, workspaceDetailName: { color: C.ink, fontFamily: "Georgia", fontSize: 23, marginTop: 5 }, workspaceSectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 4 }, workspaceSectionTitle: { color: C.ink, fontSize: 13, fontWeight: "700" }, workspaceHelp: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: -8 }, workspaceAddMembers: { gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 13 }, workspaceAddMemberRow: { minHeight: 50, flexDirection: "row", alignItems: "center", gap: 9 }, workspaceMemberNotice: { color: C.green, fontSize: 11, lineHeight: 16 }, workspaceMemberRow: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingVertical: 7 }, workspaceMemberSelect: { flex: 1, minHeight: 45, flexDirection: "row", alignItems: "center", gap: 9 }, workspaceMemberName: { color: C.ink, fontSize: 12, fontWeight: "600" }, workspaceMessageButton: { minHeight: 38, paddingHorizontal: 10, borderRadius: 12, backgroundColor: C.lilac, flexDirection: "row", alignItems: "center", gap: 5 }, workspaceMessageLabel: { color: C.purple, fontSize: 10, fontWeight: "700" }, workspaceGroupComposer: { gap: 11, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 13 }, workspaceInviteNotice: { backgroundColor: C.amberWash, borderRadius: 14, padding: 12, gap: 7 }, workspaceInviteTitle: { color: "#805820", fontSize: 12, fontWeight: "700" }, workspaceInviteLink: { color: C.ink, fontSize: 11, lineHeight: 17 }, workspaceInviteHint: { color: "#805820", fontSize: 10, lineHeight: 15 }, workspaceInvites: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 13, gap: 10 }, workspaceInviteRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }, revokeInviteLabel: { color: C.red, fontSize: 11, fontWeight: "700", padding: 6 },
  profileCard: { flexDirection: "row", alignItems: "center", gap: 14, marginBottom: 26 }, profileName: { color: C.ink, fontSize: 15, fontWeight: "700" }, profileHandle: { color: C.muted, fontSize: 11, marginTop: 4 }, verifiedMark: { width: 31, height: 31, borderRadius: 12, backgroundColor: C.greenWash, alignItems: "center", justifyContent: "center" }, settingRow: { minHeight: 72, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, flexDirection: "row", alignItems: "center", gap: 12 }, settingIcon: { width: 39, height: 39, borderRadius: 13, alignItems: "center", justifyContent: "center" }, settingTitle: { color: C.ink, fontSize: 13, fontWeight: "700" }, settingMeta: { color: C.muted, fontSize: 10, marginTop: 4 }, deviceInfo: { marginTop: 18, flexDirection: "row", alignItems: "flex-start", gap: 10, backgroundColor: "#F0EFF1" }, deviceInfoText: { color: C.muted, fontSize: 11, lineHeight: 16, flex: 1 }, versionText: { textAlign: "center", color: C.faint, fontSize: 10, paddingVertical: 15 }, consentCheck: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: C.lilac2, alignItems: "center", justifyContent: "center" }, consentCheckOn: { backgroundColor: C.purple, borderColor: C.purple },
  chatHeader: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth },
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
