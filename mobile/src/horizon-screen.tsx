import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { API_URL } from "./api";
import { CompanyModeModal, LittleWinsModal } from "./companion-modal";
import { horizonApi } from "./horizon-api";
import {
  BottomSheetModal,
  HiddenPlacesModal,
  HidePlaceModal,
  LocationConsentModal,
  PlaceAskBox,
  PlacePhotoGallery,
  SmartPlanChatModal,
} from "./horizon-components";
import {
  ContentFade,
  FadeInImage,
  HorizonTodaySkeleton,
  InlineUpdating,
} from "./horizon-loading";
import {
  HORIZON_CATEGORIES,
  budgetPresetsFor,
  buildDirectionsTargets,
  dedupePlaceSummary,
  filterHorizonItems,
  formatCheckedTime,
  formatDistance,
  formatHorizonItemShareText,
  resolveCityKey,
  resolveCityLabel,
  resolveMediaUrl,
  type BudgetFilter,
  type GeocodeHit,
  type HiddenHorizonPlace,
  type HidePlaceReason,
  type HorizonCategory,
  type HorizonCity,
  type HorizonEditionResponse,
  type HorizonItem,
  type HorizonNeeds,
  type HorizonWeather,
} from "./horizon-model";
import { HorizonShareSheet } from "./horizon-share-sheet";
import { appLocale, t, type CopyKey } from "./i18n";
import { PressableScale } from "./motion";
import { PlacesPanel } from "./places-panel";
import { useColors } from "./theme";

const DEFAULT_CITY: HorizonCity = {
  cityKey: "amman-jo",
  key: "amman-jo",
  cityEn: "Amman",
  nameEn: "Amman",
  cityAr: "عمّان",
  nameAr: "عمّان",
  countryEn: "Jordan",
  countryAr: "الأردن",
  countryCode: "JO",
  currency: "JOD",
  lat: 31.9539,
  lng: 35.9106,
};

function weatherIcon(condition: HorizonWeather["condition"]): keyof typeof Ionicons.glyphMap {
  switch (condition) {
    case "rain": return "rainy-outline";
    case "storm": return "thunderstorm-outline";
    case "hot": return "sunny";
    case "cold": return "snow-outline";
    case "windy": return "cloudy-outline";
    case "cloudy": return "cloud-outline";
    case "partly_cloudy": return "partly-sunny-outline";
    default: return "sunny-outline";
  }
}

