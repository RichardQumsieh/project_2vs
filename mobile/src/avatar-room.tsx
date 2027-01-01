import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import { notePositiveMoment } from "./review-prompt";
import { playUi } from "./sounds";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  AppState,
  type LayoutChangeEvent,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  I18nManager,
} from "react-native";
import { bidiText, directionStyle } from "./bidi";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  Easing as MotionEasing,
  Keyframe,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { messagePreviewText } from "../../frontend/lib/chat-payload";
import { memberLabel } from "../../frontend/lib/group-presentation";
import { conversationPlaintext, isUnlocked } from "../../frontend/lib/session";
import { foldThread, isExtrasPlaintext } from "../../frontend/lib/chat-extras";
import { ChatSearchBar, HighlightedText } from "./chat-search-bar";
import { MessageHighlight } from "./message-highlight";
import { matchesSearchQuery } from "./search-text";
import { api, ApiError, type Conversation } from "./api";
import { connectivity } from "./connectivity";
import { makeClientMessageId, offlineOutbox, type QueuedSophiaMessage } from "./offline-outbox";
import { loadSophiaChatCache, loadSophiaConversationsCache, saveSophiaChatCache, saveSophiaConversationsCache } from "./offline-cache";
import { directiveFromSentiment, parseSophiaActions, type SophiaActionDirective } from "./avatar-motion";
import { avatarChromeFrame } from "./avatar-tools";
import { avatarRoomFrame, type AvatarFrame } from "./avatar-framing";
import { useCallControls } from "./call-session";
import type { CameraShot } from "./camera-director";
import { withAlpha } from "./color";
import { MiniChatWindow, type MiniWindowState } from "./mini-chat-window";
import { prepareNativeChatMediaPlaintext } from "./prepare-chat-media";
import { RevealText } from "./reveal-text";
import { CollapsibleText } from "./collapsible-text";
import { MathText } from "./math-text-view";
import { hasMath } from "./math-text";
import { FigureCards } from "./sophia-figure-cards";
import { CrisisSupportCard } from "./crisis-card";
import { tLegal } from "./i18n-legal";
import { ReportContentModal, type ReportTarget } from "./report-content-modal";
import { crisisOf, type CrisisCardData } from "./crisis-card-model";
import { historyToLines, MAX_LINES as HISTORY_MAX_LINES } from "./avatar-room-history";
import { ConnectionCard } from "./connection-card";
import { connectionOf, type ConnectionPromptData, type ConnectionProviderId } from "./connection-card-model";
import { figuresOf } from "./sophia-figures";
import { type SophiaFigure } from "./sophia-figures";
import {
  sophiaAgentApi,
  type AgentTurnResponse,
  type ClientEffect,
  type PendingClientCall,
  type SophiaAppState,
  type MediaCollage,
  type SophiaConversationSummary,
  type SophiaMedia,
  type ToolEvent,
} from "./sophia-agent-api";
import { MediaCollageCard } from "./sophia-collage-card";
import { saveRemoteMediaToGallery, shareRemoteMedia } from "./sophia-media-actions";
import { SendToChatModal } from "./send-to-chat-modal";
import { buildToolHandlers, driveTurn, runClientTools, type ToolDeps } from "./sophia-agent-tools";
import { DraftCard, MediaCard, SearchResultCards } from "./sophia-cards";
import { DocResultCard } from "./sophia-doc-card";
import { SophiaDocViewer } from "./sophia-doc-viewer";
import type { SophiaDocSummary } from "./sophia-docs-api";
import { createDeviceEvent, deviceCalendarEnabled, listDeviceEvents, updateDeviceEvent } from "./device-calendar";
import type { SearchResults } from "./sophia-agent-api";
import { chatLabel, ConfirmGate, type ConfirmRequest, type ReadableMessage } from "./sophia-client-tools";
import type { SophiaConductor } from "./sophia-conductor";
import { friendlyCodeMessage, friendlySophiaError, isRouteMissing, SERVER_OUT_OF_DATE } from "./sophia-errors";
import { SophiaHistoryDrawer } from "./sophia-history-drawer";
import { useDismissKeyboardOnChange } from "./keyboard-dismiss";
import { parsePerformance, type CameraCue, type GestureCue } from "./sophia-performance";
import { encodeGeneratedMedia } from "./sophia-send-media";
import { loadAutoSend, loadVoiceMuted, saveAutoSend, saveVoiceMuted, SOPHIA_RATE, speechEngine } from "./sophia-voice";
import { useColors, type Palette } from "./theme";
import { markQuest } from "./quest-store";
import { useMobileTheme } from "./theme-provider";
import { threadHandle, waitForThread } from "./thread-bridge";
import { appLocale, dirIcon, t, type CopyKey } from "./i18n";
import { showSavedFeedback } from "./saved-feedback";
import { CHARACTER_LIST, characterCopy, useAvatarCharacter, type CharacterId } from "./avatar-characters";
import { createGreetingDebouncer, pickGreeting } from "./character-greetings";
import { composePromptDraft, markCapabilityIntroSeen, shouldShowCapabilityIntro, type Capability } from "./character-capabilities";
import { CapabilityChips, CapabilityIntro, CapabilityPanel } from "./character-capabilities-ui";
import {
  approveConciergeBooking,
  cancelConciergePayment,
  confirmConciergePayment,
  type BookingOption,
  type ConciergeBookingView,
  type MoneySummaryEffect,
  type PaymentGuardrailView,
  type PaymentLedgerView,
} from "./concierge-api";
import { BookingOptionsCard, MoneySummaryCard, PaymentConfirmSheet, PaymentReceiptCard } from "./concierge-cards";
import { TravelResultsPanel } from "./travel-results-panel";
import { isTravelBooking, looksLikeTravelRequest, travelPanelMaxHeight } from "./travel-results-model";
import { MoneyOverviewPanel } from "./money-overview-screen";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import { Alert } from "react-native";
import { confirmAiUploadNotice } from "./ai-upload-notice";
import { SophiaDocumentCard } from "./sophia-document-card";
import { sophiaDocsApi, type SophiaDocumentItem } from "./sophia-docs-routines-api";
import { SophiaMemoryModal } from "./sophia-memory-screen";
import { SophiaRoutinesModal } from "./sophia-routines-screen";
import { finishRoutinePhoneSteps } from "./routine-phone-steps";
import { GlassOrbs } from "./chat-glass";
import { StudioMoreSheet, StudioStatusPill } from "./studio-more-sheet";
import { studioStatusKind } from "./studio-rail-model";
import * as Clipboard from "expo-clipboard";
import { AgentVoiceButton, AgentVoiceLiveBar, useAgentVoice } from "./agent-voice-bar";
import { shouldEndOnAppState } from "./hands-free-guard";
import { subscribeVoiceUnavailable } from "./cloud-voice-engine";
import type { SophiaViewMode } from "./chat-mode";
import { NativeThread } from "./native-thread";

type Line = { id: string; role: "user" | "sophia" | "event"; text: string; character?: CharacterId; performanceId?: number; ok?: boolean; figures?: SophiaFigure[]; collage?: MediaCollage; crisis?: CrisisCardData; connection?: ConnectionPromptData; pendingStatus?: "waiting"; clientMessageId?: string };
type MiniChat = { conversation: Conversation; state: MiniWindowState };
type ChatDraft = { conversation: Conversation; text: string };

const MAX_LINES = HISTORY_MAX_LINES;
/** Extra height under the studio top bar for the status pill line. */
const STUDIO_STATUS_ROW = 38;
const CHAT_CACHE_MS = 30_000;
const MEDIA_POLL_MS = 2500;
const MEDIA_WAIT_MS = 6 * 60_000;

/** Her replies zoom up into place; yours swipe in from the composer side. */
const SOPHIA_ENTER = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 10 }, { scale: 0.92 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }], easing: MotionEasing.out(MotionEasing.cubic) },
}).duration(360).reduceMotion(ReduceMotion.System);
const USER_ENTER = new Keyframe({
  0: { opacity: 0, transform: [{ translateX: 40 }] },
  100: { opacity: 1, transform: [{ translateX: 0 }], easing: MotionEasing.out(MotionEasing.exp) },
}).duration(300).reduceMotion(ReduceMotion.System);

const WORKING_KEYS = {
  list_chats: "character.work.list_chats",
  open_chat: "character.work.open_chat",
  close_chat: "character.work.close_chat",
  read_chat: "character.work.read_chat",
  draft_message: "character.work.draft_message",
  send_message: "character.work.send_message",
  send_media: "character.work.send_media",
  wait_for_media: "character.work.wait_for_media",
  change_setting: "character.work.change_setting",
  start_call: "character.work.start_call",
  open_link: "character.work.open_link",
  open_app: "character.work.open_app",
  send_email: "character.work.send_email",
  control_music: "character.work.control_music",
  list_events: "character.work.list_events",
  find_free_time: "character.work.find_free_time",
  create_event: "character.work.create_event",
  update_event: "character.work.update_event",
} as const satisfies Record<string, CopyKey>;

const tap = () => void Haptics.selectionAsync().catch(() => undefined);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));


