import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { API_URL } from "./api";
import {
  ContentFade,
  FadeInImage,
  InlineUpdating,
  MapSkeleton,
  PlacesListSkeleton,
} from "./horizon-loading";
import { horizonApi } from "./horizon-api";
import {
  PLACE_CATEGORIES,
  buildDirectionsTargets,
  formatDistance,
  formatPlaceShareText,
  resolveMediaUrl,
  type GeocodeHit,
  type HorizonCity,
  type PlaceCategory,
  type PlaceResult,
  type PlacesSortMode,
} from "./horizon-model";
import { HorizonShareSheet } from "./horizon-share-sheet";
import { appLocale, t, type CopyKey } from "./i18n";
import { PressableScale } from "./motion";
import { PlacesMap } from "./places-map";
import { useColors } from "./theme";

const CAT_ICONS: Record<PlaceCategory, keyof typeof Ionicons.glyphMap> = {
  all: "compass-outline",
  restaurant: "restaurant-outline",
  cafe: "cafe-outline",
  bar: "wine-outline",
  coworking: "briefcase-outline",
  events: "ticket-outline",
  gym: "barbell-outline",
  park: "leaf-outline",
  pharmacy: "medkit-outline",
  culture: "color-palette-outline",
  shopping: "bag-outline",
};

const QUICK_AREAS = [
  "Abdoun, Amman",
  "Jabal Al-Weibdeh, Amman",
  "Brooklyn, NY",
  "Lisbon, Portugal",
  "London, UK",
  "Paris, France",
];

const SORT_OPTIONS: Array<{ id: PlacesSortMode; labelKey: CopyKey }> = [
  { id: "relevance", labelKey: "places.sortRelevance" },
  { id: "distance", labelKey: "places.sortDistance" },
  { id: "rating", labelKey: "places.sortRating" },
];

const GALLERY_WIDTH = Math.max(260, Dimensions.get("window").width - 40);

function PlaceThumb({
  photoUrl,
  category,
  index,
}: {
  photoUrl: string | null;
  category: PlaceCategory;
  index: number;
}) {
  const colors = useColors();
  const [failed, setFailed] = useState(false);
  const resolved = !failed ? resolveMediaUrl(photoUrl, API_URL) : null;

  return (
    <View style={[styles.thumbBox, { backgroundColor: colors.lilac, borderColor: colors.line }]}>
      {resolved ? (
        <FadeInImage uri={resolved} style={styles.thumbImg} onError={() => setFailed(true)} />
      ) : (
        <Ionicons name={CAT_ICONS[category] ?? "location-outline"} size={24} color={colors.purple} />
      )}
      <View style={[styles.pinOverlay, { backgroundColor: colors.purple }]}>
        <Text style={styles.pinOverlayText}>{index + 1}</Text>
      </View>
    </View>
  );
}

