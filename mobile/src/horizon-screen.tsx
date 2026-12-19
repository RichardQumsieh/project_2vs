import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { API_URL } from "./api";
import { horizonApi } from "./horizon-api";
import {
  HORIZON_CATEGORIES,
  budgetPresetsFor,
  buildDirectionsTargets,
  resolveMediaUrl,
  filterHorizonItems,
  formatCheckedTime,
  formatDistance,
  formatHorizonItemShareText,
  type BudgetFilter,
  type GeocodeHit,
  type HorizonCategory,
  type HorizonCity,
  type HorizonEditionResponse,
  type HorizonItem,
  type HorizonNeeds,
  type HorizonScope,
  type HorizonWeather,
  type SmartPlanResult,
} from "./horizon-model";
import { HorizonShareSheet } from "./horizon-share-sheet";
import { appLocale, dirIcon, t, type CopyKey } from "./i18n";
import { PressableScale } from "./motion";
import {
  ContentFade,
  FadeInImage,
  HorizonTodaySkeleton,
  InlineUpdating,
  PlanSkeleton,
} from "./horizon-loading";
import { PlacesPanel } from "./places-panel";
import { CompanyModeModal, LittleWinsModal } from "./companion-modal";
import { useColors } from "./theme";

const DEFAULT_CITY: HorizonCity = {
  cityKey: "amman,jo",
  cityEn: "Amman",
  cityAr: "عمّان",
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
  const insets = useSafeAreaInsets();
  const lang = appLocale();

  const [segment, setSegment] = useState<"today" | "places">("today");
  const [cityQuery, setCityQuery] = useState<string>("Amman,JO");
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [scope, setScope] = useState<HorizonScope>("city");
  const [category, setCategory] = useState<HorizonCategory | "all" | "saved">("all");
  const [budget, setBudget] = useState<BudgetFilter>("any");
  const [personalise, setPersonalise] = useState(true);
  const [needs, setNeeds] = useState<HorizonNeeds>({});
  const [companyOpen, setCompanyOpen] = useState(false);
  const [littleWinsOpen, setLittleWinsOpen] = useState(false);

  const [edition, setEdition] = useState<HorizonEditionResponse | null>(null);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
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

  // Smart Plan
  const [planOpen, setPlanOpen] = useState(false);
  const [planBudget, setPlanBudget] = useState<number | null>(25);
  const [planScope, setPlanScope] = useState<"all" | "city" | "country">("city");
  const [planBusy, setPlanBusy] = useState(false);
  const [planResult, setPlanResult] = useState<SmartPlanResult | null>(null);

  const loadEdition = useCallback(
    async (opts?: { city?: string; lat?: number; lng?: number; personal?: boolean; nextNeeds?: HorizonNeeds; isRefresh?: boolean }) => {
      const seq = ++loadSeq.current;
      // Keep the current edition on screen while refreshing or switching city; skeleton only on first load.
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
        });
        if (seq !== loadSeq.current) return;
        hasEditionRef.current = true;
        setEdition(res);
        setSavedIds(new Set(res.savedIds));
      } catch {
        if (seq !== loadSeq.current) return;
        // Keep showing the previous edition if a refresh/city switch fails.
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
  const currency = currentCity.currency;
  const budgetPresets = useMemo(() => budgetPresetsFor(currency), [currency]);

  const filteredItems = useMemo(() => {
    if (!edition) return [];
    return filterHorizonItems(edition.document.items, {
      scope,
      category,
      budget,
      savedIds,
    });
  }, [edition, scope, category, budget, savedIds]);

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

  function askLocationForHorizon() {
    Alert.alert(t("horizon.locationConsentTitle"), t("horizon.locationConsentBody"), [
      { text: t("horizon.close"), style: "cancel" },
      {
        text: t("horizon.locationAllow"),
        onPress: () => {
          void (async () => {
            try {
              const perm = await Location.requestForegroundPermissionsAsync();
              if (perm.status !== "granted") {
                Alert.alert(t("horizon.locationDenied"));
                return;
              }
              const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
              const c = { lat: pos.coords.latitude, lng: pos.coords.longitude };
              setCoords(c);
              setCityModal(false);
              await loadEdition({ lat: c.lat, lng: c.lng });
            } catch {
              Alert.alert(t("horizon.locationDenied"));
            }
          })();
        },
      },
    ]);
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

  async function buildDayPlan(targetBudget: number | null = planBudget, targetScope: "all" | "city" | "country" = planScope) {
    setPlanBusy(true);
    try {
      const res = await horizonApi.smartPlan({
        city: coords ? undefined : currentCity.cityKey,
        lat: coords?.lat,
        lng: coords?.lng,
        budget: targetBudget,
        scope: targetScope,
        personalise,
      });
      setPlanResult(res);
    } catch {
      setPlanResult(null);
    } finally {
      setPlanBusy(false);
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
      const { primary, fallback } = buildDirectionsTargets(item.lat, item.lng, title, plat, { address: item.address ?? (lang === "ar" ? item.ar.neighborhood : item.en.neighborhood), googlePlaceId: item.googlePlaceId });
      void Linking.openURL(primary).catch(() => Linking.openURL(fallback).catch(() => undefined));
      return;
    }
    if (item.mapsUrl) {
      void Linking.openURL(item.mapsUrl).catch(() => undefined);
    }
  }

  const cityLabel = lang === "ar" ? currentCity.cityAr : currentCity.cityEn;
  const countryLabel = lang === "ar" ? currentCity.countryAr : currentCity.countryEn;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 14, paddingBottom: 34 }}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void loadEdition({ isRefresh: true })}
          tintColor={colors.purple}
        />
      }
    >
      {/* Header + Top Segment (Today | Places) */}
      <View style={styles.topHeader}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.pageTitle, { color: colors.ink }]}>{t("horizon.title")}</Text>
          <Text style={[styles.pageSub, { color: colors.muted }]}>{t("horizon.subtitle")}</Text>
        </View>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t("horizon.changeCity")}
          onPress={() => setCityModal(true)}
          style={[styles.cityPill, { backgroundColor: colors.lilac }]}
        >
          <Ionicons name="location" size={14} color={colors.purple} />
          <Text numberOfLines={1} style={[styles.cityPillText, { color: colors.purple }]}>{cityLabel}</Text>
          <Ionicons name="chevron-down" size={14} color={colors.purple} />
        </PressableScale>
      </View>

      <View style={[styles.segmentBar, { backgroundColor: colors.lilac }]}>
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: segment === "today" }}
          onPress={() => setSegment("today")}
          style={[styles.segBtn, segment === "today" && { backgroundColor: colors.paper }]}
        >
          <Ionicons name="sparkles" size={15} color={segment === "today" ? colors.purple : colors.muted} />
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
          <Ionicons name="map-outline" size={15} color={segment === "places" ? colors.purple : colors.muted} />
          <Text style={[styles.segText, { color: segment === "places" ? colors.ink : colors.muted }]}>
            {t("horizon.segmentPlaces")}
          </Text>
        </Pressable>
      </View>

      <View style={segment === "places" ? undefined : { display: "none" }}>
        <PlacesPanel city={currentCity} />
      </View>
      {segment === "places" ? null : (
        <View style={{ gap: 14 }}>
          {/* Scope switcher (City / Country) + Optional Personalise toggle */}
          <View style={styles.scopeRow}>
            <View style={[styles.scopeGroup, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Pressable
                onPress={() => setScope("city")}
                style={[styles.scopeBtn, scope === "city" && { backgroundColor: colors.purple }]}
              >
                <Text style={[styles.scopeText, { color: scope === "city" ? "#FFFFFF" : colors.muted }]}>
                  {t("horizon.scopeCity", { city: cityLabel })}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setScope("country")}
                style={[styles.scopeBtn, scope === "country" && { backgroundColor: colors.purple }]}
              >
                <Text style={[styles.scopeText, { color: scope === "country" ? "#FFFFFF" : colors.muted }]}>
                  {t("horizon.scopeCountry", { country: countryLabel })}
                </Text>
              </Pressable>
            </View>
            <PressableScale
              accessibilityRole="switch"
              accessibilityState={{ checked: personalise }}
              onPress={() => {
                const next = !personalise;
                setPersonalise(next);
                void loadEdition({ personal: next });
              }}
              style={[
                styles.personalChip,
                {
                  backgroundColor: personalise ? colors.purple : colors.paper,
                  borderColor: personalise ? colors.purple : colors.line,
                },
              ]}
            >
              <Ionicons name="heart-outline" size={13} color={personalise ? "#FFFFFF" : colors.purple} />
              <Text style={[styles.personalText, { color: personalise ? "#FFFFFF" : colors.ink }]}>
                {t("horizon.personalise")}
              </Text>
            </PressableScale>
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
            <ContentFade key={edition?.cityKey ?? "today"} style={{ gap: 14 }}>
              {/* Weather Strip */}
              {weather ? (
                <Animated.View entering={FadeIn.duration(260)} style={[styles.weatherCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <View style={styles.weatherTop}>
                    <View style={[styles.weatherIconBox, { backgroundColor: colors.lilac }]}>
                      <Ionicons name={weatherIcon(weather.condition)} size={26} color={colors.purple} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={styles.weatherTempRow}>
                        <Text style={[styles.tempBig, { color: colors.ink }]}>{weather.tempC}°</Text>
                        <Text style={[styles.weatherSummary, { color: colors.ink }]}>
                          {lang === "ar" ? weather.summaryAr : weather.summaryEn}
                        </Text>
                      </View>
                      <Text style={[styles.weatherMeta, { color: colors.muted }]}>
                        {t("horizon.feelsLike", { temp: weather.feelsLikeC })} · {t("horizon.highLow", { high: weather.highC, low: weather.lowC })}
                      </Text>
                    </View>
                    <View style={[styles.recPill, { backgroundColor: weather.recommendation === "indoor" ? colors.amberWash : colors.greenWash }]}>
                      <Text style={[styles.recText, { color: weather.recommendation === "indoor" ? colors.amber : colors.green }]}>
                        {t(
                          weather.recommendation === "indoor"
                            ? "horizon.weatherIndoor"
                            : weather.recommendation === "outdoor"
                              ? "horizon.weatherOutdoor"
                              : "horizon.weatherMixed",
                        )}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.weatherTip, { color: colors.muted }]}>
                    {lang === "ar" ? weather.tipAr : weather.tipEn}
                  </Text>
                  <Text style={[styles.bestTimeText, { color: colors.purple }]}>
                    {t("horizon.bestTime", { time: t(`horizon.time.${weather.bestTimeOfDay}` as CopyKey) })}
                  </Text>
                </Animated.View>
              ) : null}

              {/* Smart Plan CTA Banner */}
              <PressableScale
                accessibilityRole="button"
                onPress={() => {
                  setPlanBudget(budgetPresets[1] ?? 25);
                  setPlanScope(scope);
                  setPlanOpen(true);
                  void buildDayPlan(budgetPresets[1] ?? 25, scope);
                }}
                style={[styles.planBanner, { backgroundColor: colors.purple }]}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={styles.planBannerTitle}>{t("horizon.smartPlanTitle")}</Text>
                  <Text style={styles.planBannerSub}>{t("horizon.smartPlanSubtitle")}</Text>
                </View>
                <View style={styles.planBannerPill}>
                  <Text style={[styles.planBannerBtnText, { color: colors.purple }]}>{t("horizon.smartPlanButton")}</Text>
                  <Ionicons name={dirIcon("arrow-forward")} size={14} color={colors.purple} />
                </View>
              </PressableScale>

              {/* Category Chips */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                {(["all", ...HORIZON_CATEGORIES, "saved"] as const).map((cat) => {
                  const active = cat === category;
                  return (
                    <PressableScale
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
                    </PressableScale>
                  );
                })}
              </ScrollView>

              {/* Budget Filter Chips */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                <Pressable
                  onPress={() => setBudget("any")}
                  style={[styles.budgetChip, { backgroundColor: budget === "any" ? colors.lilac : colors.paper, borderColor: colors.line }]}
                >
                  <Text style={[styles.budgetText, { color: budget === "any" ? colors.purple : colors.muted }]}>
                    {t("horizon.budgetAny")}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setBudget("free")}
                  style={[styles.budgetChip, { backgroundColor: budget === "free" ? colors.greenWash : colors.paper, borderColor: colors.line }]}
                >
                  <Text style={[styles.budgetText, { color: budget === "free" ? colors.green : colors.muted }]}>
                    {t("horizon.budgetFree")}
                  </Text>
                </Pressable>
                {budgetPresets.map((amt) => (
                  <Pressable
                    key={amt}
                    onPress={() => setBudget(amt)}
                    style={[styles.budgetChip, { backgroundColor: budget === amt ? colors.lilac : colors.paper, borderColor: colors.line }]}
                  >
                    <Text style={[styles.budgetText, { color: budget === amt ? colors.purple : colors.muted }]}>
                      {t("horizon.budgetUnder", { amount: amt, currency })}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>

              {/* Companion Relief Bar: Sit with me + Little Wins */}
              <View style={{ flexDirection: "row", gap: 8, marginTop: 2 }}>
                <Pressable
                  onPress={() => setCompanyOpen(true)}
                  style={[styles.budgetChip, { flex: 1, justifyContent: "center", flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: colors.lilac, borderColor: colors.line, paddingVertical: 9 }]}
                >
                  <Ionicons name="heart-outline" size={14} color={colors.purple} />
                  <Text style={[styles.budgetText, { color: colors.purple, fontWeight: "700" }]}>
                    {lang === "ar" ? "اجلسي معي · رفقة" : "Sit with me"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setLittleWinsOpen(true)}
                  style={[styles.budgetChip, { flex: 1, justifyContent: "center", flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: colors.paper, borderColor: colors.line, paddingVertical: 9 }]}
                >
                  <Ionicons name="sparkles-outline" size={14} color={colors.purple} />
                  <Text style={[styles.budgetText, { color: colors.ink, fontWeight: "600" }]}>
                    {lang === "ar" ? "إنجازات صغيرة" : "Little Wins"}
                  </Text>
                </Pressable>
              </View>

              {/* 5 CX Needs quick filter row */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
                {([
                  { key: "mood", value: "calm", labelEn: "Calm", labelAr: "هادئ" },
                  { key: "mood", value: "cozy", labelEn: "Cozy", labelAr: "دافئ" },
                  { key: "mood", value: "lively", labelEn: "Lively", labelAr: "حيوي" },
                  { key: "mood", value: "outdoors", labelEn: "Outdoors", labelAr: "خارجي" },
                  { key: "social", value: "solo", labelEn: "Solo", labelAr: "بمفردي" },
                  { key: "social", value: "friends", labelEn: "With friends", labelAr: "مع أصدقاء" },
                  { key: "social", value: "date", labelEn: "Date", labelAr: "موعد" },
                  { key: "time", value: "quick", labelEn: "Quick & close", labelAr: "قريب وسريع" },
                  { key: "budget", value: "budget", labelEn: "Budget-friendly", labelAr: "اقتصادي" },
                  { key: "preference", value: "quiet_wifi", labelEn: "Quiet Wi-Fi", labelAr: "واي فاي هادئ" },
                  { key: "preference", value: "halal", labelEn: "Halal", labelAr: "حلال" },
                  { key: "preference", value: "vegetarian", labelEn: "Vegetarian", labelAr: "نباتي" },
                ] as const).map((chip) => {
                  const active = needs[chip.key] === chip.value;
                  return (
                    <Pressable
                      key={`${chip.key}:${chip.value}`}
                      onPress={() => {
                        const nextNeeds: HorizonNeeds = {
                          ...needs,
                          [chip.key]: active ? "any" : chip.value,
                        };
                        setNeeds(nextNeeds);
                        void loadEdition({ nextNeeds });
                      }}
                      style={[
                        styles.budgetChip,
                        {
                          backgroundColor: active ? colors.purple : colors.paper,
                          borderColor: active ? colors.purple : colors.line,
                        },
                      ]}
                    >
                      <Text style={[styles.budgetText, { color: active ? "#FFFFFF" : colors.muted }]}>
                        {lang === "ar" ? chip.labelAr : chip.labelEn}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Feed Cards */}
              {filteredItems.length === 0 ? (
                <View style={[styles.emptyCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <Ionicons name="compass-outline" size={28} color={colors.faint} />
                  <Text style={[styles.emptyTitle, { color: colors.ink }]}>{t("horizon.emptyTitle")}</Text>
                  <Text style={[styles.emptyBody, { color: colors.muted }]}>{t("horizon.emptyBody")}</Text>
                </View>
              ) : (
                filteredItems.map((item, idx) => {
                  const copy = lang === "ar" ? item.ar : item.en;
                  const costLabel = lang === "ar" ? item.costs.labelAr : item.costs.labelEn;
                  const isSaved = savedIds.has(item.id);
                  const isHero = idx === 0;
                  const photoUri = resolveMediaUrl(item.photoUrl, API_URL);
                  return (
                    <PressableScale
                      key={item.id}
                      accessibilityRole="button"
                      onPress={() => setSelectedItem(item)}
                      style={[
                        styles.feedCard,
                        isHero && styles.heroCard,
                        { backgroundColor: colors.paper, borderColor: isHero ? colors.purple : colors.line },
                      ]}
                    >
                      {photoUri ? (
                        <FadeInImage
                          uri={photoUri}
                          style={[isHero ? styles.heroPhoto : styles.cardPhoto, { backgroundColor: colors.lilac }]}
                        />
                      ) : null}
                      <View style={styles.cardHeader}>
                        <View style={styles.badgesWrap}>
                          <View style={[styles.badge, { backgroundColor: colors.lilac }]}>
                            <Text style={[styles.badgeText, { color: colors.purple }]}>
                              {t(`horizon.cat.${item.category}` as CopyKey)}
                            </Text>
                          </View>
                          <View style={[styles.badge, { backgroundColor: item.indoor ? colors.amberWash : colors.greenWash }]}>
                            <Text style={[styles.badgeText, { color: item.indoor ? colors.amber : colors.green }]}>
                              {t(item.indoor ? "horizon.indoor" : "horizon.outdoor")}
                            </Text>
                          </View>
                          {item.personalMatch ? (
                            <View style={[styles.badge, { backgroundColor: colors.greenWash }]}>
                              <Text style={[styles.badgeText, { color: colors.green }]}>
                                {t("horizon.personalMatch", { interest: item.personalMatch })}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <Pressable hitSlop={8} onPress={() => void toggleSave(item)}>
                          <Ionicons
                            name={isSaved ? "bookmark" : "bookmark-outline"}
                            size={19}
                            color={isSaved ? colors.purple : colors.muted}
                          />
                        </Pressable>
                      </View>

                      <Text style={[isHero ? styles.heroTitle : styles.cardTitle, { color: colors.ink }]}>
                        {copy.title}
                      </Text>
                      <Text style={[styles.cardNeighborhood, { color: colors.muted }]}>
                        {[
                          copy.neighborhood,
                          item.distanceMeters != null ? formatDistance(item.distanceMeters, lang) : null,
                          item.rating != null ? `★ ${item.rating.toFixed(1)}` : null,
                          item.openNow === true ? (lang === "ar" ? "مفتوح الآن" : "Open now") : null,
                        ].filter(Boolean).join(" · ")}
                      </Text>
                      <Text numberOfLines={isHero ? 3 : 2} style={[styles.cardSummary, { color: colors.ink }]}>
                        {copy.summary}
                      </Text>
                      {item.whyForYou ? (
                        <Text numberOfLines={2} style={[styles.cardNeighborhood, { color: colors.purple, marginTop: 2 }]}>
                          {lang === "ar" ? item.whyForYou.ar : item.whyForYou.en}
                        </Text>
                      ) : null}
                      {item.firstStep ? (
                        <Text numberOfLines={1} style={[styles.cardNeighborhood, { color: colors.muted, marginTop: 2 }]}>
                          → {lang === "ar" ? item.firstStep.ar : item.firstStep.en}
                        </Text>
                      ) : null}

                      <View style={styles.cardFooter}>
                        <View style={[styles.costPill, { backgroundColor: item.costs.isFree ? colors.greenWash : colors.lilac }]}>
                          <Ionicons name="wallet-outline" size={13} color={item.costs.isFree ? colors.green : colors.purple} />
                          <Text style={[styles.costText, { color: item.costs.isFree ? colors.green : colors.purple }]}>
                            {costLabel}
                          </Text>
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                          {item.lat != null && item.lng != null ? (
                            <Pressable hitSlop={8} onPress={() => void openItemDirections(item, copy.title)} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                              <Ionicons name="navigate-outline" size={14} color={colors.purple} />
                              <Text style={[styles.costText, { color: colors.purple }]}>{lang === "ar" ? "اتجاهات" : "Go"}</Text>
                            </Pressable>
                          ) : null}
                          <Pressable hitSlop={8} onPress={() => setShareText(formatHorizonItemShareText(item, lang))} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                            <Ionicons name="person-add-outline" size={14} color={colors.muted} />
                            <Text style={[styles.checkedText, { color: colors.muted }]}>{lang === "ar" ? "دعوة" : "Invite"}</Text>
                          </Pressable>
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

      {/* Activity Detail Sheet */}
      <Modal visible={Boolean(selectedItem)} transparent animationType="fade" onRequestClose={() => setSelectedItem(null)}>
        <Pressable style={[styles.backdrop, { backgroundColor: colors.scrim }]} onPress={() => setSelectedItem(null)}>
          {selectedItem ? (() => {
            const copy = lang === "ar" ? selectedItem.ar : selectedItem.en;
            const c = selectedItem.costs;
            const isSaved = savedIds.has(selectedItem.id);
            return (
              <Pressable
                style={[
                  styles.sheet,
                  { backgroundColor: colors.paper, borderColor: colors.line, paddingBottom: Math.max(insets.bottom, 16) + 12 },
                ]}
                onPress={() => undefined}
              >
                <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
                  {resolveMediaUrl(selectedItem.photoUrl, API_URL) ? (
                    <FadeInImage
                      uri={resolveMediaUrl(selectedItem.photoUrl, API_URL)!}
                      style={[styles.detailPhoto, { backgroundColor: colors.lilac }]}
                    />
                  ) : null}
                  <View style={styles.sheetTop}>
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={[styles.sheetEyebrow, { color: colors.purple }]}>
                        {t(`horizon.cat.${selectedItem.category}` as CopyKey)} · {t(selectedItem.indoor ? "horizon.indoor" : "horizon.outdoor")}
                      </Text>
                      <Text style={[styles.sheetTitle, { color: colors.ink }]}>{copy.title}</Text>
                      <Text style={[styles.sheetSub, { color: colors.muted }]}>{copy.neighborhood}</Text>
                    </View>
                    <Pressable hitSlop={8} onPress={() => setSelectedItem(null)}>
                      <Ionicons name="close" size={22} color={colors.muted} />
                    </Pressable>
                  </View>

                  <Text style={[styles.sheetBody, { color: colors.ink }]}>{copy.summary}</Text>
                  <View style={[styles.whyBox, { backgroundColor: colors.lilac }]}>
                    <Ionicons name="partly-sunny-outline" size={16} color={colors.purple} />
                    <Text style={[styles.whyText, { color: colors.ink }]}>{copy.whyToday}</Text>
                  </View>

                  {/* Cost breakdown box */}
                  <View style={[styles.costBox, { borderColor: colors.line }]}>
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
                  </View>
                </ScrollView>
              </Pressable>
            );
          })() : null}
        </Pressable>
      </Modal>

      {/* Smart Plan Modal */}
      <Modal visible={planOpen} transparent animationType="fade" onRequestClose={() => setPlanOpen(false)}>
        <Pressable style={[styles.backdrop, { backgroundColor: colors.scrim }]} onPress={() => setPlanOpen(false)}>
          <Pressable
            style={[
              styles.sheet,
              { backgroundColor: colors.paper, borderColor: colors.line, paddingBottom: Math.max(insets.bottom, 16) + 12 },
            ]}
            onPress={() => undefined}
          >
            <View style={styles.sheetTop}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.sheetTitle, { color: colors.ink }]}>{t("horizon.smartPlanTitle")}</Text>
                <Text style={[styles.sheetSub, { color: colors.muted }]}>
                  {t("horizon.smartPlanBudgetLabel", { currency })}
                </Text>
              </View>
              <Pressable hitSlop={8} onPress={() => setPlanOpen(false)}>
                <Ionicons name="close" size={22} color={colors.muted} />
              </Pressable>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
              {[null, ...budgetPresets].map((val) => {
                const active = planBudget === val;
                return (
                  <PressableScale
                    key={String(val)}
                    onPress={() => { setPlanBudget(val); void buildDayPlan(val, planScope); }}
                    style={[styles.chip, { backgroundColor: active ? colors.purple : colors.lilac, borderColor: active ? colors.purple : colors.line }]}
                  >
                    <Text style={[styles.chipText, { color: active ? "#FFFFFF" : colors.purple }]}>
                      {val === null ? t("horizon.budgetAny") : t("horizon.budgetUnder", { amount: val, currency })}
                    </Text>
                  </PressableScale>
                );
              })}
            </ScrollView>

            {planBusy ? (
              <View style={{ paddingVertical: 6, gap: 10 }}>
                <PlanSkeleton />
                <Text style={{ color: colors.muted, fontSize: 13, textAlign: "center" }}>{t("horizon.smartPlanBuilding")}</Text>
              </View>
            ) : !planResult || planResult.stops.length === 0 ? (
              <Text style={[styles.emptyBody, { color: colors.muted, paddingVertical: 20 }]}>{t("horizon.smartPlanEmpty")}</Text>
            ) : (
              <ScrollView style={{ maxHeight: 340 }} contentContainerStyle={{ gap: 10 }}>
                {planResult.stops.map((stop) => {
                  const c = lang === "ar" ? stop.item.ar : stop.item.en;
                  return (
                    <View key={stop.slot} style={[styles.planStop, { borderColor: colors.line }]}>
                      <Text style={[styles.slotLabel, { color: colors.purple }]}>
                        {lang === "ar" ? stop.slotLabelAr : stop.slotLabelEn}
                      </Text>
                      <Text style={[styles.planStopTitle, { color: colors.ink }]}>{c.title}</Text>
                      <Text style={[styles.planStopMeta, { color: colors.muted }]}>
                        {c.neighborhood} · {lang === "ar" ? stop.item.costs.labelAr : stop.item.costs.labelEn}
                      </Text>
                    </View>
                  );
                })}
                <View style={[styles.planTotalBox, { backgroundColor: colors.lilac }]}>
                  <Text style={[styles.costTotalKey, { color: colors.ink }]}>{t("horizon.costTotal")}</Text>
                  <Text style={[styles.costTotalVal, { color: colors.purple }]}>
                    {lang === "ar" ? planResult.totalLabelAr : planResult.totalLabelEn}
                  </Text>
                </View>
                <PressableScale
                  onPress={() => {
                    const txt = lang === "ar" ? planResult.shareTextAr : planResult.shareTextEn;
                    setPlanOpen(false);
                    setShareText(txt);
                  }}
                  style={[styles.sharePlanBtn, { backgroundColor: colors.purple }]}
                >
                  <Ionicons name="share-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.sharePlanText}>{t("horizon.smartPlanShare")}</Text>
                </PressableScale>
              </ScrollView>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {/* City Picker Modal */}
      <Modal visible={cityModal} transparent animationType="fade" onRequestClose={() => setCityModal(false)}>
        <Pressable style={[styles.backdrop, { backgroundColor: colors.scrim }]} onPress={() => setCityModal(false)}>
          <Pressable
            style={[
              styles.sheet,
              { backgroundColor: colors.paper, borderColor: colors.line, paddingBottom: Math.max(insets.bottom, 16) + 12 },
            ]}
            onPress={() => undefined}
          >
            <View style={styles.sheetTop}>
              <Text style={[styles.sheetTitle, { color: colors.ink }]}>{t("horizon.pickCityTitle")}</Text>
              <Pressable hitSlop={8} onPress={() => setCityModal(false)}>
                <Ionicons name="close" size={22} color={colors.muted} />
              </Pressable>
            </View>

            <PressableScale onPress={askLocationForHorizon} style={[styles.locBtn, { backgroundColor: colors.lilac }]}>
              <Ionicons name="locate" size={17} color={colors.purple} />
              <Text style={[styles.locBtnText, { color: colors.purple }]}>{t("horizon.useMyLocation")}</Text>
            </PressableScale>

            <View style={[styles.citySearchBox, { borderColor: colors.line }]}>
              <Ionicons name="search" size={16} color={colors.muted} />
              <TextInput
                value={citySearch}
                onChangeText={(val) => void searchCityName(val)}
                placeholder={t("horizon.searchCityPlaceholder")}
                placeholderTextColor={colors.faint}
                style={[styles.citySearchInput, { color: colors.ink }]}
              />
            </View>

            <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 6 }}>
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
              {(edition?.cities ?? [DEFAULT_CITY]).map((c) => (
                <Pressable
                  key={c.cityKey}
                  onPress={() => {
                    setCoords(null);
                    setCityQuery(c.cityKey);
                    setCityModal(false);
                    void loadEdition({ city: c.cityKey });
                  }}
                  style={[styles.cityRow, { borderColor: colors.line }]}
                >
                  <Ionicons name="compass-outline" size={16} color={colors.muted} />
                  <Text style={[styles.cityRowText, { color: colors.ink }]}>
                    {lang === "ar" ? `${c.cityAr} · ${c.countryAr}` : `${c.cityEn} · ${c.countryEn}`}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      <HorizonShareSheet text={shareText} onClose={() => setShareText(null)} />
      <CompanyModeModal visible={companyOpen} onClose={() => setCompanyOpen(false)} />
      <LittleWinsModal visible={littleWinsOpen} userId="me" onClose={() => setLittleWinsOpen(false)} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  heroPhoto: { width: "100%", height: 168, borderRadius: 14 },
  cardPhoto: { width: "100%", height: 132, borderRadius: 12 },
  detailPhoto: { width: "100%", height: 184, borderRadius: 16 },
  topHeader: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 12 },
  pageTitle: { fontFamily: "Georgia", fontSize: 28, letterSpacing: -0.5 },
  pageSub: { fontSize: 13, marginTop: 2 },
  cityPill: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, maxWidth: 160 },
  cityPillText: { fontSize: 13, fontWeight: "700" },
  segmentBar: { flexDirection: "row", borderRadius: 15, padding: 4, gap: 4, marginBottom: 14 },
  segBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 38, borderRadius: 12 },
  segText: { fontSize: 13.5, fontWeight: "700" },
  scopeRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  scopeGroup: { flexDirection: "row", borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 3, gap: 3 },
  scopeBtn: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 11 },
  scopeText: { fontSize: 12, fontWeight: "700" },
  personalChip: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 14, borderWidth: 1 },
  personalText: { fontSize: 12, fontWeight: "600" },
  weatherCard: { borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, padding: 15, gap: 8 },
  weatherTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  weatherIconBox: { width: 46, height: 46, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  weatherTempRow: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  tempBig: { fontSize: 24, fontWeight: "800" },
  weatherSummary: { fontSize: 14, fontWeight: "700" },
  weatherMeta: { fontSize: 12, marginTop: 1 },
  recPill: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 12, maxWidth: 120 },
  recText: { fontSize: 10.5, fontWeight: "800", textAlign: "center" },
  weatherTip: { fontSize: 13, lineHeight: 19 },
  bestTimeText: { fontSize: 12, fontWeight: "700" },
  planBanner: { borderRadius: 20, padding: 16, flexDirection: "row", alignItems: "center", gap: 12 },
  planBannerTitle: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  planBannerSub: { color: "rgba(255,255,255,0.86)", fontSize: 12.5, lineHeight: 17 },
  planBannerPill: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "#FFFFFF", paddingHorizontal: 12, paddingVertical: 9, borderRadius: 13 },
  planBannerBtnText: { fontSize: 12.5, fontWeight: "800" },
  chipsRow: { gap: 7, paddingVertical: 1 },
  chip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 16, borderWidth: 1 },
  chipText: { fontSize: 12.5, fontWeight: "700" },
  budgetChip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth },
  budgetText: { fontSize: 12, fontWeight: "600" },
  feedCard: { borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 7 },
  heroCard: { borderWidth: 1.5, padding: 18 },
  cardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  badgesWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, flex: 1 },
  badge: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10 },
  badgeText: { fontSize: 11, fontWeight: "700" },
  heroTitle: { fontFamily: "Georgia", fontSize: 22, lineHeight: 28 },
  cardTitle: { fontSize: 17, fontWeight: "700", lineHeight: 22 },
  cardNeighborhood: { fontSize: 12.5 },
  cardSummary: { fontSize: 13.5, lineHeight: 20 },
  cardFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 4 },
  costPill: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 11 },
  costText: { fontSize: 12, fontWeight: "700" },
  checkedText: { fontSize: 11 },
  emptyCard: { alignItems: "center", gap: 8, padding: 26, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth },
  emptyTitle: { fontSize: 16, fontWeight: "700" },
  emptyBody: { fontSize: 13, textAlign: "center", lineHeight: 19 },
  errorCard: { alignItems: "center", gap: 10, padding: 24, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth },
  errorText: { fontSize: 14, fontWeight: "600", textAlign: "center" },
  skelWeather: { height: 116, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth },
  skelHero: { height: 168, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth },
  skelCard: { height: 124, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth },
  backdrop: { flex: 1, justifyContent: "flex-end" },
  sheet: { maxHeight: "84%", borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, paddingHorizontal: 20, paddingTop: 18, gap: 12 },
  sheetTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  sheetEyebrow: { fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1 },
  sheetTitle: { fontFamily: "Georgia", fontSize: 22, lineHeight: 28 },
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
  planStop: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 15, padding: 12, gap: 3 },
  slotLabel: { fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.8 },
  planStopTitle: { fontSize: 15, fontWeight: "700" },
  planStopMeta: { fontSize: 12.5 },
  planTotalBox: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 13, borderRadius: 14 },
  sharePlanBtn: { height: 48, borderRadius: 15, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  sharePlanText: { color: "#FFFFFF", fontSize: 14.5, fontWeight: "700" },
  locBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 44, borderRadius: 14 },
  locBtnText: { fontSize: 14, fontWeight: "700" },
  citySearchBox: { flexDirection: "row", alignItems: "center", gap: 8, height: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12 },
  citySearchInput: { flex: 1, fontSize: 14 },
  cityRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, paddingHorizontal: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  cityRowText: { flex: 1, fontSize: 14, fontWeight: "600" },
});
