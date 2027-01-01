/**
 * Journeys photo viewer: full screen over the timeline (inside the Journeys host, not a nested Modal).
 * Swipe sideways between every photo of the journey, pinch or double-tap to zoom, drag down to close,
 * tap to hide the captions. Save and share download the photo with the session first (photos are
 * private to the journey's audience). Timing curves only, nothing springs.
 */
import { checkGallerySavePermission } from "./gallery-permissions";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { cacheDirectory, downloadAsync } from "expo-file-system/legacy";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import * as Sharing from "expo-sharing";
import React, { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withTiming, Extrapolation, type SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { API_URL, authHeaders } from "./api";
import { withExternalActivity } from "./app-lock";
import { appLocale, isRTL, t } from "./i18n";
import { useOverlayBack, useOverlayMotion } from "./journey-map";
import { formatClock, formatDay, moodEmoji, personName, type JourneyPerson, type JourneyStop } from "./journey-model";
import { journeysApi } from "./journeys-api";
import { PressableScale, useReduceMotion } from "./motion";
import { PersonBadge } from "./person-badge";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

export type ViewerPhoto = { photoId: string; stop: JourneyStop };

/** Every photo of the journey in timeline order, each with its moment. */
export function journeyPhotos(stops: JourneyStop[]): ViewerPhoto[] {
  return stops.flatMap((stop) => stop.photoIds.map((photoId) => ({ photoId, stop })));
}

export function JourneyPhotoViewer({ open, journeyId, photos, startIndex, people, cookie, onClose }: {
  open: boolean; journeyId: string; photos: ViewerPhoto[]; startIndex: number; people: Record<string, JourneyPerson>; cookie: string; onClose: () => void;
}) {
  const { mounted, style } = useOverlayMotion(open);
  useOverlayBack(open, onClose);
  if (!mounted || !photos.length) return null;
  return <Animated.View style={[StyleSheet.absoluteFill, { zIndex: 70 }, style]}>
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Gallery key={startIndex + ":" + photos.length} journeyId={journeyId} photos={photos} startIndex={startIndex} people={people} cookie={cookie} onClose={onClose} />
    </GestureHandlerRootView>
  </Animated.View>;
}

/**
 * One page of the pager: a plain (never animated) full-height slot placed one screen width per
 * step, which clips its own photo, and inside it the zoomable photo. Only the active page reads
 * the zoom values; the others stay at identity. The old pager put the zoom transform on whichever
 * Animated.View was current and re-keyed views as you swiped, so a page could keep a stale
 * transform and nothing clipped a zoomed photo, which made neighbours show through and pile up.
 */
function PhotoPage({ uri, headers, label, left, width, active, tx, ty, scale }: {
  uri: string; headers: Record<string, string>; label: string; left: number; width: number; active: boolean;
  tx: SharedValue<number>; ty: SharedValue<number>; scale: SharedValue<number>;
}) {
  const zoom = useAnimatedStyle(() => (active
    ? { transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }] }
    : { transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }] }), [active]);
  return <View style={[styles.page, { width, transform: [{ translateX: left }] }]} collapsable={false}>
    <Animated.View style={[StyleSheet.absoluteFill, zoom]}>
      <Image source={{ uri, headers }} recyclingKey={uri} style={StyleSheet.absoluteFill} contentFit="contain" transition={0} accessibilityLabel={label} />
    </Animated.View>
  </View>;
}