export function HorizonScreen() {
  const colors = useColors();
  const lang = appLocale();

  const [segment, setSegment] = useState<"today" | "places">("today");
  const [cityQuery, setCityQuery] = useState<string>("amman-jo");
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [category, setCategory] = useState<HorizonCategory | "all" | "saved">("all");
  const [budget, setBudget] = useState<BudgetFilter>("any");
  const [personalise, setPersonalise] = useState(true);
  const [needs, setNeeds] = useState<HorizonNeeds>({});
  const [weatherExpanded, setWeatherExpanded] = useState(false);

  const [companyOpen, setCompanyOpen] = useState(false);
  const [littleWinsOpen, setLittleWinsOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [hiddenModalOpen, setHiddenModalOpen] = useState(false);
  const [locationConsentOpen, setLocationConsentOpen] = useState(false);

  const [edition, setEdition] = useState<HorizonEditionResponse | null>(null);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [hiddenPlaces, setHiddenPlaces] = useState<HiddenHorizonPlace[]>([]);
  const [hideTarget, setHideTarget] = useState<HorizonItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");
  const hasEditionRef = useRef(false);
  const loadSeq = useRef(0);

  // Modals
  const [cityModal, setCityModal] = useState(false);
  const [citySearch, setCitySearch] = useState("");
  const [geoHits, setGeoHits] = useState<GeocodeHit[]>([]);
  const [selectedItem, setSelectedItem] = useState<HorizonItem | null>(null);
  const [shareText, setShareText] = useState<string | null>(null);
  const [planOpen, setPlanOpen] = useState(false);

  const loadEdition = useCallback(
    async (opts?: { city?: string; lat?: number; lng?: number; personal?: boolean; nextNeeds?: HorizonNeeds; isRefresh?: boolean }) => {
      const seq = ++loadSeq.current;
      if (opts?.isRefresh) setRefreshing(true);
      else if (hasEditionRef.current) setUpdating(true);
      else setLoading(true);
      setError("");
      try {
        const res = await horizonApi.edition({
          city: opts?.lat !== undefined ? undefined : (opts?.city ?? (coords ? undefined : cityQuery)),
          lat: opts?.lat ?? (opts?.city ? undefined : coords?.lat),
          lng: opts?.lng ?? (opts?.city ? undefined : coords?.lng),
          personalise: opts?.personal ?? personalise,
          needs: opts?.nextNeeds ?? needs,
        });
        if (seq !== loadSeq.current) return;
        hasEditionRef.current = true;
        setEdition(res);
        setSavedIds(new Set(res.savedIds));
        if (Array.isArray(res.hiddenPlaces)) setHiddenPlaces(res.hiddenPlaces);
      } catch {
        if (seq !== loadSeq.current) return;
        if (!hasEditionRef.current) setError(t("horizon.loadFailed"));
      } finally {
        if (seq === loadSeq.current) {
          setLoading(false);
          setRefreshing(false);
          setUpdating(false);
        }
      }
    },
    [cityQuery, coords, personalise, needs],
  );

  useEffect(() => {
    void loadEdition();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentCity = edition?.document.city ?? DEFAULT_CITY;
  const weather = edition?.document.weather ?? null;
  const currency = currentCity.currency || "JOD";
  const budgetPresets = useMemo(() => budgetPresetsFor(currency), [currency]);
  const cityLabel = resolveCityLabel(currentCity, lang, t("horizon.nearYou"));
  const resolvedCityKey = resolveCityKey(currentCity);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (category !== "all") n += 1;
    if (budget !== "any") n += 1;
    if (needs.mood && needs.mood !== "any") n += 1;
    if (needs.social && needs.social !== "any") n += 1;
    if (needs.time && needs.time !== "any") n += 1;
    if (needs.preference && needs.preference !== "any") n += 1;
    return n;
  }, [category, budget, needs]);

  const filteredItems = useMemo(() => {
    if (!edition) return [];
    return filterHorizonItems(edition.document.items, {
      scope: "all",
      category,
      budget,
      savedIds,
    });
  }, [edition, category, budget, savedIds]);

  async function toggleSave(item: HorizonItem) {
    if (!edition) return;
    const isSaved = savedIds.has(item.id);
    const next = new Set(savedIds);
    if (isSaved) next.delete(item.id);
    else next.add(item.id);
    setSavedIds(next);
    try {
      if (isSaved) await horizonApi.unsaveItem(item.id);
      else await horizonApi.saveItem(edition.cityKey, edition.date, item.id);
    } catch {
      setSavedIds(savedIds);
    }
  }

  async function confirmHideItem(reason: HidePlaceReason) {
    const target = hideTarget;
    setHideTarget(null);
    if (!target) return;
    const title = lang === "ar" ? target.ar.title : target.en.title;
    setEdition((prev) =>
      prev
        ? {
            ...prev,
            document: {
              ...prev.document,
              items: prev.document.items.filter((it) => it.id !== target.id),
            },
          }
        : prev,
    );
    if (selectedItem?.id === target.id) setSelectedItem(null);
    try {
      const res = await horizonApi.hidePlace({
        googlePlaceId: target.googlePlaceId,
        placeId: target.placeId,
        id: target.id,
        name: title,
        category: target.category,
        reason,
      });
      setHiddenPlaces((prev) => [res.hidden, ...prev.filter((h) => h.placeKey !== res.hidden.placeKey)]);
    } catch {
      // ignore
    }
  }

  async function handleUnhide(placeKey: string) {
    setHiddenPlaces((prev) => prev.filter((h) => h.placeKey !== placeKey));
    try {
      await horizonApi.unhidePlace(placeKey);
      void loadEdition({ isRefresh: false });
    } catch {
      // ignore
    }
  }

  async function refreshHiddenList() {
    try {
      const res = await horizonApi.listHidden();
      setHiddenPlaces(res.hidden);
    } catch {
      // ignore
    }
  }

  function askLocationForHorizon() {
    // Close city picker modal first so LocationConsentModal is always cleanly on top
    setCityModal(false);
    setTimeout(() => setLocationConsentOpen(true), 80);
  }

  async function executeLocationForHorizon() {
    setLocationConsentOpen(false);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        Alert.alert(t("horizon.locationDenied"));
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const c = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setCoords(c);
      await loadEdition({ lat: c.lat, lng: c.lng });
    } catch {
      Alert.alert(t("horizon.locationDenied"));
    }
  }

  async function searchCityName(text: string) {
    setCitySearch(text);
    if (text.trim().length < 2) { setGeoHits([]); return; }
    try {
      const res = await horizonApi.geocode(text.trim(), lang);
      setGeoHits(res.results);
    } catch {
      setGeoHits([]);
    }
  }

  function openLink(url: string | null) {
    if (!url) return;
    void WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url).catch(() => undefined));
  }

  function dial(phone: string | null) {
    if (!phone) return;
    const cleaned = phone.replace(/[^+\d]/g, "");
    if (!cleaned) return;
    void Linking.openURL(`tel:${cleaned}`).catch(() => undefined);
  }

  function openItemDirections(item: HorizonItem, title: string) {
    if (typeof item.lat === "number" && typeof item.lng === "number" && Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
      const plat = Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "web";
      const { primary, fallback } = buildDirectionsTargets(item.lat, item.lng, title, plat, {
        address: item.address ?? (lang === "ar" ? item.ar.neighborhood : item.en.neighborhood),
        googlePlaceId: item.googlePlaceId,
      });
      void Linking.openURL(primary).catch(() => Linking.openURL(fallback).catch(() => undefined));
      return;
    }
    if (item.mapsUrl) {
      void Linking.openURL(item.mapsUrl).catch(() => undefined);
    }
  }

  const selectedPhotos = useMemo(() => {
    if (!selectedItem) return [];
    if (selectedItem.photos && selectedItem.photos.length > 0) return selectedItem.photos;
    return selectedItem.photoUrl ? [selectedItem.photoUrl] : [];
  }, [selectedItem]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 34, gap: 10 }}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void loadEdition({ isRefresh: true })}
          tintColor={colors.purple}
        />
      }
    >
      {/* Compact Header Toolbar: Location + Weather pill + Filters icon + Plan pill */}
      <View style={styles.compactBar}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t("horizon.changeCity")}
          onPress={() => setCityModal(true)}
          style={[styles.compactPill, { backgroundColor: colors.lilac, flexShrink: 1 }]}
        >
          <Ionicons name="location" size={13} color={colors.purple} />
          <Text numberOfLines={1} style={[styles.compactPillText, { color: colors.purple }]}>{cityLabel}</Text>
          <Ionicons name="chevron-down" size={12} color={colors.purple} />
        </PressableScale>

        {weather ? (
          <PressableScale
            accessibilityRole="button"
            onPress={() => setWeatherExpanded((v) => !v)}
            style={[styles.compactPill, { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: StyleSheet.hairlineWidth }]}
          >
            <Ionicons name={weatherIcon(weather.condition)} size={14} color={colors.purple} />
            <Text style={[styles.compactPillText, { color: colors.ink }]}>{weather.tempC}°</Text>
          </PressableScale>
        ) : null}

        <View style={{ flex: 1 }} />

        {segment === "today" ? (
          <>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={t("horizon.filtersBtn")}
              onPress={() => setFiltersOpen(true)}
              style={[
                styles.compactIconBtn,
                {
                  backgroundColor: activeFilterCount > 0 ? colors.purple : colors.paper,
                  borderColor: activeFilterCount > 0 ? colors.purple : colors.line,
                },
              ]}
            >
              <Ionicons name="options-outline" size={15} color={activeFilterCount > 0 ? "#FFFFFF" : colors.ink} />
              {activeFilterCount > 0 ? (
                <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
              ) : null}
            </PressableScale>

            <PressableScale
              accessibilityRole="button"
              onPress={() => setPlanOpen(true)}
              style={[styles.compactPill, { backgroundColor: colors.purple }]}
            >
              <Ionicons name="sparkles" size={13} color="#FFFFFF" />
              <Text style={[styles.compactPillText, { color: "#FFFFFF" }]}>{t("horizon.planShort")}</Text>
            </PressableScale>
          </>
        ) : null}
      </View>

      {/* Optional expanded compact weather tip (only when user taps the weather pill) */}
      {weather && weatherExpanded ? (
        <View style={[styles.weatherPopover, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Text style={[styles.weatherPopoverText, { color: colors.ink }]}>
            {lang === "ar" ? weather.summaryAr : weather.summaryEn} · {t("horizon.highLow", { high: weather.highC, low: weather.lowC })}
          </Text>
          <Text style={[styles.weatherPopoverSub, { color: colors.muted }]}>
            {lang === "ar" ? weather.tipAr : weather.tipEn}
          </Text>
        </View>
      ) : null}

      {/* Slim Segment Bar (Today | Places) */}
      <View style={[styles.segmentBar, { backgroundColor: colors.lilac }]}>
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: segment === "today" }}
          onPress={() => setSegment("today")}
          style={[styles.segBtn, segment === "today" && { backgroundColor: colors.paper }]}
        >
          <Ionicons name="sparkles" size={14} color={segment === "today" ? colors.purple : colors.muted} />
          <Text style={[styles.segText, { color: segment === "today" ? colors.ink : colors.muted }]}>
            {t("horizon.segmentToday")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: segment === "places" }}
          onPress={() => setSegment("places")}
          style={[styles.segBtn, segment === "places" && { backgroundColor: colors.paper }]}
        >
          <Ionicons name="map-outline" size={14} color={segment === "places" ? colors.purple : colors.muted} />
          <Text style={[styles.segText, { color: segment === "places" ? colors.ink : colors.muted }]}>
            {t("horizon.segmentPlaces")}
          </Text>
        </Pressable>
      </View>

      <View style={segment === "places" ? undefined : { display: "none" }}>
        <PlacesPanel city={currentCity} onPlaceHidden={() => void refreshHiddenList()} />
      </View>

      {segment === "places" ? null : (
        <View style={{ gap: 10 }}>
          {/* Slim Companion Relief Bar */}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable
              onPress={() => setCompanyOpen(true)}
              style={[styles.reliefPill, { backgroundColor: colors.lilac, borderColor: colors.line }]}
            >
              <Ionicons name="heart-outline" size={13} color={colors.purple} />
              <Text style={[styles.reliefText, { color: colors.purple }]}>
                {lang === "ar" ? "رافقيني" : "Sit with me"}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setLittleWinsOpen(true)}
              style={[styles.reliefPill, { backgroundColor: colors.paper, borderColor: colors.line }]}
            >
              <Ionicons name="sparkles-outline" size={13} color={colors.ink} />
              <Text style={[styles.reliefText, { color: colors.ink }]}>
                {lang === "ar" ? "انتصارات صغيرة" : "Little Wins"}
              </Text>
            </Pressable>
          </View>

          <InlineUpdating visible={updating} />

          {loading ? (
            <HorizonTodaySkeleton />
          ) : error ? (
            <PressableScale
              onPress={() => void loadEdition()}
              style={[styles.errorCard, { backgroundColor: colors.paper, borderColor: colors.line }]}
            >
              <Ionicons name="refresh" size={22} color={colors.purple} />
              <Text style={[styles.errorText, { color: colors.ink }]}>{error}</Text>
            </PressableScale>
          ) : (
            <ContentFade key={edition?.cityKey ?? "today"} style={{ gap: 11 }}>
              {filteredItems.length === 0 ? (
                <View style={[styles.emptyCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <Ionicons name="compass-outline" size={28} color={colors.muted} />
                  <Text style={[styles.emptyTitle, { color: colors.ink }]}>{t("horizon.emptyTitle")}</Text>
                  <Text style={[styles.emptyBody, { color: colors.muted }]}>{t("horizon.emptyBody")}</Text>
                  {activeFilterCount > 0 ? (
                    <PressableScale
                      onPress={() => {
                        setCategory("all");
                        setBudget("any");
                        setNeeds({});
                        void loadEdition({ nextNeeds: {} });
                      }}
                      style={[styles.compactPill, { backgroundColor: colors.lilac, marginTop: 4 }]}
                    >
                      <Text style={[styles.compactPillText, { color: colors.purple }]}>{t("horizon.resetFilters")}</Text>
                    </PressableScale>
                  ) : null}
                </View>
              ) : (
                filteredItems.map((item) => {
                  const copy = lang === "ar" ? item.ar : item.en;
                  const isSaved = savedIds.has(item.id);
                  const photoUri = resolveMediaUrl(item.photoUrl, API_URL);
                  const cardSummary = dedupePlaceSummary(copy.summary, copy.neighborhood, item.address);
                  return (
                    <PressableScale
                      key={item.id}
                      onPress={() => setSelectedItem(item)}
                      style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}
                    >
                      {photoUri ? (
                        <FadeInImage uri={photoUri} style={[styles.cardPhoto, { backgroundColor: colors.lilac }]} />
                      ) : null}
                      <View style={styles.cardBody}>
                        <View style={styles.cardMetaRow}>
                          <Text style={[styles.cardEyebrow, { color: colors.purple }]}>
                            {t(`horizon.cat.${item.category}` as CopyKey)} · {t(item.indoor ? "horizon.indoor" : "horizon.outdoor")}
                          </Text>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                            <Pressable accessibilityRole="button" hitSlop={8} accessibilityLabel={t("horizon.hide")} onPress={() => setHideTarget(item)}>
                              <Ionicons name="eye-off-outline" size={16} color={colors.faint} />
                            </Pressable>
                            <Pressable accessibilityRole="button" hitSlop={8} accessibilityLabel={t("horizon.save")} onPress={() => void toggleSave(item)}>
                              <Ionicons name={isSaved ? "bookmark" : "bookmark-outline"} size={17} color={isSaved ? colors.purple : colors.muted} />
                            </Pressable>
                          </View>
                        </View>
                        <Text style={[styles.cardTitle, { color: colors.ink }]} numberOfLines={2}>{copy.title}</Text>
                        <Text style={[styles.cardSub, { color: colors.muted }]} numberOfLines={1}>
                          {copy.neighborhood}
                          {typeof item.distanceMeters === "number" ? ` · ${formatDistance(item.distanceMeters, lang)}` : ""}
                          {typeof item.rating === "number" ? ` · ★ ${item.rating}` : ""}
                          {item.openNow === true ? ` · ${t("places.openNow")}` : ""}
                        </Text>
                        {cardSummary ? (
                          <Text style={[styles.cardDesc, { color: colors.ink }]} numberOfLines={2}>{cardSummary}</Text>
                        ) : null}
                        <View style={styles.cardFooter}>
                          <View style={[styles.costPill, { backgroundColor: colors.lilac }]}>
                            <Ionicons name="wallet-outline" size={12} color={colors.purple} />
                            <Text style={[styles.costPillText, { color: colors.purple }]}>
                              {lang === "ar" ? item.costs.labelAr : item.costs.labelEn}
                            </Text>
                          </View>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                            {(item.mapsUrl || (typeof item.lat === "number" && typeof item.lng === "number")) ? (
                              <Pressable hitSlop={6} onPress={() => openItemDirections(item, copy.title)} style={styles.cardMiniAction}>
                                <Ionicons name="navigate-outline" size={13} color={colors.purple} />
                                <Text style={[styles.cardMiniActionText, { color: colors.purple }]}>{lang === "ar" ? "انطلق" : "Go"}</Text>
                              </Pressable>
                            ) : null}
                            <Pressable
                              hitSlop={6}
                              onPress={() => setShareText(formatHorizonItemShareText(item, lang))}
                              style={styles.cardMiniAction}
                            >
                              <Ionicons name="person-add-outline" size={13} color={colors.muted} />
                              <Text style={[styles.cardMiniActionText, { color: colors.muted }]}>{lang === "ar" ? "دعوة" : "Invite"}</Text>
                            </Pressable>
                          </View>
                        </View>
                      </View>
                    </PressableScale>
                  );
                })
              )}
            </ContentFade>
          )}
        </View>
      )}

      {/* Activity Detail Sheet (BottomSheetModal: full height above tab bar, scrollable photos, Ask Sophia, no duplicate address) */}
      <BottomSheetModal visible={Boolean(selectedItem)} onClose={() => setSelectedItem(null)} maxHeightPct="88%">
        {selectedItem ? (() => {
          const copy = lang === "ar" ? selectedItem.ar : selectedItem.en;
          const c = selectedItem.costs;
          const isSaved = savedIds.has(selectedItem.id);
          const cleanSummary = dedupePlaceSummary(copy.summary, copy.neighborhood, selectedItem.address);
          return (
            <ScrollView
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ gap: 12, paddingBottom: 24 }}
            >
              <PlacePhotoGallery photos={selectedPhotos} />

              <View style={styles.sheetTop}>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={[styles.sheetEyebrow, { color: colors.purple }]}>
                    {t(`horizon.cat.${selectedItem.category}` as CopyKey)} · {t(selectedItem.indoor ? "horizon.indoor" : "horizon.outdoor")}
                  </Text>
                  <Text style={[styles.sheetTitle, { color: colors.ink }]}>{copy.title}</Text>
                  {copy.neighborhood ? (
                    <Text style={[styles.sheetSub, { color: colors.muted }]}>{copy.neighborhood}</Text>
                  ) : null}
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.close")} hitSlop={8} onPress={() => setSelectedItem(null)}>
                  <Ionicons name="close" size={22} color={colors.muted} />
                </Pressable>
              </View>

              {cleanSummary ? (
                <Text style={[styles.sheetBody, { color: colors.ink }]}>{cleanSummary}</Text>
              ) : null}

              {copy.whyToday ? (
                <View style={[styles.whyBox, { backgroundColor: colors.lilac }]}>
                  <Ionicons name="partly-sunny-outline" size={16} color={colors.purple} />
                  <Text style={[styles.whyText, { color: colors.ink }]}>{copy.whyToday}</Text>
                </View>
              ) : null}

              {/* Cost breakdown box */}
              <View style={[styles.costBox, { borderColor: colors.line, backgroundColor: colors.paper }]}>
                <Text style={[styles.costBoxTitle, { color: colors.ink }]}>{t("horizon.costBreakdown")}</Text>
                {c.entry ? (
                  <View style={styles.costLine}>
                    <Text style={[styles.costKey, { color: colors.muted }]}>{t("horizon.costEntry")}</Text>
                    <Text style={[styles.costVal, { color: colors.ink }]}>≈ {c.entry.min}–{c.entry.max} {c.currency}</Text>
                  </View>
                ) : null}
                {c.meal ? (
                  <View style={styles.costLine}>
                    <Text style={[styles.costKey, { color: colors.muted }]}>{t("horizon.costMeal")}</Text>
                    <Text style={[styles.costVal, { color: colors.ink }]}>≈ {c.meal.min}–{c.meal.max} {c.currency}</Text>
                  </View>
                ) : null}
                {c.transport ? (
                  <View style={styles.costLine}>
                    <Text style={[styles.costKey, { color: colors.muted }]}>{t("horizon.costTransport")}</Text>
                    <Text style={[styles.costVal, { color: colors.ink }]}>≈ {c.transport.min}–{c.transport.max} {c.currency}</Text>
                  </View>
                ) : null}
                <View style={[styles.costLine, styles.costTotalLine, { borderTopColor: colors.line }]}>
                  <Text style={[styles.costTotalKey, { color: colors.ink }]}>{t("horizon.costTotal")}</Text>
                  <Text style={[styles.costTotalVal, { color: colors.purple }]}>
                    {lang === "ar" ? c.labelAr : c.labelEn}
                  </Text>
                </View>
                <Text style={[styles.disclaimer, { color: colors.faint }]}>{t("horizon.costDisclaimer")}</Text>
              </View>

              {/* Ask Sophia about this place */}
              <PlaceAskBox
                place={{
                  placeId: selectedItem.placeId ?? selectedItem.id,
                  googlePlaceId: selectedItem.googlePlaceId,
                  name: copy.title,
                  address: selectedItem.address ?? copy.neighborhood,
                  category: selectedItem.category,
                  website: selectedItem.website,
                  mapsUrl: selectedItem.mapsUrl,
                  rating: selectedItem.rating,
                  priceLevel: selectedItem.priceLevel,
                  openingHours: selectedItem.openingHours,
                }}
                cityName={cityLabel}
              />

              {selectedItem.openingHours ? (
                <Text style={[styles.metaLine, { color: colors.muted }]}>
                  {t("horizon.hours")}: {selectedItem.openingHours}
                </Text>
              ) : null}

              <View style={styles.metaFootRow}>
                <Text style={[styles.metaLine, { color: colors.faint }]}>
                  {t("horizon.lastChecked", { time: formatCheckedTime(selectedItem.checkedAt, lang) })}
                </Text>
                {selectedItem.sourceUrl ? (
                  <Pressable onPress={() => openLink(selectedItem.sourceUrl)}>
                    <Text style={[styles.sourceLink, { color: colors.purple }]}>
                      {selectedItem.sourceName ? t("horizon.source", { name: selectedItem.sourceName }) : t("horizon.openSource")}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {/* Action Buttons */}
              <View style={styles.actionsWrap}>
                {selectedItem.phone ? (
                  <PressableScale onPress={() => dial(selectedItem.phone)} style={[styles.actBtn, { backgroundColor: colors.lilac }]}>
                    <Ionicons name="call" size={16} color={colors.purple} />
                    <Text style={[styles.actText, { color: colors.purple }]}>{t("horizon.call")}</Text>
                  </PressableScale>
                ) : null}
                {selectedItem.menuUrl || selectedItem.website ? (
                  <PressableScale onPress={() => openLink(selectedItem.menuUrl ?? selectedItem.website)} style={[styles.actBtn, { backgroundColor: colors.lilac }]}>
                    <Ionicons name="globe-outline" size={16} color={colors.purple} />
                    <Text style={[styles.actText, { color: colors.purple }]}>
                      {t(selectedItem.menuUrl ? "horizon.menu" : "horizon.website")}
                    </Text>
                  </PressableScale>
                ) : null}
                {(selectedItem.mapsUrl || (typeof selectedItem.lat === "number" && typeof selectedItem.lng === "number")) ? (
                  <PressableScale onPress={() => openItemDirections(selectedItem, copy.title)} style={[styles.actBtn, { backgroundColor: colors.purple }]}>
                    <Ionicons name="navigate" size={16} color="#FFFFFF" />
                    <Text style={[styles.actText, { color: "#FFFFFF" }]}>{t("horizon.directions")}</Text>
                  </PressableScale>
                ) : null}
                <PressableScale onPress={() => void toggleSave(selectedItem)} style={[styles.actBtn, { backgroundColor: colors.lilac }]}>
                  <Ionicons name={isSaved ? "bookmark" : "bookmark-outline"} size={16} color={colors.purple} />
                  <Text style={[styles.actText, { color: colors.purple }]}>{t(isSaved ? "horizon.saved" : "horizon.save")}</Text>
                </PressableScale>
                <PressableScale
                  onPress={() => {
                    const msg = formatHorizonItemShareText(selectedItem, lang);
                    setSelectedItem(null);
                    setShareText(msg);
                  }}
                  style={[styles.actBtn, { backgroundColor: colors.greenWash }]}
                >
                  <Ionicons name="share-outline" size={16} color={colors.green} />
                  <Text style={[styles.actText, { color: colors.green }]}>{t("horizon.shareToChat")}</Text>
                </PressableScale>
                <PressableScale
                  onPress={() => setHideTarget(selectedItem)}
                  style={[styles.actBtn, { backgroundColor: colors.paper, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line }]}
                >
                  <Ionicons name="eye-off-outline" size={16} color={colors.muted} />
                  <Text style={[styles.actText, { color: colors.muted }]}>{t("horizon.hide")}</Text>
                </PressableScale>
              </View>
            </ScrollView>
          );
        })() : null}
      </BottomSheetModal>

      {/* Filters & Preferences Bottom Sheet */}
      <BottomSheetModal visible={filtersOpen} onClose={() => setFiltersOpen(false)} maxHeightPct="84%">
        <View style={styles.sheetTop}>
          <Text style={[styles.sheetTitle, { color: colors.ink }]}>{t("horizon.filtersTitle")}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.closeFilters")} hitSlop={8} onPress={() => setFiltersOpen(false)}>
            <Ionicons name="close" size={22} color={colors.muted} />
          </Pressable>
        </View>

        <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingBottom: 16 }}>
          {/* Categories */}
          <View style={{ gap: 6 }}>
            <Text style={[styles.filterSectionTitle, { color: colors.muted }]}>{t("horizon.cat.all")}</Text>
            <View style={styles.filterWrap}>
              {(["all", ...HORIZON_CATEGORIES, "outdoors", "hidden_gem", "saved"] as const).map((cat) => {
                const active = cat === category;
                return (
                  <Pressable
                    key={cat}
                    onPress={() => setCategory(cat)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? colors.purple : colors.paper,
                        borderColor: active ? colors.purple : colors.line,
                      },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: active ? "#FFFFFF" : colors.ink }]}>
                      {t(`horizon.cat.${cat}` as CopyKey)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Budget */}
          <View style={{ gap: 6 }}>
            <Text style={[styles.filterSectionTitle, { color: colors.muted }]}>{t("horizon.budgetAny")}</Text>
            <View style={styles.filterWrap}>
              <Pressable
                onPress={() => setBudget("any")}
                style={[styles.chip, { backgroundColor: budget === "any" ? colors.purple : colors.paper, borderColor: budget === "any" ? colors.purple : colors.line }]}
              >
                <Text style={[styles.chipText, { color: budget === "any" ? "#FFFFFF" : colors.ink }]}>{t("horizon.budgetAny")}</Text>
              </Pressable>
              <Pressable
                onPress={() => setBudget("free")}
                style={[styles.chip, { backgroundColor: budget === "free" ? colors.purple : colors.paper, borderColor: budget === "free" ? colors.purple : colors.line }]}
              >
                <Text style={[styles.chipText, { color: budget === "free" ? "#FFFFFF" : colors.ink }]}>{t("horizon.budgetFree")}</Text>
              </Pressable>
              {budgetPresets.map((amt) => (
                <Pressable
                  key={amt}
                  onPress={() => setBudget(amt)}
                  style={[styles.chip, { backgroundColor: budget === amt ? colors.purple : colors.paper, borderColor: budget === amt ? colors.purple : colors.line }]}
                >
                  <Text style={[styles.chipText, { color: budget === amt ? "#FFFFFF" : colors.ink }]}>
                    {t("horizon.budgetUnder", { amount: amt, currency })}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Mood */}
          <View style={{ gap: 6 }}>
            <Text style={[styles.filterSectionTitle, { color: colors.muted }]}>{t("horizon.needMood")}</Text>
            <View style={styles.filterWrap}>
              {(["any", "calm", "cozy", "lively", "outdoors"] as const).map((m) => {
                const active = (needs.mood ?? "any") === m;
                return (
                  <Pressable
                    key={m}
                    onPress={() => setNeeds((prev) => ({ ...prev, mood: m }))}
                    style={[styles.chip, { backgroundColor: active ? colors.purple : colors.paper, borderColor: active ? colors.purple : colors.line }]}
                  >
                    <Text style={[styles.chipText, { color: active ? "#FFFFFF" : colors.ink }]}>{t(`horizon.need.${m}` as CopyKey)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Social */}
          <View style={{ gap: 6 }}>
            <Text style={[styles.filterSectionTitle, { color: colors.muted }]}>{t("horizon.needSocial")}</Text>
            <View style={styles.filterWrap}>
              {(["any", "solo", "date", "friends", "meet_people"] as const).map((s) => {
                const active = (needs.social ?? "any") === s;
                return (
                  <Pressable
                    key={s}
                    onPress={() => setNeeds((prev) => ({ ...prev, social: s }))}
                    style={[styles.chip, { backgroundColor: active ? colors.purple : colors.paper, borderColor: active ? colors.purple : colors.line }]}
                  >
                    <Text style={[styles.chipText, { color: active ? "#FFFFFF" : colors.ink }]}>{t(`horizon.need.${s}` as CopyKey)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Personalise toggle + Hidden Places button */}
          <View style={{ gap: 8 }}>
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: personalise }}
              onPress={() => setPersonalise((v) => !v)}
              style={[styles.settingRow, { backgroundColor: colors.paper, borderColor: colors.line }]}
            >
              <Ionicons name="heart-outline" size={18} color={colors.purple} />
              <Text style={[styles.settingRowText, { color: colors.ink }]}>{t("horizon.personalise")}</Text>
              <Ionicons name={personalise ? "checkmark-circle" : "ellipse-outline"} size={20} color={personalise ? colors.purple : colors.muted} />
            </Pressable>

            <Pressable
              onPress={() => {
                setFiltersOpen(false);
                void refreshHiddenList();
                setTimeout(() => setHiddenModalOpen(true), 100);
              }}
              style={[styles.settingRow, { backgroundColor: colors.paper, borderColor: colors.line }]}
            >
              <Ionicons name="eye-off-outline" size={18} color={colors.purple} />
              <Text style={[styles.settingRowText, { color: colors.ink }]}>
                {t("horizon.hiddenPlaces")} ({hiddenPlaces.length})
              </Text>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          </View>
        </ScrollView>

        <View style={{ flexDirection: "row", gap: 10 }}>
          <PressableScale
            onPress={() => {
              setCategory("all");
              setBudget("any");
              setNeeds({});
              setFiltersOpen(false);
              void loadEdition({ nextNeeds: {} });
            }}
            style={[styles.sheetFooterBtn, { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1 }]}
          >
            <Text style={[styles.sheetFooterBtnText, { color: colors.ink }]}>{t("horizon.resetFilters")}</Text>
          </PressableScale>
          <PressableScale
            onPress={() => {
              setFiltersOpen(false);
              void loadEdition({ personal: personalise, nextNeeds: needs });
            }}
            style={[styles.sheetFooterBtn, { backgroundColor: colors.purple }]}
          >
            <Text style={[styles.sheetFooterBtnText, { color: "#FFFFFF" }]}>{t("horizon.done")}</Text>
          </PressableScale>
        </View>
      </BottomSheetModal>

      {/* Conversational Smart Day Plan Modal */}
      <SmartPlanChatModal
        visible={planOpen}
        onClose={() => setPlanOpen(false)}
        cityKey={resolvedCityKey}
        coords={coords}
        onSelectStop={(itemId) => {
          const found = edition?.document.items.find((i) => i.id === itemId) ?? null;
          if (found) setSelectedItem(found);
        }}
        onShareText={(txt) => setShareText(txt)}
      />

      {/* City Picker Modal */}
      <BottomSheetModal visible={cityModal} onClose={() => setCityModal(false)} maxHeightPct="80%">
        <View style={styles.sheetTop}>
          <Text style={[styles.sheetTitle, { color: colors.ink }]}>{t("horizon.pickCityTitle")}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t("a11yLaunch.close")} hitSlop={8} onPress={() => setCityModal(false)}>
            <Ionicons name="close" size={22} color={colors.muted} />
          </Pressable>
        </View>

        <PressableScale onPress={askLocationForHorizon} style={[styles.locBtn, { backgroundColor: colors.lilac }]}>
          <Ionicons name="locate" size={17} color={colors.purple} />
          <Text style={[styles.locBtnText, { color: colors.purple }]}>{t("horizon.useMyLocation")}</Text>
        </PressableScale>

        <View style={[styles.citySearchBox, { borderColor: colors.line, backgroundColor: colors.paper }]}>
          <Ionicons name="search" size={16} color={colors.muted} />
          <TextInput
            value={citySearch}
            onChangeText={(val) => void searchCityName(val)}
            placeholder={t("horizon.searchCityPlaceholder")}
            placeholderTextColor={colors.faint}
            style={[styles.citySearchInput, { color: colors.ink }]}
          />
        </View>

        <ScrollView style={{ maxHeight: 280 }} nestedScrollEnabled contentContainerStyle={{ gap: 6, paddingBottom: 12 }}>
          {geoHits.map((hit) => (
            <Pressable
              key={`${hit.lat},${hit.lng}`}
              onPress={() => {
                setCoords({ lat: hit.lat, lng: hit.lng });
                setCityQuery(hit.label);
                setCityModal(false);
                setCitySearch("");
                setGeoHits([]);
                void loadEdition({ city: hit.label, lat: hit.lat, lng: hit.lng });
              }}
              style={[styles.cityRow, { borderColor: colors.line }]}
            >
              <Ionicons name="location-outline" size={16} color={colors.purple} />
              <Text numberOfLines={1} style={[styles.cityRowText, { color: colors.ink }]}>{hit.label}</Text>
            </Pressable>
          ))}
          {(edition?.cities ?? [DEFAULT_CITY]).map((c) => {
            const cKey = resolveCityKey(c);
            const cName = resolveCityLabel(c, lang);
            return (
              <Pressable
                key={cKey}
                onPress={() => {
                  setCoords(null);
                  setCityQuery(cKey);
                  setCityModal(false);
                  void loadEdition({ city: cKey });
                }}
                style={[styles.cityRow, { borderColor: colors.line }]}
              >
                <Ionicons name="business-outline" size={16} color={colors.muted} />
                <Text style={[styles.cityRowText, { color: colors.ink }]}>{cName}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </BottomSheetModal>

      <LocationConsentModal
        visible={locationConsentOpen}
        onCancel={() => setLocationConsentOpen(false)}
        onAllow={() => void executeLocationForHorizon()}
      />

      <HidePlaceModal
        visible={Boolean(hideTarget)}
        placeName={hideTarget ? (lang === "ar" ? hideTarget.ar.title : hideTarget.en.title) : ""}
        onClose={() => setHideTarget(null)}
        onConfirm={(reason) => void confirmHideItem(reason)}
      />

      <HiddenPlacesModal
        visible={hiddenModalOpen}
        hiddenPlaces={hiddenPlaces}
        onClose={() => setHiddenModalOpen(false)}
        onUnhide={(pk) => void handleUnhide(pk)}
      />

      <HorizonShareSheet text={shareText} onClose={() => setShareText(null)} />
      <CompanyModeModal visible={companyOpen} onClose={() => setCompanyOpen(false)} />
      <LittleWinsModal visible={littleWinsOpen} userId="me" onClose={() => setLittleWinsOpen(false)} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  compactBar: { flexDirection: "row", alignItems: "center", gap: 7 },
  compactPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
  },
  compactPillText: { fontSize: 12.5, fontWeight: "700", maxWidth: 130 },
  compactIconBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 10,
    height: 32,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  filterBadgeText: { color: "#FFFFFF", fontSize: 11, fontWeight: "800" },
  weatherPopover: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 2,
  },
  weatherPopoverText: { fontSize: 12.5, fontWeight: "700" },
  weatherPopoverSub: { fontSize: 12, lineHeight: 17 },
  segmentBar: { flexDirection: "row", borderRadius: 14, padding: 3, gap: 3 },
  segBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 7,
    borderRadius: 11,
  },
  segText: { fontSize: 13, fontWeight: "700" },
  reliefPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  reliefText: { fontSize: 12.5, fontWeight: "700" },
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  cardPhoto: { width: "100%", height: 156 },
  cardBody: { padding: 13, gap: 5 },
  cardMetaRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardEyebrow: { fontSize: 10.5, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.8 },
  cardTitle: { fontFamily: "Georgia", fontSize: 18, lineHeight: 23 },
  cardSub: { fontSize: 12.5 },
  cardDesc: { fontSize: 13, lineHeight: 18.5 },
  cardFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 4, gap: 8 },
  costPill: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999 },
  costPillText: { fontSize: 11.5, fontWeight: "700" },
  cardMiniAction: { flexDirection: "row", alignItems: "center", gap: 3 },
  cardMiniActionText: { fontSize: 12, fontWeight: "700" },
  emptyCard: { alignItems: "center", gap: 8, padding: 24, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
  emptyTitle: { fontSize: 15, fontWeight: "700" },
  emptyBody: { fontSize: 13, textAlign: "center", lineHeight: 19 },
  errorCard: { alignItems: "center", gap: 10, padding: 24, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
  errorText: { fontSize: 14, fontWeight: "600", textAlign: "center" },
  sheetTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  sheetEyebrow: { fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1 },
  sheetTitle: { fontFamily: "Georgia", fontSize: 21, lineHeight: 27 },
  sheetSub: { fontSize: 13 },
  sheetBody: { fontSize: 14, lineHeight: 21 },
  whyBox: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 12, borderRadius: 14 },
  whyText: { flex: 1, fontSize: 13, lineHeight: 19 },
  costBox: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 13, gap: 7 },
  costBoxTitle: { fontSize: 13.5, fontWeight: "700" },
  costLine: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  costKey: { fontSize: 13 },
  costVal: { fontSize: 13, fontWeight: "600" },
  costTotalLine: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, marginTop: 2 },
  costTotalKey: { fontSize: 13.5, fontWeight: "700" },
  costTotalVal: { fontSize: 14, fontWeight: "800" },
  disclaimer: { fontSize: 11, lineHeight: 15, marginTop: 2 },
  metaLine: { fontSize: 12 },
  metaFootRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  sourceLink: { fontSize: 12, fontWeight: "700" },
  actionsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  actBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 13, paddingVertical: 10, borderRadius: 14 },
  actText: { fontSize: 13, fontWeight: "700" },
  filterSectionTitle: { fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6 },
  filterWrap: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth },
  chipText: { fontSize: 12.5, fontWeight: "700" },
  settingRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 13, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  settingRowText: { flex: 1, fontSize: 14, fontWeight: "600" },
  sheetFooterBtn: { flex: 1, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  sheetFooterBtnText: { fontSize: 14, fontWeight: "700" },
  locBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 44, borderRadius: 14 },
  locBtnText: { fontSize: 14, fontWeight: "700" },
  citySearchBox: { flexDirection: "row", alignItems: "center", gap: 8, height: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12 },
  citySearchInput: { flex: 1, fontSize: 14 },
  cityRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, paddingHorizontal: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  cityRowText: { flex: 1, fontSize: 14, fontWeight: "600" },
});