function PlacePhotoGallery({
  photos,
  category,
  lang,
}: {
  photos: string[];
  category: PlaceCategory;
  lang: "en" | "ar";
}) {
  const colors = useColors();
  const [failedSet, setFailedSet] = useState<Set<string>>(() => new Set());

  const validPhotos = useMemo(
    () =>
      photos
        .map((p) => resolveMediaUrl(p, API_URL))
        .filter((u): u is string => Boolean(u) && !failedSet.has(u!)),
    [photos, failedSet],
  );

  if (validPhotos.length === 0) {
    return (
      <View style={[styles.bannerFallback, { backgroundColor: colors.lilac, borderColor: colors.line }]}>
        <Ionicons name={CAT_ICONS[category] ?? "compass-outline"} size={34} color={colors.purple} />
      </View>
    );
  }

  return (
    <View style={styles.galleryWrap}>
      <ScrollView
        horizontal
        pagingEnabled={validPhotos.length > 1}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: validPhotos.length > 1 ? 8 : 0 }}
      >
        {validPhotos.map((uri) => (
          <FadeInImage
            key={uri}
            uri={uri}
            style={[
              styles.galleryImg,
              { width: validPhotos.length > 1 ? GALLERY_WIDTH - 24 : GALLERY_WIDTH, backgroundColor: colors.lilac },
            ]}

            onError={() =>
              setFailedSet((prev) => {
                const next = new Set(prev);
                next.add(uri);
                return next;
              })
            }
          />
        ))}
      </ScrollView>
      {validPhotos.length > 1 ? (
        <View style={styles.photoCountPill}>
          <Ionicons name="images-outline" size={12} color="#FFFFFF" />
          <Text style={styles.photoCountText}>
            {t("places.photosCount", { count: validPhotos.length })}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function PlacesPanel({
  city,
}: {
  city: HorizonCity;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const lang = appLocale();

  const [query, setQuery] = useState("");
  const [areaText, setAreaText] = useState("");
  const [areaSuggestions, setAreaSuggestions] = useState<GeocodeHit[]>([]);
  const [category, setCategory] = useState<PlaceCategory>("all");
  const [sort, setSort] = useState<PlacesSortMode>("relevance");
  const [radius, setRadius] = useState<number>(4000);
  const [viewMode, setViewMode] = useState<"split" | "map" | "list">("split");
  const [center, setCenter] = useState<{ lat: number; lng: number }>({ lat: city.lat, lng: city.lng });
  const [areaLabel, setAreaLabel] = useState<string>(lang === "ar" ? city.cityAr : city.cityEn);
  const [places, setPlaces] = useState<PlaceResult[]>([]);
  const [provider, setProvider] = useState<"google" | "osm">("osm");
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const searchSeq = useRef(0);
  const [locating, setLocating] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [areaNotFound, setAreaNotFound] = useState(false);
  const [selected, setSelected] = useState<PlaceResult | null>(null);
  const [shareText, setShareText] = useState<string | null>(null);

  const geocodeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAppliedAreaRef = useRef<string>("");
  const hasLoadedRef = useRef(false);

  const runSearch = useCallback(
    async (opts?: {
      lat?: number;
      lng?: number;
      area?: string;
      q?: string;
      cat?: PlaceCategory;
      sort?: PlacesSortMode;
      radius?: number;
    }) => {
      const seq = ++searchSeq.current;
      setLoading(true);
      setSearchError(null);
      setAreaNotFound(false);
      setAreaSuggestions([]);

      const pendingArea =
        opts?.area !== undefined
          ? opts.area.trim()
          : areaText.trim() && areaText.trim() !== lastAppliedAreaRef.current
            ? areaText.trim()
            : "";

      try {
        const res = await horizonApi.searchPlaces({
          lat: pendingArea ? undefined : (opts?.lat ?? center.lat),
          lng: pendingArea ? undefined : (opts?.lng ?? center.lng),
          area: pendingArea || undefined,
          q: opts?.q ?? query,
          category: opts?.cat ?? category,
          sort: opts?.sort ?? sort,
          radius: opts?.radius ?? radius,
          lang,
        });
        if (seq !== searchSeq.current) return;
        if (pendingArea) lastAppliedAreaRef.current = pendingArea;
        setPlaces(res.places);
        setProvider(res.provider);
        setAreaNotFound(Boolean(res.areaNotFound));
        if (res.center) setCenter(res.center);
        if (res.areaLabel) setAreaLabel(res.areaLabel);
      } catch {
        if (seq !== searchSeq.current) return;
        // Keep previous results visible on a failed refresh; only blank when nothing is shown yet.
        if (!hasLoadedRef.current) setPlaces([]);
        setSearchError(t("places.searchError"));
      } finally {
        if (seq === searchSeq.current) {
          hasLoadedRef.current = true;
          setHasLoaded(true);
          setLoading(false);
        }
      }
    },
    [areaText, center.lat, center.lng, query, category, sort, radius, lang],
  );

  // Sync when parent city changes
  useEffect(() => {
    const nextCenter = { lat: city.lat, lng: city.lng };
    setCenter(nextCenter);
    setAreaLabel(lang === "ar" ? city.cityAr : city.cityEn);
    setAreaText("");
    lastAppliedAreaRef.current = "";
    void runSearch({ lat: city.lat, lng: city.lng, area: "", cat: category, q: query, sort, radius: 4000 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city.cityKey]);

  useEffect(() => {
    return () => {
      if (geocodeTimer.current) clearTimeout(geocodeTimer.current);
    };
  }, []);

  function onAreaTextChange(val: string) {
    setAreaText(val);
    if (geocodeTimer.current) clearTimeout(geocodeTimer.current);
    const trimmed = val.trim();
    if (trimmed.length < 2) {
      setAreaSuggestions([]);
      return;
    }
    geocodeTimer.current = setTimeout(() => {
      void horizonApi
        .geocode(trimmed, lang)
        .then((res) => setAreaSuggestions(res.results.slice(0, 5)))
        .catch(() => setAreaSuggestions([]));
    }, 320);
  }

  function pickAreaSuggestion(hit: GeocodeHit) {
    setAreaSuggestions([]);
    setAreaText(hit.label);
    lastAppliedAreaRef.current = hit.label;
    setCenter({ lat: hit.lat, lng: hit.lng });
    setAreaLabel(hit.label);
    void runSearch({ lat: hit.lat, lng: hit.lng, area: "", q: query, cat: category, sort, radius });
  }

  function askNearMe() {
    Alert.alert(t("horizon.locationConsentTitle"), t("horizon.locationConsentBody"), [
      { text: t("horizon.close"), style: "cancel" },
      {
        text: t("horizon.locationAllow"),
        onPress: () => {
          void (async () => {
            setLocating(true);
            try {
              const perm = await Location.requestForegroundPermissionsAsync();
              if (perm.status !== "granted") {
                Alert.alert(t("horizon.locationDenied"));
                return;
              }
              const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
              const next = { lat: pos.coords.latitude, lng: pos.coords.longitude };
              setCenter(next);
              setAreaLabel(t("places.nearMe"));
              setAreaText("");
              lastAppliedAreaRef.current = "";
              await runSearch({ lat: next.lat, lng: next.lng, area: "", cat: category, q: query, sort, radius });
            } catch {
              Alert.alert(t("horizon.locationDenied"));
            } finally {
              setLocating(false);
            }
          })();
        },
      },
    ]);
  }

  function openUrl(url: string | null) {
    if (!url) return;
    void WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url).catch(() => undefined));
  }

  function openDirections(place: PlaceResult) {
    const plat = Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "web";
    const { primary, fallback } = buildDirectionsTargets(place.lat, place.lng, place.name, plat, { address: place.address, googlePlaceId: place.googlePlaceId });
    void Linking.openURL(primary).catch(() => Linking.openURL(fallback).catch(() => undefined));
  }

  function dial(phone: string | null) {
    if (!phone) return;
    const cleaned = phone.replace(/[^+\d]/g, "");
    if (!cleaned) return;
    void Linking.openURL(`tel:${cleaned}`).catch(() => undefined);
  }

  const selectedPhotos = useMemo(() => {
    if (!selected) return [];
    if (selected.photos && selected.photos.length > 0) return selected.photos;
    return selected.photoUrl ? [selected.photoUrl] : [];
  }, [selected]);

  return (
    <View style={styles.wrap}>
      {/* Search bar + Near Me button */}
      <View style={styles.searchRow}>
        <View style={[styles.searchBox, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Ionicons name="search" size={17} color={colors.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => void runSearch({ q: query })}
            returnKeyType="search"
            placeholder={t("places.searchPlaceholder")}
            placeholderTextColor={colors.faint}
            style={[styles.searchInput, { color: colors.ink }]}
          />
          {query ? (
            <Pressable hitSlop={8} onPress={() => { setQuery(""); void runSearch({ q: "" }); }}>
              <Ionicons name="close-circle" size={17} color={colors.faint} />
            </Pressable>
          ) : null}
        </View>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t("places.nearMe")}
          onPress={askNearMe}
          style={[styles.nearBtn, { backgroundColor: colors.lilac }]}
        >
          {locating ? (
            <ActivityIndicator size="small" color={colors.purple} />
          ) : (
            <Ionicons name="locate" size={19} color={colors.purple} />
          )}
        </PressableScale>
      </View>

      {/* Worldwide Area search + live autocomplete */}
      <View style={{ gap: 6 }}>
        <View style={[styles.areaBar, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Ionicons name="location-outline" size={15} color={colors.purple} />
          <TextInput
            value={areaText}
            onChangeText={onAreaTextChange}
            onSubmitEditing={() => { if (areaText.trim()) void runSearch({ area: areaText.trim() }); }}
            returnKeyType="search"
            placeholder={areaLabel || t("places.areaPlaceholder")}
            placeholderTextColor={colors.muted}
            style={[styles.areaInput, { color: colors.ink }]}
          />
          {areaText.trim() ? (
            <Pressable onPress={() => void runSearch({ area: areaText.trim() })}>
              <Text style={[styles.goLink, { color: colors.purple }]}>{t("tour.next")}</Text>
            </Pressable>
          ) : null}
        </View>

        {areaSuggestions.length > 0 ? (
          <View style={[styles.suggestBox, { backgroundColor: colors.paper, borderColor: colors.line }]}>
            {areaSuggestions.map((hit, idx) => (
              <Pressable
                key={`${hit.lat},${hit.lng},${idx}`}
                onPress={() => pickAreaSuggestion(hit)}
                style={[
                  styles.suggestRow,
                  idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
                ]}
              >
                <Ionicons name="location-outline" size={14} color={colors.purple} />
                <Text numberOfLines={1} style={[styles.suggestText, { color: colors.ink }]}>
                  {hit.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
        {QUICK_AREAS.map((a) => (
          <Pressable
            key={a}
            onPress={() => { setAreaText(a); void runSearch({ area: a }); }}
            style={[styles.quickChip, { borderColor: colors.line, backgroundColor: colors.paper }]}
          >
            <Text style={[styles.quickChipText, { color: colors.muted }]}>{a.split(",")[0]}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {/* Category chips */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
        {PLACE_CATEGORIES.map((cat) => {
          const active = cat === category;
          return (
            <PressableScale
              key={cat}
              accessibilityRole="button"
              onPress={() => {
                setCategory(cat);
                void runSearch({ cat });
              }}
              style={[
                styles.catChip,
                {
                  backgroundColor: active ? colors.purple : colors.paper,
                  borderColor: active ? colors.purple : colors.line,
                },
              ]}
            >
              <Ionicons name={CAT_ICONS[cat]} size={14} color={active ? "#FFFFFF" : colors.muted} />
              <Text style={[styles.catText, { color: active ? "#FFFFFF" : colors.ink }]}>
                {t(`places.cat.${cat}` as CopyKey)}
              </Text>
            </PressableScale>
          );
        })}
      </ScrollView>

      {/* Sort pills */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
        {SORT_OPTIONS.map((opt) => {
          const active = sort === opt.id;
          return (
            <Pressable
              key={opt.id}
              onPress={() => {
                setSort(opt.id);
                void runSearch({ sort: opt.id });
              }}
              style={[
                styles.sortChip,
                {
                  backgroundColor: active ? colors.lilac : "transparent",
                  borderColor: active ? colors.purple : colors.line,
                },
              ]}
            >
              <Text style={[styles.sortText, { color: active ? colors.purple : colors.muted }]}>
                {t(opt.labelKey)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* View mode switcher + provider badge */}
      <View style={styles.toolbar}>
        <View style={[styles.modePill, { backgroundColor: colors.lilac }]}>
          {(["split", "map", "list"] as const).map((m) => (
            <Pressable
              key={m}
              onPress={() => setViewMode(m)}
              style={[styles.modeBtn, viewMode === m && { backgroundColor: colors.paper }]}
            >
              <Text style={[styles.modeText, { color: viewMode === m ? colors.ink : colors.muted }]}>
                {t(m === "split" ? "places.viewSplit" : m === "map" ? "places.viewMap" : "places.viewList")}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={[styles.metaRight, { color: colors.muted }]}>
          {t("places.resultsCount", { count: places.length })} · {t(provider === "google" ? "places.providerGoogle" : "places.providerOsm")}
        </Text>
      </View>

      {/* Interactive MapLibre Map */}
      {viewMode !== "list" && !hasLoaded && loading ? (
        <MapSkeleton height={viewMode === "map" ? 390 : 225} />
      ) : viewMode !== "list" ? (
        <ContentFade>
        <PlacesMap
          center={center}
          places={places}
          selectedId={selected?.id ?? null}
          onSelectPlace={(p) => setSelected(p)}
          height={viewMode === "map" ? 390 : 225}
        />
        </ContentFade>
      ) : null}

      <InlineUpdating visible={loading && hasLoaded} />

      {/* Results list */}
      {viewMode !== "map" ? (
        <View style={{ gap: 10 }}>
          {loading && (!hasLoaded || places.length === 0) ? (
            <PlacesListSkeleton />
          ) : searchError && places.length === 0 ? (
            <View style={[styles.emptyCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Ionicons name="cloud-offline-outline" size={26} color={colors.faint} />
              <Text style={[styles.emptyText, { color: colors.muted }]}>{searchError}</Text>
              <PressableScale
                onPress={() => void runSearch()}
                style={[styles.emptyBtn, { backgroundColor: colors.lilac }]}
              >
                <Text style={[styles.emptyBtnText, { color: colors.purple }]}>{t("places.retry")}</Text>
              </PressableScale>
            </View>
          ) : areaNotFound ? (
            <View style={[styles.emptyCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Ionicons name="location-outline" size={26} color={colors.faint} />
              <Text style={[styles.emptyText, { color: colors.muted }]}>{t("places.areaNotFound")}</Text>
            </View>
          ) : places.length === 0 ? (
            <View style={[styles.emptyCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Ionicons name="map-outline" size={26} color={colors.faint} />
              <Text style={[styles.emptyText, { color: colors.muted }]}>{t("places.noResults")}</Text>
              <View style={styles.emptyActions}>
                {radius < 15000 ? (
                  <PressableScale
                    onPress={() => {
                      const nextR = Math.min(18000, radius * 2);
                      setRadius(nextR);
                      void runSearch({ radius: nextR });
                    }}
                    style={[styles.emptyBtn, { backgroundColor: colors.lilac }]}
                  >
                    <Text style={[styles.emptyBtnText, { color: colors.purple }]}>{t("places.widenRadius")}</Text>
                  </PressableScale>
                ) : null}
                {(category !== "all" || query.trim()) ? (
                  <PressableScale
                    onPress={() => {
                      setCategory("all");
                      setQuery("");
                      void runSearch({ cat: "all", q: "" });
                    }}
                    style={[styles.emptyBtn, { backgroundColor: colors.lilac }]}
                  >
                    <Text style={[styles.emptyBtnText, { color: colors.purple }]}>{t("places.clearFilters")}</Text>
                  </PressableScale>
                ) : null}
              </View>
            </View>
          ) : (
            <ContentFade key={places.map((p) => p.id).join("|").slice(0, 400)} style={{ gap: 10 }}>
            {places.map((place, idx) => {
              const dist = formatDistance(place.distanceMeters, lang);
              return (
                <PressableScale
                  key={place.id}
                  accessibilityRole="button"
                  onPress={() => setSelected(place)}
                  style={[styles.placeCard, { backgroundColor: colors.paper, borderColor: colors.line }]}
                >
                  <PlaceThumb photoUrl={place.photoUrl ?? null} category={place.category} index={idx} />
                  <View style={{ flex: 1, gap: 3 }}>
                    <View style={styles.cardTop}>
                      <Text numberOfLines={1} style={[styles.placeName, { color: colors.ink }]}>
                        {place.name}
                      </Text>
                      {dist ? <Text style={[styles.distText, { color: colors.muted }]}>{dist}</Text> : null}
                    </View>
                    <Text numberOfLines={1} style={[styles.placeSub, { color: colors.muted }]}>
                      {place.categoryLabel}{place.address ? ` · ${place.address}` : ""}
                    </Text>
                    <View style={styles.badgesRow}>
                      {place.rating ? (
                        <View style={[styles.miniPill, { backgroundColor: colors.amberWash }]}>
                          <Ionicons name="star" size={11} color={colors.amber} />
                          <Text style={[styles.miniPillText, { color: colors.amber }]}>
                            {place.rating}{place.ratingCount ? ` (${place.ratingCount})` : ""}
                          </Text>
                        </View>
                      ) : null}
                      {place.openNow !== null ? (
                        <View style={[styles.miniPill, { backgroundColor: place.openNow ? colors.greenWash : colors.redWash }]}>
                          <Text style={[styles.miniPillText, { color: place.openNow ? colors.green : colors.red }]}>
                            {t(place.openNow ? "places.openNow" : "places.closedNow")}
                          </Text>
                        </View>
                      ) : null}
                      {place.phone ? (
                        <View style={[styles.miniPill, { backgroundColor: colors.lilac }]}>
                          <Ionicons name="call-outline" size={11} color={colors.purple} />
                          <Text style={[styles.miniPillText, { color: colors.purple }]}>{t("horizon.call")}</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                </PressableScale>
              );
            })}
            </ContentFade>
          )}
        </View>
      ) : null}

      {/* Place Detail Sheet */}
      <Modal visible={Boolean(selected)} transparent animationType="fade" onRequestClose={() => setSelected(null)}>
        <Pressable style={[styles.backdrop, { backgroundColor: colors.scrim }]} onPress={() => setSelected(null)}>
          {selected ? (
            <Pressable
              style={[
                styles.sheet,
                { backgroundColor: colors.paper, borderColor: colors.line, paddingBottom: Math.max(insets.bottom, 16) + 12 },
              ]}
              onPress={() => undefined}
            >
              <PlacePhotoGallery photos={selectedPhotos} category={selected.category} lang={lang} />

              <View style={styles.sheetHead}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.sheetCat, { color: colors.purple }]}>{selected.categoryLabel}</Text>
                  <Text style={[styles.sheetTitle, { color: colors.ink }]}>{selected.name}</Text>
                </View>
                <Pressable hitSlop={8} onPress={() => setSelected(null)}>
                  <Ionicons name="close" size={22} color={colors.muted} />
                </Pressable>
              </View>

              {selected.rating ? (
                <View style={styles.detailRow}>
                  <Ionicons name="star" size={15} color={colors.amber} />
                  <Text style={[styles.detailText, { color: colors.ink }]}>
                    {selected.rating}{selected.ratingCount ? ` (${selected.ratingCount})` : ""}
                    {selected.openNow !== null ? ` · ${t(selected.openNow ? "places.openNow" : "places.closedNow")}` : ""}
                  </Text>
                </View>
              ) : null}
              {selected.address ? (
                <View style={styles.detailRow}>
                  <Ionicons name="location-outline" size={16} color={colors.muted} />
                  <Text style={[styles.detailText, { color: colors.ink }]}>{selected.address}</Text>
                </View>
              ) : null}
              {selected.openingHours ? (
                <View style={styles.detailRow}>
                  <Ionicons name="time-outline" size={16} color={colors.muted} />
                  <Text style={[styles.detailText, { color: colors.ink }]}>{selected.openingHours}</Text>
                </View>
              ) : null}
              {selected.priceHint ? (
                <View style={styles.detailRow}>
                  <Ionicons name="wallet-outline" size={16} color={colors.muted} />
                  <Text style={[styles.detailText, { color: colors.ink }]}>{selected.priceHint}</Text>
                </View>
              ) : null}

              <View style={styles.actionGrid}>
                {selected.phone ? (
                  <PressableScale onPress={() => dial(selected.phone)} style={[styles.actionBtn, { backgroundColor: colors.lilac }]}>
                    <Ionicons name="call" size={16} color={colors.purple} />
                    <Text style={[styles.actionLabel, { color: colors.purple }]}>{t("horizon.call")}</Text>
                  </PressableScale>
                ) : null}
                {selected.menuUrl || selected.website ? (
                  <PressableScale
                    onPress={() => openUrl(selected.menuUrl ?? selected.website)}
                    style={[styles.actionBtn, { backgroundColor: colors.lilac }]}
                  >
                    <Ionicons name="globe-outline" size={16} color={colors.purple} />
                    <Text style={[styles.actionLabel, { color: colors.purple }]}>
                      {t(selected.menuUrl ? "horizon.menu" : "horizon.website")}
                    </Text>
                  </PressableScale>
                ) : null}
                <PressableScale
                  onPress={() => openDirections(selected)}
                  style={[styles.actionBtn, { backgroundColor: colors.purple }]}
                >
                  <Ionicons name="navigate" size={16} color="#FFFFFF" />
                  <Text style={[styles.actionLabel, { color: "#FFFFFF" }]}>{t("horizon.directions")}</Text>
                </PressableScale>
                <PressableScale
                  onPress={() => {
                    const msg = formatPlaceShareText(selected, lang);
                    setSelected(null);
                    setShareText(msg);
                  }}
                  style={[styles.actionBtn, { backgroundColor: colors.greenWash }]}
                >
                  <Ionicons name="share-outline" size={16} color={colors.green} />
                  <Text style={[styles.actionLabel, { color: colors.green }]}>{t("horizon.shareToChat")}</Text>
                </PressableScale>
              </View>
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>

      <HorizonShareSheet text={shareText} onClose={() => setShareText(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  searchBox: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, height: 46, borderRadius: 15, borderWidth: 1, paddingHorizontal: 12 },
  searchInput: { flex: 1, fontSize: 14 },
  nearBtn: { width: 46, height: 46, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  areaBar: { flexDirection: "row", alignItems: "center", gap: 8, height: 40, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12 },
  areaInput: { flex: 1, fontSize: 13 },
  goLink: { fontSize: 13, fontWeight: "700" },
  suggestBox: { borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  suggestRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
  suggestText: { flex: 1, fontSize: 13 },
  chipsRow: { gap: 7, paddingVertical: 1 },
  quickChip: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  quickChipText: { fontSize: 12, fontWeight: "600" },
  catChip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, borderWidth: 1 },
  catText: { fontSize: 12.5, fontWeight: "600" },
  sortChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 11, borderWidth: StyleSheet.hairlineWidth },
  sortText: { fontSize: 11.5, fontWeight: "700" },
  toolbar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  modePill: { flexDirection: "row", borderRadius: 12, padding: 3, gap: 2 },
  modeBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 9 },
  modeText: { fontSize: 11.5, fontWeight: "700" },
  metaRight: { fontSize: 11.5, fontWeight: "600" },
  emptyCard: { alignItems: "center", gap: 10, padding: 24, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
  emptyText: { fontSize: 13.5, textAlign: "center" },
  emptyActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" },
  emptyBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12 },
  emptyBtnText: { fontSize: 12.5, fontWeight: "700" },
  placeCard: { flexDirection: "row", alignItems: "center", gap: 12, padding: 11, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
  thumbBox: { width: 72, height: 72, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  thumbImg: { width: "100%", height: "100%" },
  pinOverlay: { position: "absolute", top: 5, left: 5, minWidth: 20, height: 20, borderRadius: 8, paddingHorizontal: 5, alignItems: "center", justifyContent: "center" },
  pinOverlayText: { color: "#FFFFFF", fontSize: 10.5, fontWeight: "800" },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  placeName: { flex: 1, fontSize: 15, fontWeight: "700" },
  distText: { fontSize: 12, fontWeight: "600" },
  placeSub: { fontSize: 12.5 },
  badgesRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 3 },
  miniPill: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  miniPillText: { fontSize: 11, fontWeight: "700" },
  backdrop: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, paddingHorizontal: 20, paddingTop: 18, gap: 12 },
  galleryWrap: { position: "relative" },
  galleryImg: { height: 190, borderRadius: 16 },
  bannerFallback: { height: 96, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  photoCountPill: { position: "absolute", bottom: 10, right: 10, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10, backgroundColor: "rgba(0,0,0,0.6)" },
  photoCountText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  sheetHead: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  sheetCat: { fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1 },
  sheetTitle: { fontFamily: "Georgia", fontSize: 22, lineHeight: 28 },
  detailRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  detailText: { flex: 1, fontSize: 13.5, lineHeight: 19 },
  actionGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  actionBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 14 },
  actionLabel: { fontSize: 13, fontWeight: "700" },
});