function Gallery({ journeyId, photos, startIndex, people, cookie, onClose }: { journeyId: string; photos: ViewerPhoto[]; startIndex: number; people: Record<string, JourneyPerson>; cookie: string; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduce = useReduceMotion();
  const dir = isRTL() ? -1 : 1;
  const [index, setIndex] = useState(Math.min(Math.max(0, startIndex), photos.length - 1));
  const [chrome, setChrome] = useState(true);
  const [notice, setNotice] = useState("");
  const count = photos.length;

  const pageX = useSharedValue(0);
  const dismissY = useSharedValue(0);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const startTx = useSharedValue(0);
  const startTy = useSharedValue(0);
  const axis = useSharedValue(0); // 0 undecided, 1 horizontal, 2 vertical
  const chromeShown = useSharedValue(1);
  const atIndex = useSharedValue(index);

  useLayoutEffect(() => { pageX.value = 0; atIndex.value = index; scale.value = 1; savedScale.value = 1; tx.value = 0; ty.value = 0; }, [index, pageX, atIndex, scale, savedScale, tx, ty]);
  useEffect(() => { chromeShown.value = withTiming(chrome ? 1 : 0, { duration: 200, easing: EASE }); }, [chrome, chromeShown]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(""), 2400); return () => clearTimeout(timer); }, [notice]);

  const duration = reduce ? 0 : 260;
  const go = (delta: number) => setIndex((i) => Math.min(count - 1, Math.max(0, i + delta)));

  const clampPan = (value: number, size: number, s: number) => {
    "worklet";
    const max = Math.max(0, (size * s - size) / 2);
    return Math.min(max, Math.max(-max, value));
  };

  const pinch = Gesture.Pinch()
    .onUpdate((e) => { scale.value = Math.min(5, Math.max(1, savedScale.value * e.scale)); })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (scale.value < 1.05) {
        scale.value = withTiming(1, { duration: 200, easing: EASE }); savedScale.value = 1;
        tx.value = withTiming(0, { duration: 200, easing: EASE }); ty.value = withTiming(0, { duration: 200, easing: EASE });
      } else {
        tx.value = withTiming(clampPan(tx.value, width, scale.value), { duration: 180, easing: EASE });
        ty.value = withTiming(clampPan(ty.value, height, scale.value), { duration: 180, easing: EASE });
      }
    });

  const pan = Gesture.Pan()
    .maxPointers(1)
    .onStart(() => { axis.value = 0; startTx.value = tx.value; startTy.value = ty.value; })
    .onUpdate((e) => {
      if (savedScale.value > 1.01) {
        tx.value = clampPan(startTx.value + e.translationX, width, scale.value);
        ty.value = clampPan(startTy.value + e.translationY, height, scale.value);
        return;
      }
      if (axis.value === 0) {
        if (Math.abs(e.translationX) > 12 && Math.abs(e.translationX) > Math.abs(e.translationY)) axis.value = 1;
        else if (Math.abs(e.translationY) > 12) axis.value = 2;
      }
      if (axis.value === 1) {
        const next = atIndex.value - Math.sign(e.translationX) * dir;
        const resist = next < 0 || next > count - 1 ? 0.3 : 1;
        pageX.value = e.translationX * resist;
      } else if (axis.value === 2) {
        dismissY.value = Math.max(0, e.translationY);
      }
    })
    .onEnd((e) => {
      if (savedScale.value > 1.01) return;
      if (axis.value === 1) {
        const delta = -Math.sign(pageX.value) * dir;
        const target = atIndex.value + delta;
        const far = Math.abs(pageX.value) > width * 0.22 || Math.abs(e.velocityX) > 700;
        if (far && target >= 0 && target <= count - 1) {
          pageX.value = withTiming(Math.sign(pageX.value) * width, { duration }, (done) => { if (done) scheduleOnRN(go, delta); });
        } else {
          pageX.value = withTiming(0, { duration: 200, easing: EASE });
        }
      } else if (axis.value === 2) {
        if (dismissY.value > 120 || e.velocityY > 900) scheduleOnRN(onClose);
        else dismissY.value = withTiming(0, { duration: 200, easing: EASE });
      }
    });

  const doubleTap = Gesture.Tap().numberOfTaps(2).onEnd((e) => {
    if (savedScale.value > 1.01) {
      scale.value = withTiming(1, { duration: 240, easing: EASE }); savedScale.value = 1;
      tx.value = withTiming(0, { duration: 240, easing: EASE }); ty.value = withTiming(0, { duration: 240, easing: EASE });
    } else {
      const s = 2.6;
      scale.value = withTiming(s, { duration: 240, easing: EASE }); savedScale.value = s;
      tx.value = withTiming(clampPan((width / 2 - e.x) * (s - 1), width, s), { duration: 240, easing: EASE });
      ty.value = withTiming(clampPan((height / 2 - e.y) * (s - 1), height, s), { duration: 240, easing: EASE });
    }
  });
  const singleTap = Gesture.Tap().numberOfTaps(1).onEnd(() => { scheduleOnRN(setChrome, (value: boolean) => !value); });
  const gesture = Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, singleTap));

  const backdrop = useAnimatedStyle(() => ({ opacity: interpolate(dismissY.value, [0, 300], [1, 0.25], Extrapolation.CLAMP) }));
  const stage = useAnimatedStyle(() => ({ transform: [{ translateY: dismissY.value }, { scale: interpolate(dismissY.value, [0, 400], [1, 0.86], Extrapolation.CLAMP) }] }));
  const pager = useAnimatedStyle(() => ({ transform: [{ translateX: pageX.value }] }));
  const chromeStyle = useAnimatedStyle(() => ({ opacity: chromeShown.value * interpolate(dismissY.value, [0, 120], [1, 0], Extrapolation.CLAMP) }));

  const current = photos[index]!;
  const uriFor = (photo: ViewerPhoto) => API_URL + journeysApi.photoPath(journeyId, photo.photoId);
  const headers = useMemo(() => authHeaders(cookie), [cookie]);

  async function download() {
    const target = (cacheDirectory ?? "") + "journey-" + current.photoId + ".jpg";
    const result = await downloadAsync(uriFor(current), target, { headers });
    if (result.status !== 200) throw new Error("download " + result.status);
    return result.uri;
  }
  async function save() {
    try {
      const permission = await checkGallerySavePermission(() => withExternalActivity(() => requestPermissionsAsync(true)));
      if (!permission.granted) { setNotice(t("photos.saveFailed")); return; }
      await Asset.create(await download());
      setNotice(t("photos.saved"));
    } catch { setNotice(t("photos.saveFailed")); }
  }
  async function share() {
    try {
      if (!(await Sharing.isAvailableAsync())) { setNotice(t("photos.shareFailed")); return; }
      const uri = await download();
      await withExternalActivity(() => Sharing.shareAsync(uri, { mimeType: "image/jpeg" }));
    } catch { setNotice(t("photos.shareFailed")); }
  }

  const author = people[current.stop.authorId];
  const emoji = moodEmoji(current.stop.mood);
  const locale = appLocale();
  const caption = current.stop.caption || current.stop.note;
  return <View style={{ flex: 1 }}>
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: "#07060B" }, backdrop]} />
    <GestureDetector gesture={gesture}>
      <Animated.View style={[StyleSheet.absoluteFill, stage]}>
        <Animated.View style={[StyleSheet.absoluteFill, pager]}>
          {[-1, 0, 1].map((offset) => {
            const photo = photos[index + offset];
            if (!photo) return null;
            return <PhotoPage key={photo.photoId + ":" + (index + offset)} uri={uriFor(photo)} headers={headers} label={photo.stop.place}
              left={offset * width * dir} width={width} active={offset === 0} tx={tx} ty={ty} scale={scale} />;
          })}
        </Animated.View>
      </Animated.View>
    </GestureDetector>

    <Animated.View pointerEvents={chrome ? "box-none" : "none"} style={[StyleSheet.absoluteFill, chromeStyle]}>
      <View style={[styles.top, { paddingTop: insets.top + 6 }]}>
        <PressableScale accessibilityRole="button" accessibilityLabel={t("app.close")} pressedScale={0.9} onPress={onClose} style={styles.icon}><Ionicons name="close" size={24} color="#fff" /></PressableScale>
        <Text style={styles.counter}>{count > 1 ? t("photos.counter", { index: index + 1, count }) : ""}</Text>
        <View style={{ flexDirection: "row" }}>
          <PressableScale accessibilityRole="button" accessibilityLabel={t("photos.save")} pressedScale={0.9} onPress={() => void save()} style={styles.icon}><Ionicons name="download-outline" size={22} color="#fff" /></PressableScale>
          <PressableScale accessibilityRole="button" accessibilityLabel={t("photos.share")} pressedScale={0.9} onPress={() => void share()} style={styles.icon}><Ionicons name="share-outline" size={22} color="#fff" /></PressableScale>
        </View>
      </View>
      <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]} pointerEvents="none">
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {author ? <PersonBadge person={author} size={22} title={personName(author, "")} /> : null}
          <Text style={styles.place} numberOfLines={1}>{current.stop.place}{emoji ? "  " + emoji : ""}</Text>
        </View>
        <Text style={styles.meta}>{formatDay(new Date(current.stop.at), locale)} · {formatClock(current.stop.at, locale)}</Text>
        {caption ? <Text style={styles.caption} numberOfLines={4}>{caption}</Text> : null}
        {count > 1 && count <= 20 ? <View style={styles.dots}>{photos.map((photo, i) => <View key={photo.photoId + i} style={[styles.dotItem, { opacity: i === index ? 1 : 0.35, width: i === index ? 16 : 6 }]} />)}</View> : null}
      </View>
    </Animated.View>
    {notice ? <View pointerEvents="none" style={[styles.notice, { bottom: insets.bottom + 120 }]}><Text style={styles.noticeText}>{notice}</Text></View> : null}
  </View>;
}