export function AvatarRoom({
  onFrame,
  cookie,
  automatic,
  onAutomaticChange,
  onDirectives,
  onExit,
  conductor,
  onOpenConnectedApps,
  onOpenSaved,
  viewMode = "studio",
  onViewModeChange,
  onOpenMyFiles,
  onOpenDailyYou,
  initialTarget,
  onTargetHandled,
}: {
  /** Opens Settings > Connected apps (after a not-connected tool result). */
  onOpenConnectedApps?: () => void;
  /** Opens the Saved screen (saved creations and starred messages). */
  onOpenSaved?: () => void;
  /** Active surface: 3D Avatar Studio ("studio") or distraction-free full-screen Chat ("chat"). */
  viewMode?: SophiaViewMode;
  onViewModeChange?: (mode: SophiaViewMode) => void;
  /** Deep-link wake trigger (e.g. sophia://wake?character=oscar&listen=1). */
  /** Opens "My files" (every presentation, document, image, video and song Sophia made). */
  onOpenMyFiles?: () => void;
  onOpenDailyYou?: () => void;
  initialTarget?: { conversationId: string; seq?: number } | null;
  onTargetHandled?: () => void;
  /** Reports the band left for her face between the top bar and the panel. */
  onFrame?: (frame: AvatarFrame) => void;
  cookie: string;
  automatic: boolean;
  onAutomaticChange: (enabled: boolean) => void;
  onDirectives: (directives: SophiaActionDirective[]) => void;
  /** Shared with the 3D stage: voice, word timing, gesture track and camera cues. */
  conductor: SophiaConductor;
  /** Kept for callers; chats now open in the floating mini window instead. */
  onOpenChat?: (conversation: Conversation) => void;
  onExit: () => void;
  /** Live 3D scene around her; null is the bare studio. */
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const calls = useCallControls();
  const themes = useMobileTheme();
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const keyboardHeight = useKeyboardState((state) => state.height);
  const messagesRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [draft, setDraft] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState("");
  const [notice, setNotice] = useState("");
  const [offerCloud, setOfferCloud] = useState(false);
  const [voiceUnavailable, setVoiceUnavailable] = useState(false);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const [autoSend, setAutoSend] = useState(false);
  const autoSendRef = useRef(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [characterId, setCharacterId] = useAvatarCharacter();
  const copy = useMemo(() => characterCopy(characterId), [characterId]);
  const [characterPickerOpen, setCharacterPickerOpen] = useState(false);
  // "What I can do" showcase, first-run intro and empty-chat suggestions.
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  const [capabilityIntro, setCapabilityIntro] = useState(false);
  const [activeDoc, setActiveDoc] = useState<SophiaDocumentItem | null>(null);
  const [docUploading, setDocUploading] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [routinesOpen, setRoutinesOpen] = useState(false);
  const [copiedLineId, setCopiedLineId] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [aiSearchOpen, setAiSearchOpen] = useState(false);
  const [aiSearchQuery, setAiSearchQuery] = useState("");
  const [aiSearchIndex, setAiSearchIndex] = useState(0);
  const [aiHighlightId, setAiHighlightId] = useState<string | null>(null);
  const aiHighlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lineOffsetsRef = useRef<Record<string, number>>({});

  const aiSearchHits = useMemo(() => {
    const q = aiSearchQuery.trim();
    if (!aiSearchOpen || !q) return [] as Line[];
    return lines.filter((line) => line.role !== "event" && matchesSearchQuery(line.text, q)).reverse();
  }, [aiSearchOpen, aiSearchQuery, lines]);

  const scrollToAiLine = useCallback((lineId: string) => {
    const y = lineOffsetsRef.current[lineId];
    if (typeof y === "number") {
      messagesRef.current?.scrollTo({ y: Math.max(0, y - 60), animated: true });
    }
    setAiHighlightId(lineId);
    if (aiHighlightTimer.current) clearTimeout(aiHighlightTimer.current);
    aiHighlightTimer.current = setTimeout(() => setAiHighlightId(null), 1800);
  }, []);

  useEffect(() => () => { if (aiHighlightTimer.current) clearTimeout(aiHighlightTimer.current); }, []);

  useEffect(() => {
    setAiSearchIndex(0);
    if (aiSearchHits[0]) scrollToAiLine(aiSearchHits[0].id);
  }, [aiSearchHits, scrollToAiLine]);

  const stepAiSearch = useCallback((delta: number) => {
    if (aiSearchHits.length === 0) return;
    const next = (aiSearchIndex + delta + aiSearchHits.length) % aiSearchHits.length;
    setAiSearchIndex(next);
    const hit = aiSearchHits[next];
    if (hit) scrollToAiLine(hit.id);
  }, [aiSearchHits, aiSearchIndex, scrollToAiLine]);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const interruptRef = useRef<() => void>(() => undefined);
  const runTurnRef = useRef<(spokenText: string) => void>(() => undefined);
  const connectionStartToken = useRef(0);
  const resumeTurnRef = useRef<(card: ConnectionPromptData, provider: ConnectionProviderId, startedAt: { token: number }) => Promise<void>>(async () => undefined);
  const resumeRunRef = useRef<(text: string, opts: Parameters<typeof runTurn>[1]) => Promise<boolean>>(async () => false);
  const isChatOnly = viewMode === "chat";
  const characterRef = useRef<CharacterId>(characterId);
  characterRef.current = characterId;
  const composerRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [autoHint, setAutoHint] = useState("");
  const autoHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [sophiaFocused, setSophiaFocused] = useState(false);
  const [panelHeight, setPanelHeight] = useState(0);
  // Persistent conversation with Sophia (resumable from the drawer).
  const [conversationId, setConversationId] = useState<string | null>(null);
  const conversationRef = useRef<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [history, setHistory] = useState<SophiaConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  // Mini chat window, confirm gate, drafts and generated media.
  const [mini, setMini] = useState<MiniChat | null>(null);
  const miniRef = useRef<MiniChat | null>(null);
  const gate = useRef(new ConfirmGate()).current;
  const [results, setResults] = useState<SearchResults | null>(null);
  const [bookingCard, setBookingCard] = useState<ConciergeBookingView | null>(null);
  const [bookingBusyOptionId, setBookingBusyOptionId] = useState<string | null>(null);
  // True while a hotel / flight turn runs, so the unified travel panel can show skeletons.
  const [travelPending, setTravelPending] = useState(false);
  // Set when the user closes the travel panel; cleared by the next travel turn.
  const [travelDismissed, setTravelDismissed] = useState(false);
  // True from a hotel / flight request until the next non-travel request, so web-only travel results stay in the unified panel.
  const [travelTurnActive, setTravelTurnActive] = useState(false);
  const [paymentProposal, setPaymentProposal] = useState<{ proposal: PaymentLedgerView; guardrails: PaymentGuardrailView } | null>(null);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentReceipt, setPaymentReceipt] = useState<PaymentLedgerView | null>(null);
  const [moneySummary, setMoneySummary] = useState<MoneySummaryEffect | null>(null);
  const [moneyOpen, setMoneyOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [activeStudioDoc, setActiveStudioDoc] = useState<SophiaDocSummary | null>(null);
  const [viewerDoc, setViewerDoc] = useState<{ doc: SophiaDocSummary; present: boolean } | null>(null);
  const [suggestConnect, setSuggestConnect] = useState(false);
  const connectedRef = useRef<string[]>([]);
  const deviceCalendarRef = useRef(false);
  useEffect(() => {
    let live = true;
    void sophiaAgentApi.connections(cookie)
      .then((info) => { if (live) connectedRef.current = info.providers.filter((provider) => provider.connected && provider.status === "connected").map((provider) => provider.id); })
      .catch(() => undefined);
    void deviceCalendarEnabled().then((on) => { if (live) deviceCalendarRef.current = on; });
    // Routines parked for the phone calendar finish when the app opens or returns to the foreground.
    const finishSteps = () => { if (cookie) void finishRoutinePhoneSteps(cookie).catch(() => undefined); };
    finishSteps();
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") finishSteps(); });
    return () => { live = false; sub.remove(); };
  }, [cookie]);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [chatDraft, setChatDraft] = useState<ChatDraft | null>(null);
  const [draftBusy, setDraftBusy] = useState(false);
  const [media, setMedia] = useState<Record<string, SophiaMedia>>({});
  const mediaRef = useRef<Record<string, SophiaMedia>>({});
  const [activeMediaId, setActiveMediaId] = useState<string | null>(null);
  const activeMediaRef = useRef<string | null>(null);
  const [mediaSending, setMediaSending] = useState(false);
  const [mediaSavingGallery, setMediaSavingGallery] = useState(false);
  const [mediaSharing, setMediaSharing] = useState(false);
  const [chatPickerOpen, setChatPickerOpen] = useState(false);
  const [chatPickerLoading, setChatPickerLoading] = useState(false);
  const [chatPickerError, setChatPickerError] = useState<string | null>(null);
  const [pickerChats, setPickerChats] = useState<Conversation[]>([]);
  useDismissKeyboardOnChange([
    viewMode,
    drawerOpen,
    memoryOpen,
    routinesOpen,
    characterPickerOpen,
    capabilitiesOpen,
    moneyOpen,
    Boolean(viewerDoc),
    Boolean(paymentProposal),
    chatPickerOpen,
  ]);
  const polls = useRef(new Map<string, Promise<SophiaMedia>>());
  const seenEvents = useRef(new Set<string>());
  const chatCache = useRef<{ at: number; chats: Conversation[] } | null>(null);
  const turnToken = useRef(0);
  const alive = useRef(true);
  // Long turns outlive renders: read live values through refs.
  const automaticRef = useRef(automatic);
  automaticRef.current = automatic;
  const panelX = useSharedValue(0);
  const panelMotion = useAnimatedStyle(() => ({ transform: [{ translateX: panelX.value }] }));

  useEffect(() => {
    alive.current = true;
    let live = true;
    void loadVoiceMuted().then((value) => {
      if (!live) return;
      mutedRef.current = value;
      setMuted(value);
    });
    void loadAutoSend().then((value) => {
      if (!live) return;
      autoSendRef.current = value;
      setAutoSend(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (!live) return;
      setReduceMotion(value);
      conductor.reduceMotion = value;
    }).catch(() => undefined);
    const motion = AccessibilityInfo.addEventListener("reduceMotionChanged", (value) => {
      setReduceMotion(value);
      conductor.reduceMotion = value;
    });
    const app = AppState.addEventListener("change", (state) => {
      if (state !== "active") interrupt();
    });
    const unsubscribe = gate.subscribe(setConfirm);
    return () => {
      live = false;
      alive.current = false;
      turnToken.current += 1;
      motion.remove();
      app.remove();
      unsubscribe();
      // Leaving the room: nothing waits on a tap that can no longer happen.
      gate.answer(false);
      speechEngine().stop();
      conductor.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conductor]);

  // The send button turns into a stop button while she talks.
  useEffect(() => {
    if (!speaking) return;
    const timer = setInterval(() => {
      if (!conductor.isSpeaking(performance.now())) setSpeaking(false);
    }, 250);
    return () => clearInterval(timer);
  }, [conductor, speaking]);

  useEffect(() => {
    if (keyboardHeight > 0) messagesRef.current?.scrollToEnd({ animated: true });
  }, [keyboardHeight, lines.length]);

  useEffect(() => {
    let alive = true;
    void shouldShowCapabilityIntro().then((show) => { if (alive && show) setCapabilityIntro(true); });
    return () => { alive = false; };
  }, []);

  function dismissCapabilityIntro() {
    setCapabilityIntro(false);
    void markCapabilityIntroSeen();
  }

  function openCapabilities() {
    tap();
    setCharacterPickerOpen(false);
    setCapabilitiesOpen(true);
    if (capabilityIntro) dismissCapabilityIntro();
  }

  /** An example prompt lands in the composer, ready to edit or send. */
  async function uploadDocumentFromUri(uri: string, fileName: string, mime: string) {
    if (!(await confirmAiUploadNotice("files"))) return;
    setDocUploading(true);
    setNotice(t("docsRoutines.analyzing"));
    try {
      const dataBase64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
      const res = await sophiaDocsApi.upload(cookie, {
        fileName,
        mime,
        dataBase64,
        conversationId: conversationId ?? undefined,
        language: appLocale() === "ar" ? "ar" : "en",
      });
      setActiveDoc(res.document);
      setNotice("");
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : t("docsRoutines.uploadFailed"));
    } finally {
      setDocUploading(false);
    }
  }

  function pickDocumentOrPhoto() {
    Alert.alert(t("docsRoutines.attachDoc"), undefined, [
      {
        text: t("docsRoutines.pickPdf"),
        onPress: () => {
          void DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/*"], copyToCacheDirectory: true })
            .then((picked) => {
              if (picked.canceled || !picked.assets?.[0]) return;
              const asset = picked.assets[0];
              void uploadDocumentFromUri(asset.uri, asset.name || "document.pdf", asset.mimeType || "application/pdf");
            })
            .catch(() => undefined);
        },
      },
      {
        text: t("docsRoutines.pickPhoto"),
        onPress: () => {
          void ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85 })
            .then((picked) => {
              if (picked.canceled || !picked.assets?.[0]) return;
              const asset = picked.assets[0];
              void uploadDocumentFromUri(asset.uri, asset.fileName || "document.jpg", asset.mimeType || "image/jpeg");
            })
            .catch(() => undefined);
        },
      },
      { text: t("app.cancel"), style: "cancel" },
    ]);
  }

  function useCapabilityPrompt(capability: Capability) {
    tap();
    setDraft((current) => composePromptDraft(current, t(capability.prompt)));
    setCapabilitiesOpen(false);
    if (capabilityIntro) dismissCapabilityIntro();
    setTimeout(() => composerRef.current?.focus(), 80);
  }

  // ------------------------------------------------------------ performance --

  const voice = useAgentVoice({
    cookie,
    characterName: copy.name,
    busy,
    speaking,
    onInterrupt: useCallback(() => interruptRef.current(), []),
    onTranscript: useCallback((spokenText: string) => { runTurnRef.current(spokenText); }, []),
    onError: useCallback((errMsg: string) => setNotice(errMsg), []),
    onConsentRequired: useCallback(() => setOfferCloud(true), []),
  });
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  // Small note when Sophia's cloud voice couldn't speak and the reply is shown as text only.
  useEffect(() => subscribeVoiceUnavailable(() => setVoiceUnavailable(true)), []);
  useEffect(() => {
    if (!voiceUnavailable) return;
    const timer = setTimeout(() => setVoiceUnavailable(false), 4_000);
    return () => clearTimeout(timer);
  }, [voiceUnavailable]);

  useEffect(() => {
    // Only a real background ends hands-free. Android permission dialogs, alerts and the
    // notification shade report "inactive", and a transition right after starting is ignored.
    const sub = AppState.addEventListener("change", (state) => {
      const voice = voiceRef.current;
      if (!voice.handsFree) return;
      if (shouldEndOnAppState(state, voice.startedAt ?? null, Date.now())) {
        voice.cancelAndExit("background");
      }
    });
    return () => {
      sub.remove();
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, []);

  const copyMessage = useCallback((lineId: string, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    void Clipboard.setStringAsync(clean).then(() => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setCopiedLineId(lineId);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopiedLineId(null), 1500);
    }).catch(() => undefined);
  }, []);

  /** Starts the spoken performance for a reply and returns its id for the text reveal. */

  function perform(reply: string, emotion: string | undefined, cues: { gestures: GestureCue[]; camera: CameraCue[] }) {
    const engine = speechEngine();
    engine.stop();
    const plan = conductor.begin({ text: reply, emotion, gestures: cues.gestures, camera: cues.camera, rate: SOPHIA_RATE }, performance.now());
    kickPanel(plan.shots);
    setSpeaking(true);
    if (!mutedRef.current) {
      const id = plan.id;
      const mine = () => conductor.current?.id === id;
      engine.speak({
        text: reply,
        rate: SOPHIA_RATE,
        emotion,
        onStart: () => { if (mine()) conductor.audioStarted(performance.now()); },
        onLevel: (level) => { if (mine()) conductor.level(level, performance.now()); },
        onBoundary: (charIndex) => { if (mine()) conductor.boundary(charIndex, performance.now()); },
        onDone: () => { if (mine()) conductor.finish(performance.now()); voiceRef.current.notifyReplyFinished(); },
        // No voice on this phone: the silent performance carries on with the estimate.
        onError: () => undefined,
      });
    }
    return plan.id;
  }

  /** Stop talking now (typing, a new message, leaving); text completes, camera settles home. */
  function interrupt() {
    speechEngine().stop();
    conductor.finish(performance.now());
    setSpeaking(false);
  }

  /** The glass panel answers the camera: a small whip on whip pans and swipes. */
  function kickPanel(shots: readonly CameraShot[]) {
    if (reduceMotion) return;
    const kick = shots.find((shot) => shot.move === "whip-pan" || shot.move === "swipe");
    if (!kick) return;
    const distance = -kick.direction * (kick.move === "swipe" ? 16 : 10);
    panelX.value = withDelay(kick.atMs + kick.durationMs * 0.2, withSequence(
      withTiming(distance, { duration: 150, easing: MotionEasing.out(MotionEasing.quad), reduceMotion: ReduceMotion.System }),
      withTiming(0, { duration: 240, easing: MotionEasing.out(MotionEasing.cubic), reduceMotion: ReduceMotion.System }),
    ));
  }

  function setMutedValue(next: boolean) {
    mutedRef.current = next;
    setMuted(next);
    void saveVoiceMuted(next);
    // Muting mid-reply silences her; the words, gestures and camera keep going.
    if (next) speechEngine().stop();
  }

  function toggleMute() {
    tap();
    setMutedValue(!mutedRef.current);
  }

  function changeAutoSend(next: boolean) {
    autoSendRef.current = next;
    setAutoSend(next);
    void saveAutoSend(next);
  }

  function onDraftChange(value: string) {
    setDraft(value);
    if (value.length > 0 && conductor.isSpeaking(performance.now())) interrupt();
  }

  const travelBooking = bookingCard && isTravelBooking(bookingCard) ? bookingCard : null;
  // One panel for hotel / flight searches: offers, web insights, or a loading skeleton.
  const travelPanelVisible = !travelDismissed && (
    travelBooking !== null
    || travelPending
    || (travelTurnActive && results !== null && (bookingCard === null || isTravelBooking(bookingCard)))
  );
  function dismissTravelPanel() {
    setTravelDismissed(true);
    setTravelPending(false);
    setBookingCard((current) => (current && isTravelBooking(current) ? null : current));
    setResults(null);
    setTravelTurnActive(false);
  }

  // ----------------------------------------------------------------- layout --

  const chrome = useMemo(
    () => avatarChromeFrame({ screenHeight: height, keyboardHeight, insetTop: insets.top, insetBottom: insets.bottom }),
    [height, insets.bottom, insets.top, keyboardHeight],
  );
  const reportedFrame = useRef("");
  function onPanelLayout(event: LayoutChangeEvent) {
    const measured = event.nativeEvent.layout.height;
    setPanelHeight((current) => (Math.abs(current - measured) > 2 ? measured : current));
    const frame = avatarRoomFrame({
      screenHeight: height,
      topBarBottom: chrome.topBarBottom,
      panelHeight: measured + chrome.bottom,
    });
    const key = `${frame.top.toFixed(3)}:${frame.bottom.toFixed(3)}`;
    if (key === reportedFrame.current) return;
    reportedFrame.current = key;
    onFrame?.(frame);
  }
  const windowBounds = useMemo(
    () => ({ width, height, top: chrome.topBarBottom + 8, bottom: height - insets.bottom - 8 }),
    [chrome.topBarBottom, height, insets.bottom, width],
  );
  // Chat-only: cap the inline travel panel so part of the thread stays visible above it.
  const chatTravelMaxHeight = Math.max(260, Math.round(height * 0.56));
  // Room between the top bar and the chat composer (and keyboard), shared by the results stacks.
  const stackMaxHeight = travelPanelMaxHeight({
    screenHeight: height,
    top: chrome.topBarTop + 56 + (isChatOnly ? 0 : STUDIO_STATUS_ROW),
    composerHeight: panelHeight,
    bottomInset: chrome.bottom,
  });

  // -------------------------------------------------------------- mini chat --

  function openMini(conversation: Conversation, state: MiniWindowState = "open") {
    const next = { conversation, state };
    miniRef.current = next;
    setMini(next);
  }

  function closeMini() {
    miniRef.current = null;
    setMini(null);
    setChatDraft(null);
    // Closing the window cancels a send that was waiting on it.
    if (gate.current && gate.current.tool !== "start_call") gate.answer(false);
  }

  function setMiniState(state: MiniWindowState) {
    if (!miniRef.current) return;
    openMini(miniRef.current.conversation, state);
  }

  async function loadChats(force = false) {
    const cached = chatCache.current;
    if (!force && cached && Date.now() - cached.at < CHAT_CACHE_MS) return cached.chats;
    const result = await api.conversations(cookie);
    chatCache.current = { at: Date.now(), chats: result.conversations };
    return result.conversations;
  }

  async function readMessages(conversation: Conversation, limit: number): Promise<ReadableMessage[]> {
    const rows = await conversationPlaintext(conversation.id, Math.max(1, Math.min(150, limit)));
    const ordered = [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const folded = foldThread(ordered);
    return folded.visible
      .filter((row) => !isExtrasPlaintext(row.plaintext))
      .map((row) => ({
        fromMe: row.fromMe,
        sender: row.fromMe
          ? "me"
          : conversation.type === "GROUP"
            ? memberLabel(conversation.members?.find((member) => member.userId === row.senderUserId))
            : chatLabel(conversation),
        text: messagePreviewText(row.plaintext),
        at: row.createdAt,
      }))
      .filter((entry) => entry.text.trim().length > 0);
  }

  // ------------------------------------------------------------------ media --

  function upsertMedia(item: SophiaMedia) {
    mediaRef.current = { ...mediaRef.current, [item.id]: item };
    setMedia(mediaRef.current);
  }

  function showMedia(id: string | null) {
    activeMediaRef.current = id;
    setActiveMediaId(id);
  }

  /** Poll one generated item until it is ready or failed (shared by the card and wait_for_media). */
  function trackMedia(id: string): Promise<SophiaMedia> {
    const existing = polls.current.get(id);
    if (existing) return existing;
    const run = (async () => {
      const initial = mediaRef.current[id];
      const isLong = Boolean(initial?.longVideo);
      const deadline = isLong ? Date.now() + 90 * 60_000 : Date.now() + MEDIA_WAIT_MS;
      const fetchOne = async () =>
        isLong
          ? (await sophiaAgentApi.videoItem(cookie, id)).video
          : (await sophiaAgentApi.mediaItem(cookie, id)).media;
      const isActive = (s: SophiaMedia["status"]) =>
        s === "pending" || s === "queued" || s === "planning" || s === "rendering" || s === "stitching" || s === "uploading";
      let item = initial ?? (await fetchOne());
      upsertMedia(item);
      while (isActive(item.status) && Date.now() < deadline && alive.current) {
        await sleep(isLong ? 3500 : MEDIA_POLL_MS);
        try {
          item = await fetchOne();
          upsertMedia(item);
        } catch {
          // A dropped poll is not a failure; try again on the next tick.
        }
      }
      // A finished image or video is a positive moment; the review prompt decides if it may show.
      if (item.status === "ready") notePositiveMoment();
      return item;
    })().finally(() => { polls.current.delete(id); });
    polls.current.set(id, run);
    return run;
  }

  async function encodeFor(conversation: Conversation, item: SophiaMedia, caption: string) {
    return encodeGeneratedMedia(conversation.id, item, caption, {
      download: (id) => sophiaAgentApi.mediaBytes(cookie, id),
      prepare: prepareNativeChatMediaPlaintext,
    });
  }

  /** The person chose a chat in the "Send to a chat…" picker. */
  async function sendMediaTo(conversation: Conversation) {
    const item = activeMediaId ? media[activeMediaId] : null;
    if (!item) return;
    setChatPickerOpen(false);
    setMediaSending(true);
    const name = chatLabel(conversation);
    try {
      openMini(conversation);
      if (!isUnlocked()) {
        setNotice(t("avatarRoom.finishSettingUpSecure"));
        return;
      }
      const thread = await waitForThread(conversation.id, 10_000);
      if (!thread) throw new Error("The chat window didn't open in time.");
      if (thread.isLocked()) {
        setNotice(t("avatarRoom.finishSettingUpSecure"));
        return;
      }
      const status = await thread.send(await encodeFor(conversation, item, ""));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setNotice(status === "sent" ? `Sent the ${item.kind} to ${name}, end-to-end encrypted.` : `The ${item.kind} for ${name} is encrypted and queued; it sends when you're back online.`);
    } catch (error) {
      setNotice(`Couldn't send the ${item.kind}: ${friendlySophiaError(error)}`);
    } finally {
      setMediaSending(false);
    }
  }

  async function openSendToChatPicker() {
    tap();
    setChatPickerOpen(true);
    setChatPickerLoading(true);
    setChatPickerError(null);
    try {
      const list = await loadChats(true);
      setPickerChats(list);
    } catch (error) {
      setChatPickerError(friendlySophiaError(error));
    } finally {
      setChatPickerLoading(false);
    }
  }

  async function saveGeneratedToGallery() {
    const item = activeMediaId ? media[activeMediaId] : null;
    const mediaPath = item?.fileUrl ?? (item ? `/sophia/media/${item.id}/file` : null);
    if (!item || !mediaPath || mediaSavingGallery) return;
    tap();
    setMediaSavingGallery(true);
    try {
      const res = await saveRemoteMediaToGallery({
        urlOrPath: mediaPath,
        cookie,
        id: item.id,
        mime: item.mime,
        kind: item.kind,
      });
      if (res.ok) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        showSavedFeedback(t("mediaCard.savedToGallery"));
      } else if (res.reason === "permission") {
        setNotice(t("mediaCard.galleryPermission"));
      } else {
        setNotice(t("mediaCard.saveFailed"));
      }
    } finally {
      setMediaSavingGallery(false);
    }
  }

  async function shareGeneratedMedia() {
    const item = activeMediaId ? media[activeMediaId] : null;
    const mediaPath = item?.fileUrl ?? (item ? `/sophia/media/${item.id}/file` : null);
    if (!item || !mediaPath || mediaSharing) return;
    tap();
    setMediaSharing(true);
    try {
      const res = await shareRemoteMedia({
        urlOrPath: mediaPath,
        cookie,
        id: item.id,
        mime: item.mime,
        kind: item.kind,
        dialogTitle: item.prompt,
      });
      if (!res.ok) {
        setNotice(t("mediaCard.shareFailed"));
      }
    } finally {
      setMediaSharing(false);
    }
  }

  async function toggleSaveMedia() {
    const item = activeMediaId ? media[activeMediaId] : null;
    if (!item) return;
    tap();
    try {
      const next = (await sophiaAgentApi.saveMedia(cookie, item.id, !item.saved)).media;
      upsertMedia(next);
      showSavedFeedback(next.saved ? t("saved.mediaSaved") : t("saved.mediaUnsaved"));
    } catch (error) {
      setNotice(friendlySophiaError(error));
    }
  }

  function regenerateMedia() {
    const item = activeMediaId ? media[activeMediaId] : null;
    if (!item) return;
    tap();
    void runTurn(`Regenerate the ${item.kind} with a fresh take on the same idea: "${item.prompt}"`);
  }

  // ------------------------------------------------------------ chat drafts --

  async function sendChatDraft() {
    if (!chatDraft) return;
    const { conversation, text } = chatDraft;
    if (!text.trim()) return;
    setDraftBusy(true);
    try {
      openMini(conversation);
      const thread = await waitForThread(conversation.id, 10_000);
      if (!thread) throw new Error("The chat window didn't open in time.");
      if (thread.isLocked()) {
        setNotice(t("avatarRoom.finishSettingUpSecure2"));
        return;
      }
      const status = await thread.send(text.trim());
      setChatDraft(null);
      setNotice(status === "sent" ? `Sent to ${chatLabel(conversation)}.` : `Queued for ${chatLabel(conversation)}; it sends when you're back online.`);
    } catch (error) {
      setNotice(`Not sent: ${friendlySophiaError(error)}`);
    } finally {
      setDraftBusy(false);
    }
  }

  function moveDraftToComposer() {
    if (!chatDraft) return;
    threadHandle(chatDraft.conversation.id)?.setDraft(chatDraft.text);
    setChatDraft(null);
  }

  // -------------------------------------------------------------- the agent --

  function appState(): SophiaAppState {
    const open = miniRef.current;
    return {
      character: characterRef.current,
      chatOnly: isChatOnly,
      themeName: themes.theme?.name ?? null,
      scheme: themes.scheme,
      openChat: open ? { id: open.conversation.id, name: chatLabel(open.conversation) } : null,
      miniWindow: open?.state ?? "closed",
      autoSend: autoSendRef.current,
      voiceMuted: mutedRef.current,
      avatarAutomatic: automaticRef.current,
      locale: Intl.DateTimeFormat().resolvedOptions().locale,
      language: appLocale(),
      localTime: new Date().toString(),
      lastMediaId: activeMediaRef.current,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? null,
      connectedApps: connectedRef.current,
      deviceCalendar: deviceCalendarRef.current,
    };
  }

  const toolDeps: ToolDeps<Conversation> = {
    loadChats: () => loadChats(),
    openChatId: () => miniRef.current?.conversation.id ?? null,
    openMini: (conversation) => openMini(conversation),
    closeMini,
    isUnlocked,
    readMessages,
    showDraft: (conversation, text) => setChatDraft({ conversation, text }),
    confirm: async (request) => {
      let latest = request;
      const unsubscribe = gate.subscribe((current) => { if (current?.id === request.id) latest = current; });
      try {
        const approved = await gate.ask(request, autoSendRef.current);
        return { approved, text: latest.text };
      } finally {
        unsubscribe();
      }
    },
    waitForThread: (id) => waitForThread(id, 10_000),
    getMedia: async (id) => {
      const item = (await sophiaAgentApi.mediaItem(cookie, id)).media;
      upsertMedia(item);
      showMedia(item.id);
      return item;
    },
    waitForMedia: (id) => {
      showMedia(id);
      return trackMedia(id);
    },
    encodeMedia: encodeFor,
    setSetting: (key, value) => {
      if (key === "avatarAutomatic") onAutomaticChange(value);
      else setMutedValue(value);
    },
    startCall: (conversation, mode) => calls.startCall(conversation, mode),
    openLink: (url) => openInApp(url),
    linking: {
      canOpenURL: (url) => Linking.canOpenURL(url),
      openURL: (url) => Linking.openURL(url),
      sendIntent: Platform.OS === "android" ? (action) => Linking.sendIntent(action) : undefined,
    },
    timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC",
    connectedApps: () => connectedRef.current,
    accountEvents: (from, to) => sophiaAgentApi.events(cookie, from, to),
    deviceEvents: (from, to) => listDeviceEvents(from, to),
    createAccountEvent: async (event) => (await sophiaAgentApi.createEvent(cookie, event)).event,
    updateAccountEvent: async (id, event) => (await sophiaAgentApi.updateEvent(cookie, id, event)).event,
    createDeviceEvent,
    updateDeviceEvent,
    sendEmail: (email) => sophiaAgentApi.sendEmail(cookie, email),
    suggestConnect: () => setSuggestConnect(true),
    controlMusic: async (args) => {
      const { dispatchMusicAction } = await import("./music-controller");
      const action = typeof args.action === "string" ? args.action : "play";
      await dispatchMusicAction({
        action: action as never,
        prompt: typeof args.prompt === "string" ? args.prompt : undefined,
        ambience: args.ambience === "rain" || args.ambience === "cafe" || args.ambience === "fireplace" || args.ambience === "wind" || args.ambience === "off" ? args.ambience : undefined,
        twist: args.twist === "slower" || args.twist === "softer" || args.twist === "warmer" || args.twist === "add" || args.twist === "remove" || args.twist === "key" || args.twist === "mood" ? args.twist : undefined,
        preference: typeof args.preference === "string" ? args.preference : undefined,
      }, appLocale() === "ar" ? "ar" : "en");
      return { ok: true, summary: `Music action ${action} ran on the phone` };
    },
  };

  async function openInApp(url: string) {
    await WebBrowser.openBrowserAsync(url, {
      toolbarColor: colors.bg,
      controlsColor: colors.purple,
      enableBarCollapsing: true,
      showTitle: true,
      presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
    });
  }

  function applyEffects(effects: ClientEffect[]) {
    for (const effect of effects) {
      if (effect.type === "theme") {
        themes.setPreview(null);
        void themes.refresh();
        setNotice(`"${effect.name}" is now your theme across Sophia.`);
      } else if (effect.type === "scene") {
        // Studio uses a single calm theme-matched backdrop; ignore legacy scene presets.
      } else if (effect.type === "media") {
        upsertMedia(effect.media);
        showMedia(effect.media.id);
        if (effect.media.status === "pending") void trackMedia(effect.media.id).catch(() => undefined);
      } else if (effect.type === "document") {
        setActiveDoc(effect.document as unknown as SophiaDocumentItem);
      } else if (effect.type === "memory") {
        setNotice(`${copy.name} will remember: ${effect.text}`);
      } else if (effect.type === "results") {
        setResults(effect.results.items.length ? effect.results : null);
      } else if (effect.type === "booking_options") {
        setBookingCard(effect.booking);
      } else if (effect.type === "payment_proposal") {
        setPaymentError(null);
        setPaymentProposal({ proposal: effect.proposal, guardrails: effect.guardrails });
      } else if (effect.type === "money_summary") {
        setMoneySummary(effect.summary);
      } else if (effect.type === "doc") {
        setActiveStudioDoc(effect.doc);
      }
    }
  }

  function addEvents(events: ToolEvent[]) {
    const fresh = events.filter((event) => !seenEvents.current.has(event.id));
    if (fresh.length === 0) return;
    fresh.forEach((event) => seenEvents.current.add(event.id));
    setLines((current) => [...current, ...fresh.map((event) => ({ id: `e-${event.id}`, role: "event" as const, text: event.summary, ok: event.ok }))].slice(-MAX_LINES));
  }

  function rememberConversation(id: string) {
    if (conversationRef.current === id) return;
    conversationRef.current = id;
    setConversationId(id);
  }

  function describeCalls(pending: PendingClientCall[]) {
    const key = (WORKING_KEYS as Record<string, CopyKey>)[pending[0]?.name ?? ""];
    return key ? t(key) : t("character.statusWorking");
  }

  const flushingOutboxRef = useRef(false);

  const cancelQueuedMessage = useCallback((lineId: string) => {
    tap();
    setLines((current) => current.filter((item) => item.id !== lineId));
    void offlineOutbox.cancel(lineId);
  }, []);

  async function flushOfflineOutbox() {
    if (flushingOutboxRef.current || !connectivity.isOnline() || !alive.current) return;
    flushingOutboxRef.current = true;
    try {
      await offlineOutbox.hydrate();
      while (alive.current && connectivity.isOnline()) {
        const next = offlineOutbox.peek();
        if (!next) break;
        // Only send messages belonging to the active conversation (or a new conversation).
        if (next.conversationId && conversationRef.current && next.conversationId !== conversationRef.current) {
          break;
        }
        const sent = await runTurn(next.text, {
          existingLineId: next.id,
          clientMessageId: next.clientMessageId,
          retriesRemaining: next.retriesRemaining,
          fromOutbox: true,
        });
        if (!sent) break;
      }
    } finally {
      flushingOutboxRef.current = false;
    }
  }

  // Hydrate persisted waiting messages on mount so queued sends survive app restarts,
  // and flush them strictly in order on reconnect.
  useEffect(() => {
    let active = true;
    void offlineOutbox.hydrate().then((queued) => {
      if (!active || queued.length === 0) return;
      const matching = queued.filter((q) => q.conversationId === conversationRef.current);
      if (matching.length > 0) {
        setLines((current) => {
          const existingIds = new Set(current.map((l) => l.id));
          const additions: Line[] = matching
            .filter((q) => !existingIds.has(q.id))
            .map((q) => ({ id: q.id, role: "user", text: q.text, pendingStatus: "waiting", clientMessageId: q.clientMessageId }));
          return additions.length ? [...current, ...additions].slice(-MAX_LINES) : current;
        });
      }
      if (connectivity.isOnline()) {
        void flushOfflineOutbox();
      }
    });
    const unsub = connectivity.onReconnect(() => {
      void flushOfflineOutbox();
      if (historyLastAt.current > 0) void refreshHistory(true);
    });
    return () => {
      active = false;
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cookie]);

  function renderConnection(line: Line) {
    const card = line.connection;
    if (!card) return null;
    const index = lines.findIndex((entry) => entry.id === line.id);
    const superseded = index >= 0 && lines.slice(index + 1).some((entry) => entry.role === "user");
    return (
      <ConnectionCard
        key={card.id}
        card={card}
        cookie={cookie}
        disabled={busy}
        superseded={superseded}
        onConnectStart={() => { connectionStartToken.current = turnToken.current; interrupt(); }}
        onResume={(provider) => resumeTurnRef.current(card, provider, { token: connectionStartToken.current })}
      />
    );
  }

  async function runTurn(
    text: string,
    opts?: {
      existingLineId?: string; clientMessageId?: string; retriesRemaining?: number; fromOutbox?: boolean;
      connectionResume?: {
        conversationId: string; promptId: string; provider: ConnectionProviderId;
        onAccepted: () => void; onError: (error: unknown) => void;
      };
    },
  ): Promise<boolean> {
    const resume = opts?.connectionResume;
    let resumeAccepted = false;
    const clientMessageId = opts?.clientMessageId ?? makeClientMessageId();
    const id = opts?.existingLineId ?? `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const retriesRemaining = opts?.retriesRemaining ?? 1;

    // Offline at send time: persist in FIFO outbox and display quietly as "waiting".
    if (resume && !connectivity.isOnline()) {
      resume.onError(Object.assign(new Error("offline"), { code: "offline" }));
      return false;
    }
    if (!connectivity.isOnline()) {
      setNotice("");
      setLines((current) => {
        if (current.some((l) => l.id === id)) {
          return current.map((l) => (l.id === id ? { ...l, pendingStatus: "waiting", clientMessageId } : l));
        }
        return [...current, { id, role: "user", text, pendingStatus: "waiting", clientMessageId } satisfies Line].slice(-MAX_LINES);
      });
      const queued: QueuedSophiaMessage = {
        id,
        clientMessageId,
        conversationId: conversationRef.current,
        text,
        character: characterRef.current,
        createdAt: Date.now(),
        retriesRemaining: 1,
      };
      await offlineOutbox.enqueue(queued);
      return false;
    }

    // A new message supersedes a turn still waiting on tools or a tap.
    const token = ++turnToken.current;
    if (gate.current) gate.answer(false);
    setNotice("");
    setChatPickerOpen(false);
    interrupt();
    if (!resume) setLines((current) => {
      if (current.some((l) => l.id === id)) {
        return current.map((l) => (l.id === id ? { ...l, pendingStatus: undefined, clientMessageId } : l));
      }
      return [...current, { id, role: "user", text, clientMessageId } satisfies Line].slice(-MAX_LINES);
    });
    onDirectives([directiveFromSentiment(text)]);
    void import("./music-intent").then(({ parseMusicAction }) => {
      const music = parseMusicAction(text);
      if (!music) return;
      void import("./music-controller").then(({ dispatchMusicAction }) => dispatchMusicAction(music, appLocale() === "ar" ? "ar" : "en"));
      onDirectives([{ emotion: "curious", gesture: "none", clip: "talk", lookAt: "user", moveTo: null, intensity: 0.55, procedural: [] }]);
    }).catch(() => undefined);
    setBusy(true);
    setWorking("");
    const travelTurn = looksLikeTravelRequest(text);
    setTravelTurnActive(travelTurn);
    if (travelTurn) {
      setTravelPending(true);
      setTravelDismissed(false);
      // Start the travel panel fresh instead of mixing in an earlier search.
      setResults(null);
      setBookingCard((current) => (current && !isTravelBooking(current) ? current : null));
    }
    try {
      const first = resume
        ? await sophiaAgentApi.resumeConnection(cookie, { conversationId: resume.conversationId, promptId: resume.promptId, provider: resume.provider, appState: appState() })
        : await sophiaAgentApi.turn(cookie, { conversationId: conversationRef.current ?? undefined, text, appState: appState(), clientMessageId });
      if (resume) {
        resumeAccepted = true;
        resume.onAccepted();
        if (token === turnToken.current && alive.current) {
          setLines((current) => current.map((l) => l.connection?.id === resume.promptId ? { ...l, connection: { ...l.connection, state: "continued" } } : l));
        }
      }
      let turnCollage: MediaCollage | null = null;
      const final: AgentTurnResponse = await driveTurn(first, {
        runTools: async (pending) => {
          setWorking(describeCalls(pending));
          return runClientTools(pending, buildToolHandlers(toolDeps));
        },
        submit: (conversation, results) => {
          setWorking(t("character.statusThinking"));
          return sophiaAgentApi.toolResults(cookie, { conversationId: conversation, appState: appState(), results });
        },
        onStep: (response) => {
          if (token !== turnToken.current) return;
          rememberConversation(response.conversationId);
          for (const effect of response.effects) {
            if (effect.type === "media_collage") turnCollage = effect.collage;
          }
          applyEffects(response.effects);
          addEvents(response.events);
        },
        cancelled: () => token !== turnToken.current || !alive.current,
      });
      if (token !== turnToken.current || !alive.current) return false;
      const reply = final.reply?.trim()
        || (final.status === "awaiting_client" ? "I stopped there because it was taking too many steps. Tell me what to do next." : "Done.");
      const actions = parseSophiaActions(final.actions);
      onDirectives(actions.length > 0 ? actions : [directiveFromSentiment(text)]);
      const performanceId = perform(reply, actions[0]?.emotion, parsePerformance(final));
      const speakerChar: CharacterId = final.character === "oscar" ? "oscar" : characterRef.current;
      const figures = figuresOf(final);
      const crisis = crisisOf(final.crisis);
      const connection = connectionOf(final.connection, final.conversationId);
      if (connection) setSuggestConnect(false);
      await offlineOutbox.remove(clientMessageId);
      if (final.conversationId) {
        await offlineOutbox.updateConversationId(final.conversationId);
      }
      setLines((current) => {
        const nextLines = [...current, { id: `${id}-sophia`, role: "sophia", text: reply, character: speakerChar, performanceId, ...(figures.length > 0 ? { figures } : {}), ...(turnCollage ? { collage: turnCollage } : {}), ...(crisis ? { crisis } : {}), ...(connection ? { connection } : {}) } satisfies Line].slice(-MAX_LINES);
        if (final.conversationId) {
          const cachedMsgs = nextLines
            .filter((l) => l.role === "user" || l.role === "sophia")
            .map((l, idx) => ({
              seq: idx + 1,
              role: l.role as "user" | "sophia",
              text: l.text,
              character: l.character,
              figures: l.figures,
              ...(l.crisis ? { crisis: l.crisis } : {}),
              ...(l.connection ? { connection: l.connection } : {}),
            }));
          const nowIso = new Date().toISOString();
          void saveSophiaChatCache(
            { id: final.conversationId, title: final.title || text.slice(0, 40), createdAt: nowIso, updatedAt: nowIso, messageCount: cachedMsgs.length },
            cachedMsgs,
          );
        }
        return nextLines;
      });
      setOfferCloud(final.reason === "consent");
      if (final.mode === "rules") {
        setNotice(final.reason === "consent"
          ? t("avatarRoom.cloudSophiaIsOff")
          : `${friendlyCodeMessage(final.failure?.code, "Sophia is reacting on this phone because the model is unavailable.")} Sophia is reacting on this phone for now.`);
      } else if (final.memoryAvailable === false) {
        setNotice(t("avatarRoom.sophiaAnsweredButHer"));
      }
      return true;
    } catch (error) {
      if (resume && !resumeAccepted) {
        if (token === turnToken.current) connectionStartToken.current = token;
        resume.onError(error);
        return false;
      }
      if (resume) {
        if (token === turnToken.current && alive.current) {
          setNotice(friendlySophiaError(error));
        }
        return false;
      }
      if (token !== turnToken.current || !alive.current) return false;
      const isNetworkDrop = !connectivity.isOnline() || (error instanceof ApiError && error.status === 0);
      if (isNetworkDrop && retriesRemaining > 0) {
        // Cut-off reply: mark waiting and auto-retry once on reconnect with the same clientMessageId
        // (server refunds 0 credits for aborted turns and dedupes the user message).
        setLines((current) => current.map((l) => (l.id === id ? { ...l, pendingStatus: "waiting", clientMessageId } : l)));
        await offlineOutbox.remove(clientMessageId);
        await offlineOutbox.enqueue({
          id,
          clientMessageId,
          conversationId: conversationRef.current,
          text,
          character: characterRef.current,
          createdAt: Date.now(),
          retriesRemaining: retriesRemaining - 1,
        }, { front: true });
        return false;
      }
      if (opts?.fromOutbox) {
        await offlineOutbox.remove(clientMessageId);
      }
      if (isRouteMissing(error)) {
        // The phone is newer than the API: the agent routes are not there yet. Answer
        // through the older avatar route so she still talks, and say what to update.
        try {
          const legacy = await api.avatarTurn(cookie, text, appLocale());
          if (token !== turnToken.current || !alive.current) return false;
          const reply = legacy.reply?.trim() || "I'm here.";
          const actions = parseSophiaActions(legacy.actions);
          onDirectives(actions.length > 0 ? actions : [directiveFromSentiment(text)]);
          const performanceId = perform(reply, actions[0]?.emotion, parsePerformance(legacy));
          const legacyCrisis = crisisOf((legacy as { crisis?: unknown }).crisis);
          setLines((current) => [...current, { id: `${id}-sophia`, role: "sophia", text: reply, performanceId, ...(legacyCrisis ? { crisis: legacyCrisis } : {}) } satisfies Line].slice(-MAX_LINES));
          setNotice(SERVER_OUT_OF_DATE);
          return true;
        } catch {
          // Fall through to the friendly failure below, still naming the out-of-date server.
        }
      }
      const reply = "I couldn't reach my brain just now. I'm still here.";
      const fallback = directiveFromSentiment(text);
      onDirectives([fallback]);
      const performanceId = perform(reply, fallback.emotion, { gestures: [], camera: [] });
      setLines((current) => [...current, { id: `${id}-sophia`, role: "sophia", text: reply, performanceId } satisfies Line].slice(-MAX_LINES));
      setNotice(friendlySophiaError(error));
      return false;
    } finally {
      if (token === turnToken.current) {
        setBusy(false);
        setWorking("");
        if (travelTurn) setTravelPending(false);
      }
    }
  }

  interruptRef.current = interrupt;
  runTurnRef.current = (spokenText: string) => { void runTurn(spokenText); };
  resumeRunRef.current = runTurn;
  resumeTurnRef.current = (card, provider, startedAt) => new Promise<void>((resolve, reject) => {
    const conversation = card.conversationId ?? conversationRef.current;
    if (!conversation || conversation !== conversationRef.current || startedAt.token !== turnToken.current) {
      reject(Object.assign(new Error("changed chat"), { code: "changed_chat" }));
      return;
    }
    void (async () => {
      try {
        const info = await sophiaAgentApi.connections(cookie);
        connectedRef.current = info.providers.filter((entry) => entry.connected && entry.status === "connected").map((entry) => entry.id);
      } catch {
        connectedRef.current = [...new Set([...connectedRef.current, provider])];
      }
      if (!alive.current || conversation !== conversationRef.current || startedAt.token !== turnToken.current) {
        reject(Object.assign(new Error("changed chat"), { code: "changed_chat" }));
        return;
      }
      await resumeRunRef.current("", {
        connectionResume: { conversationId: conversation, promptId: card.id, provider, onAccepted: resolve, onError: reject },
      });
      reject(Object.assign(new Error("changed chat"), { code: "changed_chat" }));
    })().catch(reject);
  });

  function send() {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    markQuest("avatar");
    void runTurn(text);
  }

  /** The person taps this themselves. It records the same opt-in as the web setting. */
  async function enableCloud() {
    try {
      const status = await api.cloudConsent(cookie);
      await api.grantCloudConsent(cookie, status.purposeText, status.versionId);
      setOfferCloud(false);
      setNotice(t("avatarRoom.cloudSophiaIsOn"));
    } catch (error) {
      setNotice(friendlySophiaError(error));
    }
  }

  // ----------------------------------------------------------------- drawer --

  const historyInFlight = useRef<Promise<void> | null>(null);
  const historyLastAt = useRef(0);
  async function refreshHistory(force = false) {
    if (historyInFlight.current) return historyInFlight.current;
    if (!force && Date.now() - historyLastAt.current < 2_000) return;
    const run = (async () => {
      setHistoryLoading(true);
      setHistoryError("");
      try {
        const list = (await sophiaAgentApi.conversations(cookie)).conversations;
        setHistory(list);
        historyLastAt.current = Date.now();
        void saveSophiaConversationsCache(list);
      } catch (error) {
        const isNet = !connectivity.isOnline() || (error instanceof ApiError && error.status === 0);
        if (isNet) {
          const cached = await loadSophiaConversationsCache();
          if (cached) {
            setHistory(cached);
            setHistoryError("");
            return;
          }
        }
        setHistoryError(friendlySophiaError(error));
      } finally {
        setHistoryLoading(false);
      }
    })().finally(() => { historyInFlight.current = null; });
    historyInFlight.current = run;
    return run;
  }

  function openDrawer() {
    tap();
    setDrawerOpen(true);
    void refreshHistory();
  }

  function resetConversation() {
    turnToken.current += 1;
    if (gate.current) gate.answer(false);
    interrupt();
    conversationRef.current = null;
    setConversationId(null);
    seenEvents.current.clear();
    setLines([]);
    setBusy(false);
    setWorking("");
    setNotice("");
  }

  function newConversation() {
    resetConversation();
    setDrawerOpen(false);
  }

  async function resumeConversation(id: string) {
    setDrawerOpen(false);
    if (id === conversationRef.current) return;
    resetConversation();
    try {
      const result = await sophiaAgentApi.history(cookie, id);
      rememberConversation(id);
      setLines(historyToLines(result.messages, id));
      setNotice(`Back in "${result.conversation.title}". This conversation is remembered.`);
      void saveSophiaChatCache(result.conversation, result.messages);
    } catch (error) {
      const isNet = !connectivity.isOnline() || (error instanceof ApiError && error.status === 0);
      if (isNet) {
        const cached = await loadSophiaChatCache(id);
        if (cached) {
          rememberConversation(id);
          setLines(historyToLines(cached.messages, id));
          setNotice("");
          return;
        }
      }
      setNotice(friendlySophiaError(error));
    }
  }

  useEffect(() => {
    if (!initialTarget) return;
    const { conversationId: targetConvId, seq } = initialTarget;
    onTargetHandled?.();
    void (async () => {
      if (targetConvId !== conversationRef.current) {
        await resumeConversation(targetConvId);
      }
      if (typeof seq === "number") {
        setTimeout(() => {
          scrollToAiLine(`h-${seq}`);
        }, 280);
      }
    })();
  }, [initialTarget]);

  async function renameConversation(id: string, title: string) {
    setHistory((current) => current.map((item) => (item.id === id ? { ...item, title } : item)));
    try {
      await sophiaAgentApi.rename(cookie, id, title);
    } catch (error) {
      setHistoryError(friendlySophiaError(error));
      void refreshHistory();
    }
  }

  async function deleteConversation(id: string) {
    setHistory((current) => current.filter((item) => item.id !== id));
    if (id === conversationRef.current) resetConversation();
    try {
      await sophiaAgentApi.remove(cookie, id);
    } catch (error) {
      setHistoryError(friendlySophiaError(error));
      void refreshHistory();
    }
  }

  // ----------------------------------------------------------------- render --

  useEffect(() => () => { if (autoHintTimer.current) clearTimeout(autoHintTimer.current); }, []);

  function toggleAuto() {
    tap();
    const next = !automatic;
    onAutomaticChange(next);
    setAutoHint(next ? t(characterId === "oscar" ? "character.autoOnOscar" : "character.autoOnSophia") : t("character.autoOff"));
    if (autoHintTimer.current) clearTimeout(autoHintTimer.current);
    autoHintTimer.current = setTimeout(() => setAutoHint(""), 2200);
  }

  // Switching between Sophia and Oscar: the newly chosen character says a short greeting.
  const lastGreeting = useRef<Partial<Record<CharacterId, string>>>({});
  const greetRef = useRef<(id: CharacterId) => void>(() => undefined);
  greetRef.current = (id) => {
    // Muted voice: stay silent. Mid-reply or mid-turn: don't talk over the conversation.
    if (mutedRef.current || busy || conductor.isSpeaking(performance.now())) return;
    const line = pickGreeting(id, lastGreeting.current[id]);
    lastGreeting.current[id] = line;
    perform(line, "happy", { gestures: [], camera: [] });
  };
  const greetingDebouncer = useRef<ReturnType<typeof createGreetingDebouncer> | null>(null);
  if (!greetingDebouncer.current) greetingDebouncer.current = createGreetingDebouncer({ onSettled: (id) => greetRef.current(id) });
  useEffect(() => () => greetingDebouncer.current?.cancel(), []);

  function selectCharacter(nextId: CharacterId) {
    tap();
    if (nextId !== characterId) greetingDebouncer.current?.select(characterId, nextId);
    setCharacterId(nextId);
    setCharacterPickerOpen(false);
  }

  const tint = colors.scheme === "dark" ? "dark" : "light";
  const activeMedia = activeMediaId ? media[activeMediaId] ?? null : null;
  const confirmMedia = confirm?.mediaId ? media[confirm.mediaId] ?? null : null;
  const miniOpen = mini?.state === "open";
  const status = busy
    ? working || t("character.statusThinking")
    : speaking ? (muted ? t("character.statusSpeakingMuted") : t("character.statusSpeaking")) : confirm || chatDraft ? t("character.statusWaiting") : automatic ? copy.movingOnOwn : t("character.statusListening");

  const confirmCard = confirm ? (
    <DraftCard
      key={`confirm-${confirm.id}`}
      state={{ kind: "confirm", request: confirm }}
      media={confirmMedia}
      cookie={cookie}
      onChangeText={(text) => gate.edit(text)}
      onSend={() => { tap(); gate.answer(true); }}
      onCancel={() => { tap(); gate.answer(false); }}
    />
  ) : null;
  const draftCard = chatDraft ? (
    <DraftCard
      key="chat-draft"
      state={{ kind: "draft", chatId: chatDraft.conversation.id, chatName: chatLabel(chatDraft.conversation), text: chatDraft.text }}
      cookie={cookie}
      busy={draftBusy}
      onChangeText={(text) => setChatDraft((current) => (current ? { ...current, text } : current))}
      onSend={() => { tap(); void sendChatDraft(); }}
      onEdit={moveDraftToComposer}
      onCancel={() => { tap(); setChatDraft(null); }}
    />
  ) : null;
  // Chat cards sit in the window while it's open (start_call confirms stay on the panel).
  // Chat confirms sit in the window; calls, emails, events and app hand-offs stay on the panel.
  const cardsInWindow = miniOpen && (confirm ? confirm.tool === "send_message" || confirm.tool === "send_media" : true);
  const windowCards = miniOpen ? (
    <>
      {cardsInWindow ? confirmCard : null}
      {draftCard}
      {activeMedia?.status === "pending" ? <MediaCard media={activeMedia} cookie={cookie} compact /> : null}
    </>
  ) : null;

  const panel = (
    <Animated.View
      key="panel"
      onLayout={onPanelLayout}
      style={[styles.panel, { bottom: chrome.bottom, maxHeight: chrome.maxHeight }, panelMotion]}
    >
      <BlurView pointerEvents="none" intensity={50} tint={tint} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={styles.neonEdge} />
      <ScrollView
        ref={messagesRef}
        style={styles.messages}
        contentContainerStyle={styles.messageContent}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => messagesRef.current?.scrollToEnd({ animated: true })}
      >
        {capabilityIntro && !capabilitiesOpen ? (
          <CapabilityIntro character={copy} onSee={openCapabilities} onDismiss={() => { tap(); dismissCapabilityIntro(); }} />
        ) : null}
        {lines.length === 0 ? (
          <>
            <Text style={[styles.empty, directionStyle(copy.emptyPrompt, I18nManager.isRTL)]}>{bidiText(copy.emptyPrompt)}</Text>
            <CapabilityChips onPick={useCapabilityPrompt} onMore={openCapabilities} />
          </>
        ) : null}
        {lines.map((line) => (
          line.role === "event" ? (
            <Animated.View key={line.id} entering={SOPHIA_ENTER} style={styles.event}>
              <Ionicons name={line.ok === false ? "alert-circle-outline" : "checkmark-circle-outline"} size={13} color={line.ok === false ? colors.amber : colors.green} />
              <Text style={[styles.eventText, directionStyle(line.text, I18nManager.isRTL)]} numberOfLines={2}>{bidiText(line.text)}</Text>
            </Animated.View>
          ) : (
            <React.Fragment key={line.id}>
            {line.text.trim() || line.role === "user" ? <Animated.View
              entering={line.role === "user" ? USER_ENTER : SOPHIA_ENTER}
              style={[styles.bubble, line.role === "user" ? styles.mine : styles.hers, line.role === "sophia" && hasMath(line.text) && styles.mathBubble]}
            >
              <Pressable
                onLongPress={() => copyMessage(line.id, line.text)}
                delayLongPress={360}
              >
                {line.role === "sophia" && (isChatOnly || line.character === "oscar") ? (
                  <View style={styles.speakerBadge}>
                    <View style={[styles.speakerDot, { backgroundColor: line.character === "oscar" ? "#60A5FA" : colors.purple }]} />
                    <Text style={styles.speakerName}>{line.character === "oscar" ? "Oscar" : "Sophia"}</Text>
                  </View>
                ) : null}
                {line.role === "sophia" ? (
                  <MathText selectable text={line.text} style={styles.bubbleText} toggleColor={colors.purple}>
                    {line.performanceId !== undefined ? (
                      <CollapsibleText selectable text={line.text} style={styles.bubbleText} toggleColor={colors.purple}>
                        <RevealText
                          text={line.text}
                          conductor={conductor}
                          performanceId={line.performanceId}
                          reduceMotion={reduceMotion}
                          style={styles.bubbleText}
                          glow={withAlpha(colors.purple, 0.55)}
                        />
                      </CollapsibleText>
                    ) : undefined}
                  </MathText>
                ) : (
                  <CollapsibleText selectable text={line.text} style={[styles.bubbleText, styles.mineText]} toggleColor="#FFFFFF" />
                )}
              </Pressable>
              <View style={styles.bubbleFooter}>
                {line.role === "user" && line.pendingStatus === "waiting" ? (
                  <View style={styles.waitingRow}>
                    <Ionicons name="time-outline" size={12} color="rgba(255,255,255,0.82)" />
                    <Text style={styles.waitingLabel}>{t("connectivity.waiting")}</Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("connectivity.cancelWaiting")}
                      hitSlop={8}
                      onPress={() => cancelQueuedMessage(line.id)}
                      style={({ pressed }) => [styles.cancelWaitBtn, pressed && { opacity: 0.65 }]}
                    >
                      <Text style={styles.cancelWaitText}>{t("connectivity.cancelWaiting")}</Text>
                    </Pressable>
                  </View>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copiedLineId === line.id ? "Copied" : "Copy message"}
                  hitSlop={8}
                  onPress={() => copyMessage(line.id, line.text)}
                  style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.6 }]}
                >
                  <Ionicons
                    name={copiedLineId === line.id ? "checkmark" : "copy-outline"}
                    size={13}
                    color={line.role === "user" ? "rgba(255,255,255,0.78)" : colors.muted}
                  />
                  {copiedLineId === line.id ? (
                    <Text style={[styles.copiedLabel, line.role === "user" && { color: "rgba(255,255,255,0.9)" }]}>
                      {appLocale() === "ar" ? "تم النسخ" : "Copied"}
                    </Text>
                  ) : null}
                </Pressable>
              </View>
            </Animated.View> : null}
            {line.role === "sophia" && line.figures?.length ? <FigureCards figures={line.figures} cookie={cookie} /> : null}
            {line.role === "sophia" && line.collage ? <MediaCollageCard collage={line.collage} cookie={cookie} /> : null}
            {line.role === "sophia" && line.crisis ? <CrisisSupportCard card={line.crisis} /> : null}
            {line.role === "sophia" && line.connection ? renderConnection(line) : null}
            </React.Fragment>
          )
        ))}
      </ScrollView>
      {!cardsInWindow ? confirmCard : null}
      {!miniOpen ? draftCard : null}
      {activeDoc ? (
        <SophiaDocumentCard
          doc={activeDoc}
          cookie={cookie}
          conversationId={conversationId}
          onUpdated={setActiveDoc}
          onDismiss={() => setActiveDoc(null)}
        />
      ) : null}
      {busy && working ? (
        <View style={styles.workingPill}>
          <ActivityIndicator size="small" color={colors.purple} />
          <Text numberOfLines={1} style={[styles.workingPillText, { color: colors.ink }]}>{working}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("app.close")}
            onPress={() => {
              // cancelActiveTurn: non-blocking dismiss during generation
              turnToken.current += 1;
              setBusy(false);
              setWorking("");
            }}
            hitSlop={8}
            style={styles.workingDismissBtn}
          >
            <Ionicons name="close" size={16} color={colors.muted} />
          </Pressable>
        </View>
      ) : null}
      {activeStudioDoc ? (
        <DocResultCard
          doc={activeStudioDoc}
          cookie={cookie}
          onOpen={(doc, present) => setViewerDoc({ doc, present: Boolean(present) })}
          onDismiss={() => setActiveStudioDoc(null)}
        />
      ) : null}
      <SophiaDocViewer
        visible={Boolean(viewerDoc)}
        summary={viewerDoc?.doc ?? null}
        cookie={cookie}
        initialPresent={viewerDoc?.present ?? false}
        onClose={() => setViewerDoc(null)}
      />
      {activeMedia ? (
        <MediaCard
          media={activeMedia}
          cookie={cookie}
          sending={mediaSending}
          savingToGallery={mediaSavingGallery}
          sharing={mediaSharing}
          onSave={() => void toggleSaveMedia()}
          onSaveToGallery={() => void saveGeneratedToGallery()}
          onShare={() => void shareGeneratedMedia()}
          onRegenerate={regenerateMedia}
          onSendToChat={() => void openSendToChatPicker()}
          onDismiss={() => { showMedia(null); setChatPickerOpen(false); }}
        />
      ) : null}
      {suggestConnect && onOpenConnectedApps ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("avatarRoom.openConnectedApps")}
          onPress={() => { tap(); setSuggestConnect(false); onOpenConnectedApps(); }}
          style={({ pressed }) => [styles.cloudButton, pressed && styles.pressed]}
        >
          <Ionicons name="apps-outline" size={14} color={colors.mineInk} />
          <Text style={styles.cloudButtonText}>{t("avatarRoom.connectEmailAndCalendar")}</Text>
        </Pressable>
      ) : null}

      {notice ? <Text style={styles.notice}>{notice}</Text> : null}
      {voiceUnavailable ? <Text style={styles.voiceUnavailableNote} accessibilityLiveRegion="polite">{t("voice.unavailableShowingText")}</Text> : null}
      {offerCloud ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("avatarRoom.turnOnCloudSophia")}
          onPress={() => void enableCloud()}
          style={({ pressed }) => [styles.cloudButton, pressed && styles.pressed]}
        >
          <Ionicons name="sparkles" size={14} color={colors.mineInk} />
          <Text style={styles.cloudButtonText}>{t("avatarRoom.turnOnCloudSophia")}</Text>
        </Pressable>
      ) : null}
      <AgentVoiceLiveBar voice={voice} />
      <View style={styles.composer}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("docsRoutines.attachDoc")}
          disabled={docUploading}
          onPress={() => { tap(); pickDocumentOrPhoto(); }}
          style={({ pressed }) => [styles.attachBtn, { opacity: docUploading ? 0.45 : pressed ? 0.7 : 1 }]}
        >
          <Ionicons name="document-attach-outline" size={19} color={colors.purple} />
        </Pressable>
        <TextInput
          ref={composerRef}
          value={draft}
          onChangeText={onDraftChange}
          onFocus={() => setSophiaFocused(true)}
          onBlur={() => setSophiaFocused(false)}
          placeholder={busy ? t("avatarRoom.typeToChangeCourse") : copy.talkPlaceholder}
          placeholderTextColor={colors.muted}
          selectionColor={colors.purple}
          style={[styles.input, directionStyle(draft, I18nManager.isRTL)]}
          maxLength={4000}
          multiline
          scrollEnabled
          textAlignVertical="top"
          blurOnSubmit={false}
        />
        <AgentVoiceButton voice={voice} />
        {speaking && !draft.trim() && !busy ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.stopSpeakingLabel}
            onPress={() => { tap(); interrupt(); }}
            style={({ pressed }) => [styles.send, styles.stop, pressed && styles.pressed]}
          >
            <Ionicons name="stop" size={16} color={colors.purple} />
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.sendToLabel}
            disabled={!draft.trim()}
            onPress={() => { tap(); playUi("send"); send(); }}
            style={({ pressed }) => [styles.send, !draft.trim() && styles.sendIdle, pressed && styles.pressed]}
          >
            <Ionicons name={busy && !draft.trim() ? "ellipsis-horizontal" : "arrow-up"} size={18} color={colors.mineInk} />
          </Pressable>
        )}
      </View>
    </Animated.View>
  );

  const window = mini ? (
    <MiniChatWindow
      key="mini"
      conversation={mini.conversation}
      cookie={cookie}
      state={mini.state}
      bounds={windowBounds}
      keyboardHeight={sophiaFocused ? 0 : keyboardHeight}
      cards={windowCards}
      onMinimise={() => setMiniState("minimised")}
      onRestore={() => setMiniState("open")}
      onClose={closeMini}
    />
  ) : null;


  const modeToggle = onViewModeChange ? (
    <View style={styles.modeToggle} accessibilityRole="tablist">
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected: !isChatOnly }}
        accessibilityLabel={t("studioMore.studioTabA11y")}
        onPress={() => { tap(); onViewModeChange("studio"); }}
        style={[styles.modeToggleBtn, !isChatOnly && styles.modeToggleBtnActive]}
      >
        <Text style={[styles.modeToggleText, !isChatOnly && styles.modeToggleTextActive]}>{t("studioMore.studioTab")}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected: isChatOnly }}
        accessibilityLabel={t("studioMore.chatTabA11y")}
        onPress={() => { tap(); onViewModeChange("chat"); }}
        style={[styles.modeToggleBtn, isChatOnly && styles.modeToggleBtnActive]}
      >
        <Text style={[styles.modeToggleText, isChatOnly && styles.modeToggleTextActive]}>{t("studioMore.chatTab")}</Text>
      </Pressable>
    </View>
  ) : null;


  if (isChatOnly) {
    return (
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]}>
        <GlassOrbs variant={characterId === "oscar" ? 1 : 0} />

        {/* Calm, distraction-free glass top bar */}
        <View style={[styles.chatOnlyHeader, { paddingTop: insets.top + 8 }]}>
          <BlurView pointerEvents="none" intensity={48} tint={tint} style={StyleSheet.absoluteFill} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("avatarRoom.openChats")}
            hitSlop={8}
            onPress={() => { tap(); onExit(); }}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <Ionicons name="people-outline" size={19} color={colors.ink} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.pastChatsLabel}
            hitSlop={6}
            onPress={openDrawer}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <Ionicons name="chatbubbles-outline" size={18} color={colors.purple} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("search.inChatPlaceholder")}
            hitSlop={6}
            onPress={() => {
              tap();
              setAiSearchOpen((open) => {
                if (open) setAiSearchQuery("");
                return !open;
              });
            }}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <Ionicons name="search-outline" size={18} color={aiSearchOpen ? colors.purple : colors.ink} />
          </Pressable>

          <View style={{ flex: 1, alignItems: "center" }}>{modeToggle}</View>


          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("character.switchCharacter", { name: copy.name })}
            hitSlop={6}
            onPress={() => { tap(); setCharacterPickerOpen((open) => !open); }}
            style={({ pressed }) => [styles.characterPill, characterPickerOpen && styles.characterPillOpen, pressed && styles.pressed]}
          >
            <View style={[styles.speakerDot, { backgroundColor: characterId === "oscar" ? "#60A5FA" : colors.purple }]} />
            <Text numberOfLines={1} style={styles.characterPillText}>{copy.name}</Text>
            <Ionicons name={characterPickerOpen ? "chevron-up" : "chevron-down"} size={13} color={colors.muted} />
          </Pressable>
        </View>

        {aiSearchOpen ? (
          <ChatSearchBar
            query={aiSearchQuery}
            onChangeQuery={setAiSearchQuery}
            matchIndex={aiSearchIndex}
            matchCount={aiSearchHits.length}
            onPrev={() => stepAiSearch(1)}
            onNext={() => stepAiSearch(-1)}
            onClose={() => { setAiSearchOpen(false); setAiSearchQuery(""); }}
          />
        ) : null}

        {/* Full-screen message thread with all result cards inline */}
        <ScrollView
          ref={messagesRef}
          style={{ flex: 1 }}
          contentContainerStyle={[styles.chatOnlyContent, { paddingBottom: 18 }]}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => messagesRef.current?.scrollToEnd({ animated: true })}
        >
          {lines.length === 0 ? (
            <View style={styles.chatOnlyEmpty}>
              <Text style={styles.chatOnlyEmptyTitle}>{copy.name}</Text>
              <Text style={[styles.empty, directionStyle(copy.emptyPrompt, I18nManager.isRTL)]}>{bidiText(copy.emptyPrompt)}</Text>
              <CapabilityChips onPick={useCapabilityPrompt} onMore={openCapabilities} />
            </View>
          ) : null}

          {lines.map((line) => (
            line.role === "event" ? (
              <Animated.View key={line.id} entering={SOPHIA_ENTER} style={styles.event}>
                <Ionicons name={line.ok === false ? "alert-circle-outline" : "checkmark-circle-outline"} size={13} color={line.ok === false ? colors.amber : colors.green} />
                <Text style={[styles.eventText, directionStyle(line.text, I18nManager.isRTL)]} numberOfLines={2}>{bidiText(line.text)}</Text>
              </Animated.View>
            ) : (
              <React.Fragment key={line.id}>
              {line.text.trim() || line.role === "user" ? <View onLayout={(e) => { lineOffsetsRef.current[line.id] = e.nativeEvent.layout.y; }}><MessageHighlight active={aiHighlightId === line.id}><Animated.View
                entering={line.role === "user" ? USER_ENTER : SOPHIA_ENTER}
                style={[styles.bubble, line.role === "user" ? styles.mine : styles.hers, styles.chatOnlyBubble, line.role === "sophia" && hasMath(line.text) && styles.mathBubble]}
              >
                <Pressable
                  onLongPress={() => copyMessage(line.id, line.text)}
                  delayLongPress={360}
                >
                  {line.role === "sophia" ? (
                    <View style={styles.speakerBadge}>
                      <View style={[styles.speakerDot, { backgroundColor: line.character === "oscar" ? "#60A5FA" : colors.purple }]} />
                      <Text style={styles.speakerName}>{line.character === "oscar" ? "Oscar" : "Sophia"}</Text>
                    </View>
                  ) : null}
                  {aiSearchOpen && aiSearchQuery.trim() && matchesSearchQuery(line.text, aiSearchQuery) ? (
                    <HighlightedText
                      selectable
                      text={line.text}
                      query={aiSearchQuery}
                      style={[styles.bubbleText, line.role === "user" && styles.mineText]}
                    />
                  ) : line.role === "sophia" ? (
                    <MathText selectable text={line.text} style={styles.bubbleText} toggleColor={colors.purple} />
                  ) : (
                    <CollapsibleText
                      selectable
                      text={line.text}
                      style={[styles.bubbleText, styles.mineText]}
                      toggleColor="#FFFFFF"
                    />
                  )}
                </Pressable>
                <View style={styles.bubbleFooter}>
                  {line.role === "user" && line.pendingStatus === "waiting" ? (
                    <View style={styles.waitingRow}>
                      <Ionicons name="time-outline" size={12} color="rgba(255,255,255,0.82)" />
                      <Text style={styles.waitingLabel}>{t("connectivity.waiting")}</Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("connectivity.cancelWaiting")}
                        hitSlop={8}
                        onPress={() => cancelQueuedMessage(line.id)}
                        style={({ pressed }) => [styles.cancelWaitBtn, pressed && { opacity: 0.65 }]}
                      >
                        <Text style={styles.cancelWaitText}>{t("connectivity.cancelWaiting")}</Text>
                      </Pressable>
                    </View>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={copiedLineId === line.id ? "Copied" : "Copy message"}
                    hitSlop={8}
                    onPress={() => copyMessage(line.id, line.text)}
                    style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.6 }]}
                  >
                    <Ionicons
                      name={copiedLineId === line.id ? "checkmark" : "copy-outline"}
                      size={13}
                      color={line.role === "user" ? "rgba(255,255,255,0.78)" : colors.muted}
                    />
                    {copiedLineId === line.id ? (
                      <Text style={[styles.copiedLabel, line.role === "user" && { color: "rgba(255,255,255,0.9)" }]}>
                        {appLocale() === "ar" ? "تم النسخ" : "Copied"}
                      </Text>
                    ) : null}
                  </Pressable>
                  {line.role === "sophia" ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={tLegal("reportAiLabel")}
                      hitSlop={8}
                      onPress={() =>
                        setReportTarget({
                          targetType: "ai_message",
                          targetId: line.id,
                          excerpt: line.text.slice(0, 600),
                        })
                      }
                      style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.6 }]}
                    >
                      <Ionicons name="flag-outline" size={12} color={colors.muted} />
                    </Pressable>
                  ) : null}
                </View>
              </Animated.View></MessageHighlight></View> : null}
              {line.role === "sophia" && line.figures?.length ? <FigureCards figures={line.figures} cookie={cookie} /> : null}
              {line.role === "sophia" && line.collage ? <MediaCollageCard collage={line.collage} cookie={cookie} /> : null}
            {line.role === "sophia" && line.crisis ? <CrisisSupportCard card={line.crisis} /> : null}
            {line.role === "sophia" && line.connection ? renderConnection(line) : null}
              </React.Fragment>
            )
          ))}

          {activeMedia ? (
            <>
            <MediaCard
              media={activeMedia}
              cookie={cookie}
              sending={mediaSending}
              savingToGallery={mediaSavingGallery}
              sharing={mediaSharing}
              onSave={() => void toggleSaveMedia()}
              onSaveToGallery={() => void saveGeneratedToGallery()}
              onShare={() => void shareGeneratedMedia()}
              onRegenerate={regenerateMedia}
              onSendToChat={() => void openSendToChatPicker()}
              onDismiss={() => { showMedia(null); setChatPickerOpen(false); }}
            />
            {activeMedia.status === "ready" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tLegal("reportAiLabel")}
                onPress={() =>
                  setReportTarget({
                    targetType: "ai_media",
                    targetId: activeMedia.id,
                    excerpt: activeMedia.prompt?.slice(0, 600),
                  })
                }
                style={({ pressed }) => [{ alignSelf: "flex-end", flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4, paddingHorizontal: 8 }, pressed && { opacity: 0.6 }]}
              >
                <Ionicons name="flag-outline" size={12} color={colors.muted} />
                <Text style={{ fontSize: 11, color: colors.muted }}>{tLegal("reportAiLabel")}</Text>
              </Pressable>
            ) : null}
            </>
          ) : null}
          {activeStudioDoc ? (
            <DocResultCard
              doc={activeStudioDoc}
              cookie={cookie}
              onOpen={(doc, present) => setViewerDoc({ doc, present: Boolean(present) })}
              onDismiss={() => setActiveStudioDoc(null)}
            />
          ) : null}
          {activeDoc ? (
            <SophiaDocumentCard
              doc={activeDoc}
              cookie={cookie}
              conversationId={conversationId}
              onUpdated={setActiveDoc}
              onDismiss={() => setActiveDoc(null)}
            />
          ) : null}
          {travelPanelVisible ? (
            /* Chat-only: the unified travel panel sits inline in the thread, so it never covers the messages or the composer. */
            <TravelResultsPanel
              booking={travelBooking}
              results={results}
              loading={travelPending}
              busyOptionId={bookingBusyOptionId}
              maxHeight={chatTravelMaxHeight}
              onApprove={(opt: BookingOption) => {
                tap();
                setBookingBusyOptionId(opt.id);
                void approveConciergeBooking(cookie, travelBooking!.id, opt.id, `tap_${travelBooking!.id}_${opt.id}`)
                  .then((res) => {
                    setBookingCard(res.booking);
                    setNotice(res.message);
                  })
                  .catch((err) => setNotice(err instanceof Error ? err.message : "Booking approval failed."))
                  .finally(() => setBookingBusyOptionId(null));
              }}
              onOpenWeb={(url) => { tap(); void openInApp(url); }}
              onDismiss={dismissTravelPanel}
            />
          ) : (
            <>
          {results ? (
            <SearchResultCards
              results={results}
              onOpen={(url) => { tap(); void openInApp(url); }}
              onDismiss={() => setResults(null)}
            />
          ) : null}
          {bookingCard && !isTravelBooking(bookingCard) ? (
            <BookingOptionsCard
              booking={bookingCard}
              busyOptionId={bookingBusyOptionId}
              onApprove={(opt: BookingOption) => {
                tap();
                setBookingBusyOptionId(opt.id);
                void approveConciergeBooking(cookie, bookingCard.id, opt.id, `tap_${bookingCard.id}_${opt.id}`)
                  .then((res) => {
                    setBookingCard(res.booking);
                    setNotice(res.message);
                  })
                  .catch((err) => setNotice(err instanceof Error ? err.message : "Booking approval failed."))
                  .finally(() => setBookingBusyOptionId(null));
              }}
              onDismiss={() => setBookingCard(null)}
            />
          ) : null}
            </>
          )}
          {paymentReceipt ? (
            <PaymentReceiptCard receipt={paymentReceipt} onDismiss={() => setPaymentReceipt(null)} />
          ) : null}
          {moneySummary ? (
            <MoneySummaryCard
              summary={moneySummary}
              onOpenDashboard={() => { tap(); setMoneySummary(null); setMoneyOpen(true); }}
              onDismiss={() => setMoneySummary(null)}
            />
          ) : null}
          {confirmCard}
          {draftCard}
        </ScrollView>

        {/* Fixed inline chat snapshot in Chat-only mode so open_chat / send_message / send_media work seamlessly */}
        {mini ? (
          <View style={styles.inlineChatSnapshot}>
            <View style={styles.inlineChatHeader}>
              <Ionicons name="lock-closed" size={12} color={colors.green} />
              <Text numberOfLines={1} style={styles.inlineChatTitle}>{chatLabel(mini.conversation)}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={mini.state === "open" ? "Collapse chat snapshot" : "Expand chat snapshot"}
                hitSlop={8}
                onPress={() => { tap(); setMiniState(mini.state === "open" ? "minimised" : "open"); }}
                style={({ pressed }) => [styles.inlineChatBtn, pressed && styles.pressed]}
              >
                <Ionicons name={mini.state === "open" ? "chevron-down" : "chevron-up"} size={17} color={colors.ink} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("avatarRoom.closeChatSnapshot")}
                hitSlop={8}
                onPress={() => { tap(); closeMini(); }}
                style={({ pressed }) => [styles.inlineChatBtn, pressed && styles.pressed]}
              >
                <Ionicons name="close" size={17} color={colors.ink} />
              </Pressable>
            </View>
            <View style={[styles.inlineChatBody, mini.state === "minimised" && styles.inlineChatCollapsed]}>
              <NativeThread conversation={mini.conversation} cookie={cookie} embedded />
            </View>
          </View>
        ) : null}

        {/* Bottom glassmorphic composer bar */}
        <View style={[styles.chatOnlyComposerWrap, { paddingBottom: Math.max(insets.bottom, 10) + keyboardHeight }]}>
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}>
            <BlurView pointerEvents="none" intensity={52} tint={tint} style={StyleSheet.absoluteFill} />
          </View>
          {busy && working ? (
            <View style={styles.workingPill}>
              <ActivityIndicator size="small" color={colors.purple} />
              <Text numberOfLines={1} style={[styles.workingPillText, { color: colors.ink }]}>{working}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("app.close")}
                onPress={() => {
                  // Stop waiting for this reply (same as the Studio panel's dismiss).
                  turnToken.current += 1;
                  setBusy(false);
                  setWorking("");
                }}
                hitSlop={8}
                style={styles.workingDismissBtn}
              >
                <Ionicons name="close" size={16} color={colors.muted} />
              </Pressable>
            </View>
          ) : null}
          {suggestConnect && onOpenConnectedApps ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("avatarRoom.openConnectedApps")}
              onPress={() => { tap(); setSuggestConnect(false); onOpenConnectedApps(); }}
              style={({ pressed }) => [styles.cloudButton, pressed && styles.pressed]}
            >
              <Ionicons name="apps-outline" size={14} color={colors.mineInk} />
              <Text style={styles.cloudButtonText}>{t("avatarRoom.connectEmailAndCalendar")}</Text>
            </Pressable>
          ) : null}

          {offerCloud ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("avatarRoom.turnOnCloudSophia")}
              onPress={() => void enableCloud()}
              style={({ pressed }) => [styles.cloudButton, pressed && styles.pressed]}
            >
              <Ionicons name="sparkles" size={14} color={colors.mineInk} />
              <Text style={styles.cloudButtonText}>{t("avatarRoom.turnOnCloudSophia")}</Text>
            </Pressable>
          ) : null}
          {notice ? <Text style={styles.notice}>{notice}</Text> : null}
      {voiceUnavailable ? <Text style={styles.voiceUnavailableNote} accessibilityLiveRegion="polite">{t("voice.unavailableShowingText")}</Text> : null}
          <AgentVoiceLiveBar voice={voice} />
          <View style={styles.composer}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("docsRoutines.attachDoc")}
              disabled={docUploading}
              onPress={() => { tap(); pickDocumentOrPhoto(); }}
              style={({ pressed }) => [styles.attachBtn, { opacity: docUploading ? 0.45 : pressed ? 0.7 : 1 }]}
            >
              <Ionicons name="document-attach-outline" size={19} color={colors.purple} />
            </Pressable>
            <TextInput
              ref={composerRef}
              value={draft}
              onChangeText={onDraftChange}
              onFocus={() => setSophiaFocused(true)}
              onBlur={() => setSophiaFocused(false)}
              placeholder={busy ? t("avatarRoom.typeToChangeCourse") : copy.talkPlaceholder}
              placeholderTextColor={colors.muted}
              selectionColor={colors.purple}
              style={[styles.input, directionStyle(draft, I18nManager.isRTL)]}
              maxLength={4000}
              multiline
              scrollEnabled
              textAlignVertical="top"
              blurOnSubmit={false}
            />
            <AgentVoiceButton voice={voice} />
            {speaking && !draft.trim() && !busy ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={copy.stopSpeakingLabel}
                onPress={() => { tap(); interrupt(); }}
                style={({ pressed }) => [styles.send, styles.stop, pressed && styles.pressed]}
              >
                <Ionicons name="stop" size={16} color={colors.purple} />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={copy.sendToLabel}
                disabled={!draft.trim()}
                onPress={() => { tap(); playUi("send"); send(); }}
                style={({ pressed }) => [styles.send, !draft.trim() && styles.sendIdle, pressed && styles.pressed]}
              >
                <Ionicons name={busy && !draft.trim() ? "ellipsis-horizontal" : "arrow-up"} size={18} color={colors.mineInk} />
              </Pressable>
            )}
          </View>
        </View>

        {characterPickerOpen ? (
          <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setCharacterPickerOpen(false)} />
            <Animated.View entering={SOPHIA_ENTER} style={[styles.characterSheet, { top: insets.top + 58 }]}>
              <BlurView pointerEvents="none" intensity={56} tint={tint} style={StyleSheet.absoluteFill} />
              <Text style={styles.characterSheetEyebrow}>COMPANION & TOOLS</Text>
              {CHARACTER_LIST.map((item) => {
                const selected = item.id === characterId;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => selectCharacter(item.id)}
                    style={({ pressed }) => [styles.characterOption, selected && styles.characterOptionSelected, pressed && styles.pressed]}
                  >
                    <View style={[styles.characterAvatar, { backgroundColor: withAlpha(item.accent, 0.18), borderColor: withAlpha(item.accent, 0.5) }]}>
                      <Ionicons name={item.id === "sophia" ? "sparkles" : "person"} size={18} color={item.accent} />
                    </View>
                    <View style={styles.characterOptionBody}>
                      <Text numberOfLines={1} style={styles.characterOptionName}>{item.name}</Text>
                      <Text numberOfLines={1} style={styles.characterOptionSub}>{item.subtitle}</Text>
                    </View>
                    {selected ? <Ionicons name="checkmark-circle" size={20} color={colors.purple} /> : null}
                  </Pressable>
                );
              })}
              <View style={styles.chatOnlyToolRow}>
                <Pressable onPress={() => { setCharacterPickerOpen(false); toggleMute(); }} style={styles.chatOnlyToolChip}>
                  <Ionicons name={muted ? "volume-mute-outline" : "volume-high-outline"} size={15} color={colors.purple} />
                  <Text style={styles.chatOnlyToolText}>{muted ? "Unmute" : "Mute"}</Text>
                </Pressable>
                <Pressable onPress={() => { setCharacterPickerOpen(false); setMemoryOpen(true); }} style={styles.chatOnlyToolChip}>
                  <Ionicons name="bookmark-outline" size={15} color={colors.purple} />
                  <Text style={styles.chatOnlyToolText}>Memory</Text>
                </Pressable>
                <Pressable onPress={() => { setCharacterPickerOpen(false); setRoutinesOpen(true); }} style={styles.chatOnlyToolChip}>
                  <Ionicons name="repeat-outline" size={15} color={colors.purple} />
                  <Text style={styles.chatOnlyToolText}>Routines</Text>
                </Pressable>
              </View>
            </Animated.View>
          </View>
        ) : null}

        <SendToChatModal
        visible={chatPickerOpen}
        kind={activeMedia?.kind === "video" ? "video" : "image"}
        chats={pickerChats}
        loading={chatPickerLoading}
        error={chatPickerError}
        openChatId={mini?.conversation.id ?? null}
        labelOf={chatLabel}
        onSelect={(conversation) => { tap(); void sendMediaTo(conversation); }}
        onRetry={() => void openSendToChatPicker()}
        onClose={() => setChatPickerOpen(false)}
      />
      <ReportContentModal target={reportTarget} cookie={cookie} onClose={() => setReportTarget(null)} />
        {drawerOpen ? (
          <SophiaHistoryDrawer
            conversations={history}
            activeId={conversationId}
            loading={historyLoading}
            error={historyError}
            autoSend={autoSend}
            top={insets.top + 8}
            bottom={Math.max(insets.bottom, 12)}
            onAutoSendChange={changeAutoSend}
            onNew={newConversation}
            onResume={(id) => void resumeConversation(id)}
            onRename={(id, title) => void renameConversation(id, title)}
            onDelete={(id) => void deleteConversation(id)}
            onClose={() => setDrawerOpen(false)}
          />
        ) : null}
        <SophiaMemoryModal visible={memoryOpen} cookie={cookie} characterName={copy.name} onClose={() => { tap(); setMemoryOpen(false); }} />
        <SophiaRoutinesModal visible={routinesOpen} cookie={cookie} conversationId={conversationId} onClose={() => { tap(); setRoutinesOpen(false); }} onOpenConnectedApps={onOpenConnectedApps ? () => { setRoutinesOpen(false); onOpenConnectedApps(); } : undefined} />
        <SophiaDocViewer
          visible={Boolean(viewerDoc)}
          summary={viewerDoc?.doc ?? null}
          cookie={cookie}
          initialPresent={viewerDoc?.present ?? false}
          onClose={() => setViewerDoc(null)}
        />
        {paymentProposal ? (
          <PaymentConfirmSheet
            proposal={paymentProposal.proposal}
            guardrails={paymentProposal.guardrails}
            busy={paymentBusy}
            error={paymentError}
            onConfirm={() => {
              tap();
              const token = paymentProposal.proposal.confirmationToken;
              if (!token) {
                setPaymentError("Missing confirmation token.");
                return;
              }
              setPaymentBusy(true);
              setPaymentError(null);
              void confirmConciergePayment(cookie, paymentProposal.proposal.id, {
                confirmationToken: token,
                idempotencyKey: `confirm_${paymentProposal.proposal.id}`,
                authMethod: "explicit_confirm",
              })
                .then((res) => {
                  setPaymentProposal(null);
                  setPaymentReceipt(res.receipt);
                  setNotice(res.receipt.receiptNumber ? `Receipt ${res.receipt.receiptNumber}` : "Payment confirmed.");
                })
                .catch((err) => setPaymentError(err instanceof Error ? err.message : "Payment confirmation failed."))
                .finally(() => setPaymentBusy(false));
            }}
            onCancel={() => {
              tap();
              const id = paymentProposal.proposal.id;
              setPaymentProposal(null);
              setPaymentError(null);
              void cancelConciergePayment(cookie, id).catch(() => undefined);
            }}
          />
        ) : null}
        {capabilitiesOpen ? (
          <CapabilityPanel
            character={copy}
            top={insets.top + 64}
            bottom={Math.max(insets.bottom, 12) + keyboardHeight}
            onPick={useCapabilityPrompt}
            onClose={() => { tap(); setCapabilitiesOpen(false); }}
          />
        ) : null}
        {moneyOpen ? (
          <MoneyOverviewPanel
            cookie={cookie}
            top={insets.top + 56}
            bottom={Math.max(insets.bottom, 12)}
            onClose={() => { tap(); setMoneyOpen(false); }}
          />
        ) : null}
      </View>
    );
  }

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {/* Top bar: chats, Studio/Chat toggle, More options, character switcher. Status sits on its own line below. */}
      <View pointerEvents="box-none" style={[styles.topBar, { top: chrome.topBarTop }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("avatarRoom.openChats")}
          accessibilityHint={t("avatarRoom.turnsSophiaSPage")}
          hitSlop={8}
          onPress={() => { tap(); onExit(); }}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
        >
          <BlurView pointerEvents="none" intensity={42} tint={tint} style={StyleSheet.absoluteFill} />
          <Ionicons name="people-outline" size={19} color={colors.ink} />
        </Pressable>
        <View style={styles.topBarSpacer} />
        {modeToggle}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("studioMore.open")}
          accessibilityState={{ expanded: moreOpen }}
          hitSlop={6}
          onPress={() => { tap(); setMoreOpen(true); }}
          style={({ pressed }) => [styles.iconButton, (moreOpen || aiSearchOpen) && styles.railButtonActive, pressed && styles.pressed]}
        >
          <BlurView pointerEvents="none" intensity={42} tint={tint} style={StyleSheet.absoluteFill} />
          <Ionicons name="ellipsis-horizontal" size={20} color={moreOpen || aiSearchOpen ? colors.purple : colors.ink} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("character.switchCharacter", { name: copy.name })}
          accessibilityState={{ expanded: characterPickerOpen }}
          hitSlop={6}
          onPress={() => { tap(); setCharacterPickerOpen((open) => !open); }}
          style={({ pressed }) => [styles.characterPill, characterPickerOpen && styles.characterPillOpen, pressed && styles.pressed]}
        >
          <BlurView pointerEvents="none" intensity={42} tint={tint} style={StyleSheet.absoluteFill} />
          <Ionicons name="sparkles" size={14} color={colors.purple} />
          <Text numberOfLines={1} style={styles.characterPillText}>{copy.name}</Text>
          <Ionicons name={characterPickerOpen ? "chevron-up" : "chevron-down"} size={14} color={colors.muted} />
        </Pressable>
      </View>

      <StudioStatusPill
        name={copy.name}
        status={status}
        kind={studioStatusKind({ busy, speaking, waiting: Boolean(confirm || chatDraft) })}
        top={chrome.topBarTop + 54}
      />


      {aiSearchOpen ? (
        <View style={{ position: "absolute", left: 4, right: 4, top: chrome.topBarTop + 52 + STUDIO_STATUS_ROW, zIndex: 30 }}>
          <ChatSearchBar
            query={aiSearchQuery}
            onChangeQuery={setAiSearchQuery}
            matchIndex={aiSearchIndex}
            matchCount={aiSearchHits.length}
            onPrev={() => stepAiSearch(1)}
            onNext={() => stepAiSearch(-1)}
            onClose={() => { setAiSearchOpen(false); setAiSearchQuery(""); }}
          />
        </View>
      ) : null}

      {/* Left-edge studio rail: the two most-used controls plus More options (everything else lives in the sheet). */}
      <View pointerEvents="box-none" style={[styles.sideRail, { top: chrome.topBarTop + 62 + STUDIO_STATUS_ROW }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.pastChatsLabel}
          hitSlop={4}
          onPress={openDrawer}
          style={({ pressed }) => [styles.railButton, pressed && styles.pressed]}
        >
          <BlurView pointerEvents="none" intensity={42} tint={tint} style={StyleSheet.absoluteFill} />
          <Ionicons name="chatbubbles-outline" size={19} color={colors.purple} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={muted ? copy.unmuteVoiceLabel : copy.muteVoiceLabel}
          accessibilityState={{ selected: !muted }}
          hitSlop={4}
          onPress={toggleMute}
          style={({ pressed }) => [styles.railButton, !muted && styles.railButtonActive, pressed && styles.pressed]}
        >
          <BlurView pointerEvents="none" intensity={42} tint={tint} style={StyleSheet.absoluteFill} />
          <Ionicons name={muted ? "volume-mute-outline" : "volume-high-outline"} size={19} color={muted ? colors.muted : colors.purple} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("studioMore.open")}
          accessibilityState={{ expanded: moreOpen }}
          hitSlop={4}
          onPress={() => { tap(); setMoreOpen(true); }}
          style={({ pressed }) => [styles.railButton, moreOpen && styles.railButtonActive, pressed && styles.pressed]}
        >
          <BlurView pointerEvents="none" intensity={42} tint={tint} style={StyleSheet.absoluteFill} />
          <Ionicons name="ellipsis-horizontal" size={20} color={colors.purple} />
        </Pressable>
      </View>

      {autoHint ? (
        <Animated.View
          pointerEvents="none"
          entering={SOPHIA_ENTER}
          style={[styles.autoTooltip, { top: chrome.topBarTop + 62 + STUDIO_STATUS_ROW + 168 }]}
        >
          <BlurView pointerEvents="none" intensity={48} tint={tint} style={StyleSheet.absoluteFill} />
          <Text numberOfLines={1} style={styles.autoTooltipText}>{autoHint}</Text>
        </Animated.View>
      ) : null}

      {characterPickerOpen ? (
        <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("avatarRoom.closeCharacterPicker")}
            style={StyleSheet.absoluteFill}
            onPress={() => setCharacterPickerOpen(false)}
          />
          <Animated.View
            entering={SOPHIA_ENTER}
            style={[styles.characterSheet, { top: chrome.topBarTop + 56 + STUDIO_STATUS_ROW }]}
          >
            <BlurView pointerEvents="none" intensity={56} tint={tint} style={StyleSheet.absoluteFill} />
            <Text style={styles.characterSheetEyebrow}>{t("avatarRoom.studioCompanion")}</Text>
            {CHARACTER_LIST.map((item) => {
              const selected = item.id === characterId;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  accessibilityLabel={`${item.name}, ${item.subtitle}`}
                  onPress={() => selectCharacter(item.id)}
                  style={({ pressed }) => [
                    styles.characterOption,
                    selected && styles.characterOptionSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={[styles.characterAvatar, { backgroundColor: withAlpha(item.accent, 0.18), borderColor: withAlpha(item.accent, 0.5) }]}>
                    <Ionicons name={item.id === "sophia" ? "sparkles" : "person"} size={18} color={item.accent} />
                  </View>
                  <View style={styles.characterOptionBody}>
                    <Text numberOfLines={1} style={styles.characterOptionName}>{item.name}</Text>
                    <Text numberOfLines={1} style={styles.characterOptionSub}>{item.subtitle}</Text>
                  </View>
                  {selected ? <Ionicons name="checkmark-circle" size={20} color={colors.purple} /> : null}
                </Pressable>
              );
            })}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("capabilities.open", { name: copy.name })}
              accessibilityHint={t("capabilities.openHint", { name: copy.name })}
              onPress={openCapabilities}
              style={({ pressed }) => [styles.capabilityEntry, pressed && styles.pressed]}
            >
              <View style={[styles.characterAvatar, { backgroundColor: withAlpha(colors.purple, 0.16), borderColor: withAlpha(colors.purple, 0.45) }]}>
                <Ionicons name="bulb-outline" size={18} color={colors.purple} />
              </View>
              <View style={styles.characterOptionBody}>
                <Text numberOfLines={1} style={styles.characterOptionName}>{t("capabilities.open", { name: copy.name })}</Text>
                <Text numberOfLines={2} style={styles.characterOptionSub}>{t("capabilities.subtitle")}</Text>
              </View>
              <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.muted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => { tap(); setCharacterPickerOpen(false); setMemoryOpen(true); }}
              style={({ pressed }) => [styles.capabilityEntry, pressed && styles.pressed]}
            >
              <View style={[styles.characterAvatar, { backgroundColor: withAlpha(colors.purple, 0.16), borderColor: withAlpha(colors.purple, 0.45) }]}>
                <Ionicons name="bookmark-outline" size={17} color={colors.purple} />
              </View>
              <View style={styles.characterOptionBody}>
                <Text numberOfLines={1} style={styles.characterOptionName}>{t("docsRoutines.openMemory")}</Text>
                <Text numberOfLines={1} style={styles.characterOptionSub}>{t("docsRoutines.openMemorySub", { name: copy.name })}</Text>
              </View>
              <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.muted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => { tap(); setCharacterPickerOpen(false); setRoutinesOpen(true); }}
              style={({ pressed }) => [styles.capabilityEntry, pressed && styles.pressed]}
            >
              <View style={[styles.characterAvatar, { backgroundColor: withAlpha(colors.purple, 0.16), borderColor: withAlpha(colors.purple, 0.45) }]}>
                <Ionicons name="repeat-outline" size={17} color={colors.purple} />
              </View>
              <View style={styles.characterOptionBody}>
                <Text numberOfLines={1} style={styles.characterOptionName}>{t("docsRoutines.openRoutines")}</Text>
                <Text numberOfLines={1} style={styles.characterOptionSub}>{t("docsRoutines.openRoutinesSub")}</Text>
              </View>
              <Ionicons name={dirIcon("chevron-forward")} size={16} color={colors.muted} />
            </Pressable>
          </Animated.View>
        </View>
      ) : null}
      <SophiaMemoryModal
        visible={memoryOpen}
        cookie={cookie}
        characterName={copy.name}
        onClose={() => { tap(); setMemoryOpen(false); }}
      />
      <SophiaRoutinesModal
        visible={routinesOpen}
        cookie={cookie}
        onOpenConnectedApps={onOpenConnectedApps ? () => { setRoutinesOpen(false); onOpenConnectedApps(); } : undefined}
        conversationId={conversationId}
        onClose={() => { tap(); setRoutinesOpen(false); }}
      />
      {capabilitiesOpen ? (
        <CapabilityPanel
          character={copy}
          top={chrome.topBarTop + 56 + STUDIO_STATUS_ROW}
          bottom={chrome.bottom + 8}
          onPick={useCapabilityPrompt}
          onClose={() => { tap(); setCapabilitiesOpen(false); }}
        />
      ) : null}
      {travelPanelVisible ? (
        <View pointerEvents="box-none" style={[styles.linkChrome, styles.travelChrome, { top: chrome.topBarTop + 56 + STUDIO_STATUS_ROW, maxHeight: stackMaxHeight }]}>
          <TravelResultsPanel
            booking={travelBooking}
            results={results}
            loading={travelPending}
            busyOptionId={bookingBusyOptionId}
            maxHeight={stackMaxHeight}
            onApprove={(opt: BookingOption) => {
              tap();
              setBookingBusyOptionId(opt.id);
              void approveConciergeBooking(cookie, travelBooking!.id, opt.id, `tap_${travelBooking!.id}_${opt.id}`)
                .then((res) => {
                  setBookingCard(res.booking);
                  setNotice(res.message);
                })
                .catch((err) => setNotice(err instanceof Error ? err.message : "Booking approval failed."))
                .finally(() => setBookingBusyOptionId(null));
            }}
            onOpenWeb={(url) => { tap(); void openInApp(url); }}
            onDismiss={dismissTravelPanel}
          />
        </View>
      ) : (
        /* Non-travel cards share one column so they stack instead of overlapping. */
        <View pointerEvents="box-none" style={[styles.linkChrome, styles.cardStack, { top: chrome.topBarTop + 56 + STUDIO_STATUS_ROW, maxHeight: stackMaxHeight }]}>
          {bookingCard && !isTravelBooking(bookingCard) ? (
            <BookingOptionsCard
              booking={bookingCard}
              busyOptionId={bookingBusyOptionId}
            onApprove={(opt: BookingOption) => {
              tap();
              setBookingBusyOptionId(opt.id);
              void approveConciergeBooking(cookie, bookingCard.id, opt.id, `tap_${bookingCard.id}_${opt.id}`)
                .then((res) => {
                  setBookingCard(res.booking);
                  setNotice(res.message);
                })
                .catch((err) => setNotice(err instanceof Error ? err.message : "Booking approval failed."))
                .finally(() => setBookingBusyOptionId(null));
            }}
              onDismiss={() => setBookingCard(null)}
            />
          ) : null}
          {paymentReceipt && !bookingCard ? (
            <PaymentReceiptCard receipt={paymentReceipt} onDismiss={() => setPaymentReceipt(null)} />
          ) : null}
          {moneySummary && !bookingCard && !paymentReceipt ? (
            <MoneySummaryCard
              summary={moneySummary}
              onOpenDashboard={() => { tap(); setMoneySummary(null); setMoneyOpen(true); }}
              onDismiss={() => setMoneySummary(null)}
            />
          ) : null}
          {results ? (
            <SearchResultCards
              results={results}
              onOpen={(url) => { tap(); void openInApp(url); }}
              onDismiss={() => setResults(null)}
            />
          ) : null}
        </View>
      )}
      {/* Whichever one has the keyboard draws on top. */}
      {sophiaFocused ? <>{window}{panel}</> : <>{panel}{window}</>}
      {paymentProposal ? (
        <PaymentConfirmSheet
          proposal={paymentProposal.proposal}
          guardrails={paymentProposal.guardrails}
          busy={paymentBusy}
          error={paymentError}
          onConfirm={() => {
            tap();
            const token = paymentProposal.proposal.confirmationToken;
            if (!token) {
              setPaymentError("Missing confirmation token.");
              return;
            }
            setPaymentBusy(true);
            setPaymentError(null);
            void confirmConciergePayment(cookie, paymentProposal.proposal.id, {
              confirmationToken: token,
              idempotencyKey: `confirm_${paymentProposal.proposal.id}`,
              authMethod: "explicit_confirm",
            })
              .then((res) => {
                setPaymentProposal(null);
                setPaymentReceipt(res.receipt);
                setNotice(res.receipt.receiptNumber ? `Receipt ${res.receipt.receiptNumber}` : "Payment confirmed.");
              })
              .catch((err) => setPaymentError(err instanceof Error ? err.message : "Payment confirmation failed."))
              .finally(() => setPaymentBusy(false));
          }}
          onCancel={() => {
            tap();
            const id = paymentProposal.proposal.id;
            setPaymentProposal(null);
            setPaymentError(null);
            void cancelConciergePayment(cookie, id).catch(() => undefined);
          }}
        />
      ) : null}
      {moneyOpen ? (
        <MoneyOverviewPanel
          cookie={cookie}
          top={chrome.topBarTop + 56 + STUDIO_STATUS_ROW}
          bottom={chrome.bottom + 8}
          onClose={() => { tap(); setMoneyOpen(false); }}
        />
      ) : null}
      <StudioMoreSheet
        visible={moreOpen}
        automatic={automatic}
        autoLabel={copy.autoToggleLabel}
        onClose={() => setMoreOpen(false)}
        actions={{
          search: () => { tap(); setAiSearchOpen(true); },
          saved: onOpenSaved ? () => { tap(); onOpenSaved(); } : undefined,
          dailyYou: onOpenDailyYou ? () => { tap(); onOpenDailyYou(); } : undefined,
          myFiles: onOpenMyFiles ? () => { tap(); onOpenMyFiles(); } : undefined,
          toggleAuto: () => { toggleAuto(); },
          money: () => { tap(); setMoneyOpen(true); },
        }}
      />
      <SendToChatModal
        visible={chatPickerOpen}
        kind={activeMedia?.kind === "video" ? "video" : "image"}
        chats={pickerChats}
        loading={chatPickerLoading}
        error={chatPickerError}
        openChatId={mini?.conversation.id ?? null}
        labelOf={chatLabel}
        onSelect={(conversation) => { tap(); void sendMediaTo(conversation); }}
        onRetry={() => void openSendToChatPicker()}
        onClose={() => setChatPickerOpen(false)}
      />
      <ReportContentModal target={reportTarget} cookie={cookie} onClose={() => setReportTarget(null)} />
      {drawerOpen ? (
        <SophiaHistoryDrawer
          conversations={history}
          activeId={conversationId}
          loading={historyLoading}
          error={historyError}
          autoSend={autoSend}
          top={chrome.topBarTop}
          bottom={Math.max(insets.bottom, 12)}
          onAutoSendChange={changeAutoSend}
          onNew={newConversation}
          onResume={(id) => void resumeConversation(id)}
          onRename={(id, title) => void renameConversation(id, title)}
          onDelete={(id) => void deleteConversation(id)}
          onClose={() => setDrawerOpen(false)}
        />
      ) : null}
    </View>
  );
}

function makeStyles(colors: Palette) {
  const glassFill = withAlpha(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF", colors.scheme === "dark" ? 0.55 : 0.62);
  const glassLine = withAlpha(colors.scheme === "dark" ? "#FFFFFF" : colors.ink, colors.scheme === "dark" ? 0.14 : 0.08);
  const field = withAlpha(colors.scheme === "dark" ? "#FFFFFF" : colors.ink, colors.scheme === "dark" ? 0.08 : 0.05);
  return StyleSheet.create({
    topBar: { position: "absolute", left: 16, right: 16, height: 48, flexDirection: "row", alignItems: "center", gap: 12 },
    linkChrome: { position: "absolute", left: 12, right: 12, zIndex: 4, maxHeight: 168 },
    // Explicit values: linkChrome caps height at 168, and these lift that cap.
    // The real cap is the available room, applied inline from stackMaxHeight.
    travelChrome: { maxHeight: "100%" },
    cardStack: { maxHeight: "100%", gap: 8 },
    iconButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
    },
    topBarSpacer: { flex: 1, minWidth: 0 },
    title: { color: colors.ink, fontSize: 17, lineHeight: 22, fontWeight: "700", letterSpacing: 0.2 },
    statusRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.green },
    statusText: { color: colors.muted, fontSize: 12, lineHeight: 16 },
    characterPill: {
      height: 44,
      borderRadius: 22,
      overflow: "hidden",
      paddingHorizontal: 13,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
    },
    characterPillOpen: {
      borderColor: withAlpha(colors.purple, 0.55),
    },
    characterPillText: { color: colors.ink, fontSize: 13, fontWeight: "700", letterSpacing: 0.2 },
    sideRail: {
      position: "absolute",
      left: 12,
      gap: 10,
      alignItems: "center",
      zIndex: 3,
    },
    railButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
    },
    railAutoButton: {
      width: 44,
      minHeight: 48,
      borderRadius: 22,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      gap: 1,
      paddingVertical: 4,
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
    },
    railButtonActive: {
      borderColor: withAlpha(colors.purple, 0.55),
    },
    railAutoLabel: { color: colors.muted, fontSize: 10, fontWeight: "700", letterSpacing: 0.2 },
    railAutoLabelActive: { color: colors.purple },
    autoTooltip: {
      position: "absolute",
      left: 64,
      borderRadius: 14,
      overflow: "hidden",
      paddingHorizontal: 12,
      paddingVertical: 7,
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
      zIndex: 5,
    },
    autoTooltipText: { color: colors.ink, fontSize: 12, fontWeight: "600" },
    characterSheet: {
      position: "absolute",
      right: 16,
      width: 268,
      borderRadius: 22,
      overflow: "hidden",
      padding: 12,
      gap: 8,
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
      zIndex: 10,
    },
    characterSheetEyebrow: {
      color: colors.muted,
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 1.1,
      paddingHorizontal: 4,
      paddingTop: 2,
    },
    capabilityEntry: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginTop: 4,
      paddingTop: 10,
      paddingHorizontal: 4,
      paddingBottom: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: glassLine,
    },
    characterOption: {
      minHeight: 54,
      borderRadius: 16,
      paddingHorizontal: 10,
      paddingVertical: 8,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      backgroundColor: field,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "transparent",
    },
    characterOptionSelected: {
      borderColor: withAlpha(colors.purple, 0.55),
      backgroundColor: withAlpha(colors.purple, 0.12),
    },
    characterAvatar: {
      width: 36,
      height: 36,
      borderRadius: 18,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    characterOptionBody: { flex: 1, minWidth: 0 },
    characterOptionName: { color: colors.ink, fontSize: 15, fontWeight: "700" },
    characterOptionSub: { color: colors.muted, fontSize: 12, lineHeight: 16 },
    panel: {
      position: "absolute",
      left: 12,
      right: 12,
      overflow: "hidden",
      borderRadius: 24,
      paddingHorizontal: 12,
      paddingTop: 12,
      paddingBottom: 12,
      backgroundColor: glassFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glassLine,
    },
    neonEdge: {
      position: "absolute",
      top: 0,
      left: 24,
      right: 24,
      height: 2,
      borderRadius: 1,
      backgroundColor: withAlpha(colors.purple, 0.7),
      shadowColor: colors.purple,
      shadowOpacity: 0.8,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 0 },
    },
    messages: { flexGrow: 0, flexShrink: 1 },
    messageContent: { gap: 8, paddingBottom: 4 },
    empty: { color: colors.muted, fontSize: 13, lineHeight: 18 },
    mathBubble: { width: "86%" },
    bubble: { maxWidth: "86%", borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 },
    hers: { alignSelf: "flex-start", backgroundColor: field },
    mine: { alignSelf: "flex-end", backgroundColor: colors.mine },
    bubbleText: { color: colors.ink, fontSize: 15, lineHeight: 20 },
    mineText: { color: colors.mineInk },
    chips: { gap: 8, alignItems: "center" },
    chip: {
      height: 32,
      borderRadius: 16,
      paddingHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: withAlpha(colors.purple, 0.12),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: withAlpha(colors.purple, 0.35),
    },
    chipPressed: { backgroundColor: withAlpha(colors.purple, 0.24), transform: [{ scale: 0.97 }] },
    chipText: { color: colors.ink, fontSize: 13, fontWeight: "600" },
    confirm: { gap: 8, padding: 12, marginTop: 8, borderRadius: 16, backgroundColor: field },
    confirmText: { color: colors.ink, fontSize: 13, lineHeight: 18 },
    confirmRow: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
    confirmNo: { minHeight: 36, justifyContent: "center", paddingHorizontal: 12 },
    confirmNoText: { color: colors.muted, fontWeight: "700" },
    confirmYes: { minHeight: 36, justifyContent: "center", backgroundColor: colors.purple, borderRadius: 18, paddingHorizontal: 16 },
    confirmYesText: { color: colors.mineInk, fontWeight: "700" },
    notice: { color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: 8 },
    voiceUnavailableNote: { color: colors.muted, fontSize: 11, lineHeight: 15, marginTop: 4, opacity: 0.8 },
    cloudButton: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 36,
      marginTop: 8,
      paddingHorizontal: 14,
      borderRadius: 18,
      backgroundColor: colors.purple,
    },
    cloudButtonText: { color: colors.mineInk, fontSize: 13, fontWeight: "700" },
    composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, marginTop: 8 },
    attachBtn: {
      width: 36,
      height: 40,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    input: {
      flex: 1,
      minHeight: 44,
      maxHeight: 132,
      borderRadius: 22,
      paddingHorizontal: 15,
      paddingVertical: 10,
      fontSize: 15,
      lineHeight: 20,
      backgroundColor: field,
      color: colors.ink,
    },
    waitingRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginEnd: "auto",
    },
    waitingLabel: {
      fontSize: 11,
      color: "rgba(255,255,255,0.82)",
      fontWeight: "500",
    },
    cancelWaitBtn: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: "rgba(255,255,255,0.16)",
    },
    cancelWaitText: {
      fontSize: 11,
      color: "#FFFFFF",
      fontWeight: "600",
    },
    bubbleFooter: {
      flexDirection: "row",
      justifyContent: "flex-end",
      marginTop: 4,
    },
    copyBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 4,
      paddingVertical: 2,
      borderRadius: 8,
    },
    copiedLabel: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.purple,
    },
    inlineChatSnapshot: {
      marginHorizontal: 12,
      marginBottom: 8,
      borderRadius: 18,
      overflow: "hidden",
      backgroundColor: colors.paper,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: withAlpha(colors.purple, 0.35),
    },
    inlineChatHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
      backgroundColor: withAlpha(colors.purple, 0.08),
    },
    inlineChatTitle: {
      flex: 1,
      fontSize: 13,
      fontWeight: "700",
      color: colors.ink,
    },
    inlineChatBtn: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    inlineChatBody: {
      height: 260,
    },
    inlineChatCollapsed: {
      height: 0,
      opacity: 0,
    },
    send: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors.mine },
    sendIdle: { opacity: 0.45 },
    stop: {
      backgroundColor: withAlpha(colors.purple, 0.14),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: withAlpha(colors.purple, 0.45),
    },
    event: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", maxWidth: "92%", paddingHorizontal: 4 },
    eventText: { flexShrink: 1, color: colors.muted, fontSize: 12, lineHeight: 16 },
    workingPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    marginVertical: 4,
    backgroundColor: "rgba(128,128,160,0.14)",
  },
  workingPillText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "600",
  },
  workingDismissBtn: {
    padding: 4,
    borderRadius: 10,
  },
  picker: { gap: 6, marginTop: 8 },
    pickerTitle: { color: colors.muted, fontSize: 12, fontWeight: "700" },
    pressed: { opacity: 0.75 },
    modeToggle: {
      flexDirection: "row",
      alignItems: "center",
      padding: 3,
      borderRadius: 18,
      backgroundColor: withAlpha(colors.paper, 0.78),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
    },
    modeToggleBtn: {
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 15,
    },
    modeToggleBtnActive: {
      backgroundColor: colors.purple,
    },
    modeToggleText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.muted,
    },
    modeToggleTextActive: {
      color: colors.mineInk,
    },
    speakerBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      marginBottom: 4,
    },
    speakerDot: {
      width: 7,
      height: 7,
      borderRadius: 3.5,
    },
    speakerName: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.muted,
      letterSpacing: 0.3,
    },
    chatOnlyHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      paddingBottom: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
      overflow: "hidden",
    },
    chatOnlyContent: {
      paddingHorizontal: 16,
      paddingTop: 14,
      gap: 10,
    },
    chatOnlyEmpty: {
      alignItems: "center",
      paddingVertical: 32,
      gap: 12,
    },
    chatOnlyEmptyTitle: {
      fontSize: 22,
      fontWeight: "700",
      color: colors.ink,
    },
    chatOnlyBubble: {
      maxWidth: "88%",
    },
    chatOnlyComposerWrap: {
      paddingHorizontal: 14,
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    chatOnlyToolRow: {
      flexDirection: "row",
      gap: 8,
      marginTop: 8,
    },
    chatOnlyToolChip: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: withAlpha(colors.purple, 0.12),
    },
    chatOnlyToolText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.ink,
    },
  });
}
