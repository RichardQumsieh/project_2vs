import { Ionicons } from "@expo/vector-icons";
import * as WebBrowser from "expo-web-browser";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type DimensionValue,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { API_URL } from "./api";
import { horizonApi } from "./horizon-api";
import { FadeInImage } from "./horizon-loading";
import {
  resolveMediaUrl,
  type HiddenHorizonPlace,
  type HidePlaceReason,
  type PlaceAskResponse,
  type SmartPlanChatMessage,
  type SmartPlanChatStop,
} from "./horizon-model";
import { appLocale, t, type CopyKey } from "./i18n";
import { PressableScale } from "./motion";
import { useColors } from "./theme";

/**
 * Reusable bottom-sheet modal that:
 * - renders above the tab bar and safe area with statusBarTranslucent
 * - uses a sibling backdrop Pressable (NOT wrapping the sheet) so vertical & horizontal ScrollViews never lose touches on Android
 * - uses opaque colors.bg so underlying cards/tab bar never bleed through
 */
export function BottomSheetModal({
  visible,
  onClose,
  children,
  maxHeightPct = "88%",
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  maxHeightPct?: DimensionValue;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[styles.modalRoot, { paddingTop: Math.max(insets.top, 16) + 12 }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("horizon.close")}
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
          onPress={onClose}
        />
        <View
          style={[
            styles.sheet,
            {
              maxHeight: maxHeightPct,
              backgroundColor: colors.bg,
              borderColor: colors.line,
              paddingBottom: Math.max(insets.bottom, 20) + 12,
            },
          ]}
        >
          <View style={[styles.grabber, { backgroundColor: colors.line }]} />
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * Dedicated top-level modal for location consent so it ALWAYS renders on top of
 * every screen and sheet on both Android and iOS (never buried behind another modal).
 */
export function LocationConsentModal({
  visible,
  onCancel,
  onAllow,
}: {
  visible: boolean;
  onCancel: () => void;
  onAllow: () => void;
}) {
  const colors = useColors();
  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      presentationStyle="overFullScreen"
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View style={styles.centerModalRoot}>
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
          onPress={onCancel}
        />
        <View
          style={[
            styles.centerCard,
            { backgroundColor: colors.bg, borderColor: colors.line },
          ]}
        >
          <View style={[styles.locIconBadge, { backgroundColor: colors.lilac }]}>
            <Ionicons name="locate" size={24} color={colors.purple} />
          </View>
          <Text style={[styles.centerTitle, { color: colors.ink }]}>
            {t("horizon.locationConsentTitle")}
          </Text>
          <Text style={[styles.centerBody, { color: colors.muted }]}>
            {t("horizon.locationConsentBody")}
          </Text>
          <View style={styles.centerActions}>
            <PressableScale
              onPress={onCancel}
              style={[styles.centerBtn, { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1 }]}
            >
              <Text style={[styles.centerBtnText, { color: colors.ink }]}>{t("horizon.close")}</Text>
            </PressableScale>
            <PressableScale
              onPress={onAllow}
              style={[styles.centerBtn, { backgroundColor: colors.purple }]}
            >
              <Text style={[styles.centerBtnText, { color: "#FFFFFF" }]}>{t("horizon.locationAllow")}</Text>
            </PressableScale>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/**
 * Horizontal paging photo gallery with pagination dots and exact container width.
 * Uses nestedScrollEnabled + directionalLockEnabled so horizontal swipes never
 * fight with the parent vertical ScrollView on Android or iOS.
 */
export function PlacePhotoGallery({
  photos,
  fallbackIcon = "compass-outline",
  height = 205,
}: {
  photos: string[];
  fallbackIcon?: keyof typeof Ionicons.glyphMap;
  height?: number;
}) {
  const colors = useColors();
  const [failedSet, setFailedSet] = useState<Set<string>>(() => new Set());
  const [pageWidth, setPageWidth] = useState<number>(() => Math.max(260, Dimensions.get("window").width - 40));
  const [activeIndex, setActiveIndex] = useState(0);

  const validPhotos = useMemo(
    () =>
      photos
        .map((p) => resolveMediaUrl(p, API_URL))
        .filter((u): u is string => Boolean(u) && !failedSet.has(u!)),
    [photos, failedSet],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [photos.length]);

  if (validPhotos.length === 0) {
    return (
      <View style={[styles.galleryFallback, { height: Math.min(130, height), backgroundColor: colors.lilac, borderColor: colors.line }]}>
        <Ionicons name={fallbackIcon} size={32} color={colors.purple} />
      </View>
    );
  }

  function handleScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const x = e.nativeEvent.contentOffset.x;
    if (pageWidth > 0) {
      const idx = Math.max(0, Math.min(validPhotos.length - 1, Math.round(x / pageWidth)));
      if (idx !== activeIndex) setActiveIndex(idx);
    }
  }

  return (
    <View
      style={styles.galleryWrap}
      onLayout={(e) => {
        const w = Math.floor(e.nativeEvent.layout.width);
        if (w > 100 && w !== pageWidth) setPageWidth(w);
      }}
    >
      <ScrollView
        horizontal
        pagingEnabled={validPhotos.length > 1}
        nestedScrollEnabled
        directionalLockEnabled
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={handleScroll}
        onMomentumScrollEnd={handleScroll}
        style={{ width: pageWidth, borderRadius: 16, overflow: "hidden" }}
      >
        {validPhotos.map((uri) => (
          <View key={uri} style={{ width: pageWidth, height }}>
            <FadeInImage
              uri={uri}
              style={{ width: pageWidth, height, backgroundColor: colors.lilac }}
              onError={() =>
                setFailedSet((prev) => {
                  const next = new Set(prev);
                  next.add(uri);
                  return next;
                })
              }
            />
          </View>
        ))}
      </ScrollView>

      {validPhotos.length > 1 ? (
        <>
          <View style={styles.photoCountBadge}>
            <Ionicons name="images-outline" size={11} color="#FFFFFF" />
            <Text style={styles.photoCountText}>
              {activeIndex + 1} / {validPhotos.length}
            </Text>
          </View>
          <View style={styles.dotsRow}>
            {validPhotos.map((_, idx) => (
              <View
                key={idx}
                style={[
                  styles.dot,
                  {
                    backgroundColor: idx === activeIndex ? colors.purple : colors.line,
                    width: idx === activeIndex ? 16 : 6,
                  },
                ]}
              />
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
}

/**
 * "Ask Sophia about this place" grounded Q&A widget with confidence badge and source links.
 */
export function PlaceAskBox({
  place,
  cityName,
}: {
  place: {
    placeId?: string | null;
    googlePlaceId?: string | null;
    name: string;
    address?: string | null;
    category?: string | null;
    website?: string | null;
    mapsUrl?: string | null;
    rating?: number | null;
    priceLevel?: number | null;
    openingHours?: string | null;
  };
  cityName?: string;
}) {
  const colors = useColors();
  const lang = appLocale();
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PlaceAskResponse | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    setResult(null);
    setErr("");
    setQuestion("");
  }, [place.name, place.googlePlaceId, place.placeId]);

  const quickQuestions: CopyKey[] = [
    "horizon.askQ.family",
    "horizon.askQ.veg",
    "horizon.askQ.price",
    "horizon.askQ.work",
  ];

  async function submitQuestion(qText: string) {
    const clean = qText.trim();
    if (!clean || loading) return;
    setQuestion(clean);
    setLoading(true);
    setErr("");
    try {
      const res = await horizonApi.askPlace({
        placeId: place.placeId ?? null,
        googlePlaceId: place.googlePlaceId ?? null,
        name: place.name,
        address: place.address ?? null,
        city: cityName ?? null,
        category: place.category ?? null,
        website: place.website ?? null,
        mapsUrl: place.mapsUrl ?? null,
        rating: place.rating ?? null,
        priceLevel: place.priceLevel ?? null,
        openingHours: place.openingHours ?? null,
        question: clean,
        lang,
      });
      setResult(res);
    } catch {
      setErr(t("places.searchError"));
    } finally {
      setLoading(false);
    }
  }

  function openSource(url: string | null) {
    if (!url) return;
    void WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url).catch(() => undefined));
  }

  const confStyle = useMemo(() => {
    if (!result) return { bg: colors.lilac, fg: colors.purple };
    if (result.confidence === "high") return { bg: colors.greenWash, fg: colors.green };
    if (result.confidence === "medium") return { bg: colors.amberWash, fg: colors.amber };
    return { bg: colors.redWash, fg: colors.red };
  }, [result, colors]);

  return (
    <View style={[styles.askBox, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <View style={styles.askHead}>
        <Ionicons name="sparkles" size={15} color={colors.purple} />
        <Text style={[styles.askTitle, { color: colors.ink }]}>{t("horizon.askTitle")}</Text>
      </View>

      <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {quickQuestions.map((key) => {
          const label = t(key);
          return (
            <Pressable
              key={key}
              onPress={() => void submitQuestion(label)}
              style={[styles.quickQChip, { backgroundColor: colors.lilac, borderColor: colors.line }]}
            >
              <Text style={[styles.quickQText, { color: colors.purple }]}>{label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={[styles.askInputRow, { borderColor: colors.line, backgroundColor: colors.bg }]}>
        <TextInput
          value={question}
          onChangeText={setQuestion}
          onSubmitEditing={() => void submitQuestion(question)}
          returnKeyType="send"
          placeholder={t("horizon.askPlaceholder")}
          placeholderTextColor={colors.faint}
          style={[styles.askInput, { color: colors.ink }]}
        />
        <PressableScale accessibilityRole="button" accessibilityLabel={t("a11yLaunch.ask")}
          onPress={() => void submitQuestion(question)}
          style={[styles.askSendBtn, { backgroundColor: colors.purple, opacity: loading || !question.trim() ? 0.5 : 1 }]}
        >
          {loading ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Ionicons name="arrow-up" size={16} color="#FFFFFF" />
          )}
        </PressableScale>
      </View>

      {loading ? (
        <Text style={[styles.askLoadingText, { color: colors.muted }]}>{t("horizon.askLoading")}</Text>
      ) : null}
      {err ? <Text style={[styles.askLoadingText, { color: colors.red }]}>{err}</Text> : null}

      {result && !loading ? (
        <View style={styles.askAnswerWrap}>
          <Text style={[styles.askAnswerText, { color: colors.ink }]}>{result.answer}</Text>
          <View style={styles.confRow}>
            <View style={[styles.confBadge, { backgroundColor: confStyle.bg }]}>
              <Text style={[styles.confBadgeText, { color: confStyle.fg }]}>
                {t(`horizon.askConfidence.${result.confidence}` as CopyKey)}
              </Text>
            </View>
            <Text style={[styles.confReason, { color: colors.muted }]} numberOfLines={2}>
              {result.confidenceReason}
            </Text>
          </View>
          {result.sources.length > 0 ? (
            <View style={styles.sourcesRow}>
              <Text style={[styles.sourcesLabel, { color: colors.faint }]}>{t("horizon.askSources")}:</Text>
              {result.sources.map((s, idx) => (
                <Pressable
                  key={`${s.title}-${idx}`}
                  onPress={() => openSource(s.url)}
                  disabled={!s.url}
                  style={[styles.sourceChip, { borderColor: colors.line }]}
                >
                  <Text style={[styles.sourceChipText, { color: s.url ? colors.purple : colors.muted }]} numberOfLines={1}>
                    {s.title}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Reason picker modal for hiding a place ("Not for me", "Been there, won't return", etc.)
 */
export function HidePlaceModal({
  placeName,
  visible,
  onClose,
  onConfirm,
}: {
  placeName: string;
  visible: boolean;
  onClose: () => void;
  onConfirm: (reason: HidePlaceReason) => void;
}) {
  const colors = useColors();
  const reasons: Array<{ id: HidePlaceReason; icon: keyof typeof Ionicons.glyphMap; key: CopyKey }> = [
    { id: "not_for_me", icon: "thumbs-down-outline", key: "horizon.hideReason.not_for_me" },
    { id: "visited_wont_return", icon: "checkmark-done-outline", key: "horizon.hideReason.visited_wont_return" },
    { id: "too_far", icon: "navigate-outline", key: "horizon.hideReason.too_far" },
    { id: "other", icon: "ellipsis-horizontal-circle-outline", key: "horizon.hideReason.other" },
  ];

  return (
    <BottomSheetModal visible={visible} onClose={onClose} maxHeightPct="60%">
      <View style={styles.sheetHeaderRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.sheetHeading, { color: colors.ink }]}>{t("horizon.hideTitle")}</Text>
          <Text style={[styles.sheetSubtext, { color: colors.muted }]} numberOfLines={1}>
            {placeName} · {t("horizon.hideSubtitle")}
          </Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.close")} hitSlop={8} onPress={onClose}>
          <Ionicons name="close" size={22} color={colors.muted} />
        </Pressable>
      </View>

      <View style={{ gap: 8 }}>
        {reasons.map((r) => (
          <PressableScale
            key={r.id}
            onPress={() => onConfirm(r.id)}
            style={[styles.reasonRow, { backgroundColor: colors.paper, borderColor: colors.line }]}
          >
            <Ionicons name={r.icon} size={18} color={colors.purple} />
            <Text style={[styles.reasonText, { color: colors.ink }]}>{t(r.key)}</Text>
          </PressableScale>
        ))}
      </View>
    </BottomSheetModal>
  );
}

/**
 * List of hidden places where the user can unhide any place.
 */
export function HiddenPlacesModal({
  visible,
  hiddenPlaces,
  onClose,
  onUnhide,
}: {
  visible: boolean;
  hiddenPlaces: HiddenHorizonPlace[];
  onClose: () => void;
  onUnhide: (placeKey: string) => void;
}) {
  const colors = useColors();
  return (
    <BottomSheetModal visible={visible} onClose={onClose} maxHeightPct="75%">
      <View style={styles.sheetHeaderRow}>
        <Text style={[styles.sheetHeading, { color: colors.ink }]}>{t("horizon.hiddenPlaces")}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.close")} hitSlop={8} onPress={onClose}>
          <Ionicons name="close" size={22} color={colors.muted} />
        </Pressable>
      </View>

      {hiddenPlaces.length === 0 ? (
        <Text style={[styles.sheetSubtext, { color: colors.muted, paddingVertical: 18, textAlign: "center" }]}>
          {t("horizon.hiddenEmpty")}
        </Text>
      ) : (
        <ScrollView nestedScrollEnabled contentContainerStyle={{ gap: 8, paddingBottom: 16 }}>
          {hiddenPlaces.map((hp) => (
            <View key={hp.placeKey} style={[styles.hiddenRow, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.hiddenName, { color: colors.ink }]} numberOfLines={1}>{hp.name}</Text>
                <Text style={[styles.hiddenReason, { color: colors.muted }]}>
                  {t(`horizon.hideReason.${hp.reason}` as CopyKey)}
                </Text>
              </View>
              <PressableScale
                onPress={() => onUnhide(hp.placeKey)}
                style={[styles.unhideBtn, { backgroundColor: colors.lilac }]}
              >
                <Text style={[styles.unhideText, { color: colors.purple }]}>{t("horizon.unhide")}</Text>
              </PressableScale>
            </View>
          ))}
        </ScrollView>
      )}
    </BottomSheetModal>
  );
}

/**
 * Conversational, budget-aware Smart Day Plan chat modal.
 * Grounded on already-fetched real nearby places with low-cost daily cap.
 */
export function SmartPlanChatModal({
  visible,
  onClose,
  cityKey,
  coords,
  onSelectStop,
  onShareText,
}: {
  visible: boolean;
  onClose: () => void;
  cityKey: string;
  coords: { lat: number; lng: number } | null;
  onSelectStop: (itemId: string) => void;
  onShareText: (text: string) => void;
}) {
  const colors = useColors();
  const lang = appLocale();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const [messages, setMessages] = useState<SmartPlanChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [remainingToday, setRemainingToday] = useState<number | null>(null);

  useEffect(() => {
    if (visible && messages.length === 0) {
      setMessages([
        {
          id: "welcome",
          role: "assistant",
          content: t("horizon.planChatWelcome"),
          followUpSuggestions: [
            t("horizon.planChatStarter1"),
            t("horizon.planChatStarter2"),
            t("horizon.planChatStarter3"),
          ],
        },
      ]);
    }
  }, [visible, messages.length]);

  async function sendMessage(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    const userMsg: SmartPlanChatMessage = { id: `u-${Date.now()}`, role: "user", content: clean };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput("");
    setBusy(true);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);

    try {
      const historyPayload = nextHistory
        .filter((m) => m.id !== "welcome")
        .slice(-5, -1)
        .map((m) => ({ role: m.role, content: m.content }));
      const res = await horizonApi.chatPlan({
        city: coords ? undefined : cityKey,
        lat: coords?.lat,
        lng: coords?.lng,
        message: clean,
        history: historyPayload,
        lang,
      });
      setRemainingToday(res.remainingToday);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: res.reply,
          stops: res.stops,
          followUpSuggestions: res.followUpSuggestions,
        },
      ]);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    } catch {
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: "assistant", content: t("horizon.loadFailed") },
      ]);
    } finally {
      setBusy(false);
    }
  }

  function formatShareFromMessage(m: SmartPlanChatMessage): string {
    const lines = [m.content];
    for (const s of m.stops ?? []) {
      lines.push(`• ${s.title} (${s.neighborhood}) — ${s.costLabel}`);
    }
    return lines.join("\n");
  }

  return (
    <BottomSheetModal visible={visible} onClose={onClose} maxHeightPct="88%">
      <View style={styles.sheetHeaderRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.sheetHeading, { color: colors.ink }]}>{t("horizon.planChatTitle")}</Text>
          <Text style={[styles.sheetSubtext, { color: colors.muted }]}>
            {remainingToday !== null
              ? t("horizon.planChatRemaining", { count: remainingToday })
              : t("horizon.planChatSubtitle")}
          </Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.close")} hitSlop={8} onPress={onClose}>
          <Ionicons name="close" size={22} color={colors.muted} />
        </Pressable>
      </View>

      <ScrollView
        ref={scrollRef}
        style={{ maxHeight: 400 }}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 10, paddingVertical: 6 }}
      >
        {messages.map((m) => (
          <View key={m.id} style={{ alignItems: m.role === "user" ? "flex-end" : "flex-start", gap: 6 }}>
            <View
              style={[
                styles.chatBubble,
                m.role === "user"
                  ? { backgroundColor: colors.purple }
                  : { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: StyleSheet.hairlineWidth },
              ]}
            >
              <Text style={[styles.chatText, { color: m.role === "user" ? "#FFFFFF" : colors.ink }]}>
                {m.content}
              </Text>
            </View>

            {m.stops && m.stops.length > 0 ? (
              <View style={{ width: "100%", gap: 6 }}>
                {m.stops.map((stop: SmartPlanChatStop) => (
                  <PressableScale
                    key={stop.itemId}
                    onPress={() => {
                      onClose();
                      onSelectStop(stop.itemId);
                    }}
                    style={[styles.planStopCard, { backgroundColor: colors.paper, borderColor: colors.line }]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[styles.planStopName, { color: colors.ink }]}>{stop.title}</Text>
                      <Text style={[styles.planStopMeta, { color: colors.muted }]} numberOfLines={1}>
                        {stop.neighborhood} · {stop.costLabel}
                      </Text>
                      {stop.why ? (
                        <Text style={[styles.planStopWhy, { color: colors.faint }]} numberOfLines={2}>
                          {stop.why}
                        </Text>
                      ) : null}
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={colors.purple} />
                  </PressableScale>
                ))}
                <PressableScale
                  onPress={() => {
                    onClose();
                    onShareText(formatShareFromMessage(m));
                  }}
                  style={[styles.shareMiniBtn, { backgroundColor: colors.lilac }]}
                >
                  <Ionicons name="share-outline" size={14} color={colors.purple} />
                  <Text style={[styles.shareMiniText, { color: colors.purple }]}>{t("horizon.smartPlanShare")}</Text>
                </PressableScale>
              </View>
            ) : null}

            {m.followUpSuggestions && m.followUpSuggestions.length > 0 ? (
              <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {m.followUpSuggestions.map((s) => (
                  <Pressable
                    key={s}
                    onPress={() => void sendMessage(s)}
                    style={[styles.quickQChip, { backgroundColor: colors.lilac, borderColor: colors.line }]}
                  >
                    <Text style={[styles.quickQText, { color: colors.purple }]}>{s}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
          </View>
        ))}

        {busy ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 }}>
            <ActivityIndicator size="small" color={colors.purple} />
            <Text style={{ fontSize: 12.5, color: colors.muted }}>{t("horizon.planChatThinking")}</Text>
          </View>
        ) : null}
      </ScrollView>

      <View style={[styles.askInputRow, { borderColor: colors.line, backgroundColor: colors.paper }]}>
        <TextInput
          value={input}
          onChangeText={setInput}
          onSubmitEditing={() => void sendMessage(input)}
          returnKeyType="send"
          placeholder={t("horizon.planChatPlaceholder")}
          placeholderTextColor={colors.faint}
          style={[styles.askInput, { color: colors.ink }]}
        />
        <PressableScale accessibilityRole="button" accessibilityLabel={t("a11yLaunch.send")}
          onPress={() => void sendMessage(input)}
          style={[styles.askSendBtn, { backgroundColor: colors.purple, opacity: busy || !input.trim() ? 0.5 : 1 }]}
        >
          <Ionicons name="send" size={15} color="#FFFFFF" />
        </PressableScale>
      </View>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 10,
    gap: 12,
    flexShrink: 1,
  },
  grabber: {
    width: 38,
    height: 4,
    borderRadius: 99,
    alignSelf: "center",
    marginBottom: 2,
  },
  centerModalRoot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    zIndex: 9999,
    elevation: 24,
  },
  centerCard: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    gap: 12,
    alignItems: "center",
    elevation: 24,
  },
  locIconBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  centerTitle: { fontSize: 18, fontWeight: "800", textAlign: "center" },
  centerBody: { fontSize: 13.5, lineHeight: 20, textAlign: "center" },
  centerActions: { flexDirection: "row", gap: 10, width: "100%", marginTop: 4 },
  centerBtn: { flex: 1, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  centerBtnText: { fontSize: 14, fontWeight: "700" },
  galleryWrap: { position: "relative", width: "100%", gap: 8 },
  galleryFallback: {
    width: "100%",
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  photoCountBadge: {
    position: "absolute",
    top: 10,
    right: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(15, 17, 26, 0.72)",
  },
  photoCountText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  dotsRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5 },
  dot: { height: 6, borderRadius: 3 },
  askBox: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 12, gap: 9 },
  askHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  askTitle: { fontSize: 13.5, fontWeight: "700" },
  quickQChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  quickQText: { fontSize: 12, fontWeight: "600" },
  askInputRow: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 14, paddingLeft: 12, paddingRight: 6, paddingVertical: 5 },
  askInput: { flex: 1, fontSize: 13.5, paddingVertical: 5 },
  askSendBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  askLoadingText: { fontSize: 12 },
  askAnswerWrap: { gap: 8, paddingTop: 2 },
  askAnswerText: { fontSize: 13.5, lineHeight: 20 },
  confRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  confBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  confBadgeText: { fontSize: 11, fontWeight: "800" },
  confReason: { flex: 1, fontSize: 11.5, lineHeight: 16 },
  sourcesRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  sourcesLabel: { fontSize: 11, fontWeight: "600" },
  sourceChip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, maxWidth: 180 },
  sourceChipText: { fontSize: 11, fontWeight: "600" },
  sheetHeaderRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  sheetHeading: { fontFamily: "Georgia", fontSize: 20, lineHeight: 26 },
  sheetSubtext: { fontSize: 12.5, lineHeight: 17 },
  reasonRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 13, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  reasonText: { fontSize: 14, fontWeight: "600" },
  hiddenRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  hiddenName: { fontSize: 14, fontWeight: "700" },
  hiddenReason: { fontSize: 12 },
  unhideBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  unhideText: { fontSize: 12, fontWeight: "700" },
  chatBubble: { maxWidth: "88%", borderRadius: 16, paddingHorizontal: 13, paddingVertical: 9 },
  chatText: { fontSize: 13.5, lineHeight: 20 },
  planStopCard: { flexDirection: "row", alignItems: "center", gap: 10, padding: 11, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  planStopName: { fontSize: 14, fontWeight: "700" },
  planStopMeta: { fontSize: 12 },
  planStopWhy: { fontSize: 11.5, lineHeight: 16 },
  shareMiniBtn: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999 },
  shareMiniText: { fontSize: 12, fontWeight: "700" },
});