const styles = StyleSheet.create({
  page: { position: "absolute", top: 0, bottom: 0, left: 0, overflow: "hidden" },
  top: { position: "absolute", top: 0, start: 0, end: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 8, backgroundColor: "rgba(0,0,0,0.25)" },
  icon: { width: 46, height: 46, alignItems: "center", justifyContent: "center" },
  counter: { color: "#fff", fontWeight: "700", fontSize: 14 },
  bottom: { position: "absolute", bottom: 0, start: 0, end: 0, paddingHorizontal: 20, paddingTop: 30, gap: 4, backgroundColor: "rgba(0,0,0,0.38)" },
  place: { color: "#fff", fontWeight: "800", fontSize: 16, flexShrink: 1, textAlign: "left" },
  meta: { color: "rgba(255,255,255,0.72)", fontSize: 12, textAlign: "left" },
  caption: { color: "#fff", fontSize: 14, lineHeight: 20, marginTop: 6, textAlign: "left" },
  dots: { flexDirection: "row", gap: 5, justifyContent: "center", marginTop: 12 },
  dotItem: { height: 6, borderRadius: 3, backgroundColor: "#fff" },
  notice: { position: "absolute", alignSelf: "center", paddingHorizontal: 16, paddingVertical: 9, borderRadius: 18, backgroundColor: "rgba(20,18,28,0.9)" },
  noticeText: { color: "#fff", fontSize: 13, fontWeight: "600" },
});
