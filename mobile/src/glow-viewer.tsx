import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { Easing, FadeIn, FadeOut, SlideInDown, SlideOutDown, cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { GlowAvatar } from "./glow-avatar";
import { GlowCanvas } from "./glow-canvas";
import { GlowMusicActions, GlowMusicStage } from "./glow-music-stage";
import { EmojiPickerSheet } from "./emoji-picker";
import { glowsApi } from "./glows-api";
import { afterGlowRemoved, allDesignTexts, linkLabel, linksIn } from "./glow-layout";
import { GLOW_REACTIONS, firstUnseen, glowAge, glowDurationMs, hoursLeft, type GlowItem, type GlowPersonRow } from "./glows-model";
import { notifyGlowsChanged, sendGlowReply } from "./glows-store";
import { useReduceMotion } from "./motion";
import { useViewerChrome } from "./viewer-chrome";
import { isRTL, t } from "./i18n";

const mediaCache = new Map<string, { url: string; expires: number }>();

/**
 * The signed media link for a Glow, cached until shortly before it expires. retry() drops the
 * cached link and asks again (an expired or rejected link is the usual reason playback fails).
 */
function useGlowMedia(glow: GlowItem | undefined, enabled: boolean) {
  const id = glow?.id;
  const hasMedia = !!glow?.media;
  const [url, setUrl] = useState<string | null>(() => (id ? mediaCache.get(id)?.url ?? null : null));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setFailed(false);
    if (!id || !hasMedia) { setUrl(null); return; }
    const cached = mediaCache.get(id);
    if (cached && cached.expires > Date.now() + 60_000) { setUrl(cached.url); return; }
    setUrl(null);
    if (!enabled) return;
    let alive = true;
    void glowsApi.media(id).then((result) => {
      mediaCache.set(id, { url: result.url, expires: new Date(result.expiresAt).getTime() });
      if (alive) setUrl(result.url);
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [attempt, enabled, hasMedia, id]);
  const retry = useCallback(() => {
    if (id) mediaCache.delete(id);
    setAttempt((value) => value + 1);
  }, [id]);
  const fail = useCallback(() => setFailed(true), []);
  return { url, failed, retry, fail };
}

/** How long a Glow may take to load before the viewer offers a retry instead of a spinner. */
const LOAD_TIMEOUT_MS = 15_000;

function ProgressSegment({ index, current, progress }: { index: number; current: number; progress: SharedValue<number> }) {
  const fill = useAnimatedStyle(() => ({ width: (index < current ? 100 : index > current ? 0 : Math.min(1, Math.max(0, progress.value)) * 100) + "%" }));
  return <View style={styles.segment}><Animated.View style={[styles.segmentFill, fill]} /></View>;
}

function GlowPage({ row, glowIndex, active, paused, muted, size, calm, onVideoTime, onVideoEnd, onReady }: {
  row: GlowPersonRow; glowIndex: number; active: boolean; paused: boolean; muted: boolean; size: { width: number; height: number }; calm: boolean;
  onVideoTime?: (current: number, duration: number) => void; onVideoEnd?: () => void; onReady?: () => void;
}) {
  const glow = row.glows[glowIndex];
  const { url, failed, retry, fail } = useGlowMedia(glow, true);
  const [loaded, setLoaded] = useState(false);
  const retried = useRef(false);
  useEffect(() => { setLoaded(false); retried.current = false; }, [glow?.id]);
  useEffect(() => {
    if (active && glow && !glow.media) onReady?.();
  }, [active, glow, onReady]);
  useEffect(() => {
    if (active && failed) onReady?.();
  }, [active, failed, onReady]);
  // Never spin forever: after a while the page shows a retry and the bar runs again.
  useEffect(() => {
    if (!active || !glow?.media || loaded || failed) return;
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [active, fail, failed, glow?.media, loaded, url]);
  const ready = useCallback(() => { setLoaded(true); if (active) onReady?.(); }, [active, onReady]);
  const mediaError = useCallback(() => {
    // One silent retry with a fresh signed link, then a visible retry button.
    if (!retried.current) { retried.current = true; retry(); return; }
    fail();
  }, [fail, retry]);
  if (!glow) return null;
  return <GlowCanvas design={glow.design} kind={glow.kind} mediaUri={failed ? null : url} size={size} playing={active && !paused} calm={calm || !active} muted={muted}
    onVideoTime={active ? onVideoTime : undefined} onVideoEnd={active ? onVideoEnd : undefined} onMediaReady={ready} onMediaError={mediaError}>
    {glow.media && !failed && (!url || !loaded) ? <View pointerEvents="none" style={styles.loading}><ActivityIndicator color="#FFFFFF" /></View> : null}
    {glow.design.music ? <GlowMusicStage glowId={glow.id} music={glow.design.music} active={active} paused={paused} muted={muted} size={size} /> : null}
    {failed ? <View pointerEvents="box-none" style={styles.loading}>
      <Text style={styles.failed}>{t("glows.mediaFailed")}</Text>
      <Pressable accessibilityRole="button" onPress={() => { retried.current = false; setLoaded(false); retry(); }} style={styles.retry}>
        <Ionicons name="refresh" size={16} color="#0B0820" />
        <Text style={styles.retryText}>{t("glows.retry")}</Text>
      </Pressable>
    </View> : null}
  </GlowCanvas>;
}

/**
 * Full-screen Glow viewer: progress bars, tap to step, hold to pause, swipe sideways between
 * people and down to close. Viewers react or reply (into the encrypted chat); owners see who
 * viewed and can delete. Transitions are timed sine/cubic curves, never springs.
 */
export function GlowViewer({ rows: initialRows, startPerson, cookie, myUserId, myAvatarUrl, onClose }: { rows: GlowPersonRow[]; startPerson: number; cookie: string; myUserId: string; myAvatarUrl?: string | null; onClose: () => void }) {
  const chrome = useViewerChrome();
  const { width, height } = useWindowDimensions();
  const size = useMemo(() => ({ width, height }), [height, width]);
  const calm = useReduceMotion();
  const dir = isRTL() ? -1 : 1;
  const [rows, setRows] = useState(initialRows);
  const [person, setPerson] = useState(startPerson);
  const [glowIndex, setGlowIndex] = useState(() => (initialRows[startPerson]?.person.id === myUserId ? 0 : firstUnseen(initialRows[startPerson]!)));
  const [hold, setHold] = useState(false);
  const [typing, setTyping] = useState(false);
  const [ready, setReady] = useState(false);
  const [viewers, setViewers] = useState<{ person: GlowPersonRow["person"]; viewedAt: string; reaction: string | null }[] | null>(null);
  const [showViewers, setShowViewers] = useState(false);
  const [reply, setReply] = useState("");
  const [toast, setToast] = useState("");
  const [muted, setMuted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [burst, setBurst] = useState<{ emoji: string; key: number } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const progress = useSharedValue(0);
  const pageX = useSharedValue(-startPerson * width * dir);
  const dragY = useSharedValue(0);
  const viewed = useRef(new Set<string>());

  const row = rows[person];
  const glow = row?.glows[glowIndex];
  const isOwner = row?.person.id === myUserId;
  const paused = hold || typing || showViewers || confirming || !ready;
  const duration = glow ? glowDurationMs(glow) : 5000;

  const close = useCallback(() => onClose(), [onClose]);

  const goTo = useCallback((nextPerson: number, nextGlow: number | "resume") => {
    const target = rows[nextPerson];
    if (!target) { close(); return; }
    progress.value = 0;
    setReady(false);
    if (nextPerson !== person) {
      pageX.value = withTiming(-nextPerson * width * dir, { duration: 300, easing: Easing.out(Easing.cubic) }, (done) => {
        if (done) runOnJS(setPerson)(nextPerson);
      });
      setGlowIndex(nextGlow === "resume" ? (target.person.id === myUserId ? 0 : firstUnseen(target)) : nextGlow);
    } else {
      setGlowIndex(nextGlow === "resume" ? 0 : nextGlow);
    }
  }, [close, dir, myUserId, pageX, person, progress, rows, width]);

  const next = useCallback(() => {
    if (!row) return;
    if (glowIndex + 1 < row.glows.length) goTo(person, glowIndex + 1);
    else if (person + 1 < rows.length) goTo(person + 1, "resume");
    else close();
  }, [close, glowIndex, goTo, person, row, rows.length]);

  const previous = useCallback(() => {
    if (glowIndex > 0) goTo(person, glowIndex - 1);
    else if (person > 0) goTo(person - 1, Math.max(0, (rows[person - 1]?.glows.length ?? 1) - 1));
    else { progress.value = 0; setReady(false); setTimeout(() => setReady(true), 0); }
  }, [glowIndex, goTo, person, progress, rows]);

  // Timed Glows (text, photo, sketch) run their bar on the UI thread; video drives it from playback.
  useEffect(() => {
    if (!glow || glow.kind === "video") return;
    if (paused) { cancelAnimation(progress); return; }
    const remaining = Math.max(200, (1 - progress.value) * duration);
    progress.value = withTiming(1, { duration: remaining, easing: Easing.linear }, (done) => {
      if (done) runOnJS(next)();
    });
    return () => cancelAnimation(progress);
  }, [duration, glow, next, paused, progress]);

  useEffect(() => {
    if (!glow || isOwner || viewed.current.has(glow.id)) return;
    viewed.current.add(glow.id);
    void glowsApi.view(glow.id).catch(() => undefined);
    setRows((current) => current.map((r, i) => (i === person ? { ...r, glows: r.glows.map((g) => (g.id === glow.id ? { ...g, seen: true } : g)) } : r)));
  }, [glow, isOwner, person]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 2200);
    return () => clearTimeout(timer);
  }, [toast]);

  // The bar follows the video's own clock, eased between the player's time updates.
  const mediaSeconds = glow?.media?.durationSec ?? 0;
  const onVideoTime = useCallback((current: number, total: number) => {
    const length = total > 0 ? total : mediaSeconds;
    if (length > 0) progress.value = withTiming(Math.min(1, current / length), { duration: 120, easing: Easing.linear });
  }, [mediaSeconds, progress]);
  const onReady = useCallback(() => setReady(true), []);

  function tapAt(x: number) {
    const leftSide = x < width * 0.3;
    const back = dir === 1 ? leftSide : x > width * 0.7;
    if (back) previous();
    else next();
  }

  const pan = Gesture.Pan().minDistance(12)
    .onUpdate((event) => {
      if (Math.abs(event.translationX) > Math.abs(event.translationY)) {
        pageX.value = -person * width * dir + event.translationX;
      } else if (event.translationY > 0) {
        dragY.value = event.translationY;
      }
    })
    .onEnd((event) => {
      const horizontal = Math.abs(event.translationX) > Math.abs(event.translationY);
      if (horizontal) {
        const swipe = event.translationX * dir;
        const fast = Math.abs(event.velocityX) > 700;
        if ((swipe < -width * 0.22 || (fast && swipe < 0)) && person + 1 < rows.length) { runOnJS(goTo)(person + 1, "resume"); return; }
        if ((swipe > width * 0.22 || (fast && swipe > 0)) && person > 0) { runOnJS(goTo)(person - 1, "resume"); return; }
        pageX.value = withTiming(-person * width * dir, { duration: 240, easing: Easing.out(Easing.cubic) });
      } else if (event.translationY > 130 || event.velocityY > 900) {
        dragY.value = withTiming(height, { duration: 220, easing: Easing.in(Easing.quad) }, () => runOnJS(close)());
      } else {
        dragY.value = withTiming(0, { duration: 220, easing: Easing.out(Easing.cubic) });
      }
    });
  const tap = Gesture.Tap().maxDuration(250).onEnd((event, success) => { if (success) runOnJS(tapAt)(event.x); });
  const longPress = Gesture.LongPress().minDuration(200)
    .onStart(() => runOnJS(setHold)(true))
    .onFinalize(() => runOnJS(setHold)(false));
  const gesture = Gesture.Race(pan, Gesture.Exclusive(longPress, tap));

  const pagesStyle = useAnimatedStyle(() => ({ transform: [{ translateX: pageX.value }] }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }, { scale: 1 - Math.min(0.12, dragY.value / (height * 4)) }],
    borderRadius: Math.min(28, dragY.value / 6),
    opacity: 1 - Math.min(0.4, dragY.value / (height * 1.5)),
  }));
  const chromeStyle = useAnimatedStyle(() => ({ opacity: withTiming(hold ? 0 : 1, { duration: 180 }) }), [hold]);

  async function react(emoji: string) {
    if (!glow) return;
    const nextReaction = glow.myReaction === emoji ? null : emoji;
    setBurst(nextReaction ? { emoji, key: Date.now() } : null);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setRows((current) => current.map((r, i) => (i === person ? { ...r, glows: r.glows.map((g) => (g.id === glow.id ? { ...g, myReaction: nextReaction } : g)) } : r)));
    await glowsApi.react(glow.id, nextReaction).catch(() => undefined);
  }

  async function sendReply() {
    if (!glow || !row || !reply.trim()) return;
    const text = reply;
    setReply("");
    try {
      await sendGlowReply(cookie, row.person, glow, text);
      setToast(t("glows.replySent"));
    } catch {
      setReply(text);
      setToast(t("glows.replyFailed"));
    }
  }

  async function openViewers() {
    if (!glow) return;
    setShowViewers(true);
    setViewers(null);
    try { setViewers((await glowsApi.viewers(glow.id)).viewers); } catch { setViewers([]); }
  }

  // The confirmation is drawn inside the viewer's own Modal. The app's Alert override renders
  // its card in the main window, which sits underneath this Modal, so it could never be seen.
  function askDelete() {
    if (!glow) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setConfirming(true);
  }

  async function deleteGlow() {
    if (!glow || deleting) return;
    const id = glow.id;
    setDeleting(true);
    try {
      await glowsApi.remove(id);
    } catch {
      setDeleting(false);
      setConfirming(false);
      setToast(t("glows.deleteFailed"));
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    mediaCache.delete(id);
    notifyGlowsChanged();
    setDeleting(false);
    setConfirming(false);
    const after = afterGlowRemoved(rows, person, id, glowIndex);
    if (after.close) { close(); return; }
    setRows(after.rows);
    progress.value = 0;
    setReady(false);
    setGlowIndex(after.glowIndex);
    setToast(t("glows.deleted"));
  }

  function openLink(href: string) {
    setHold(true);
    void Linking.openURL(href).catch(() => setToast(t("glows.linkFailed"))).finally(() => setHold(false));
  }

  if (!row || !glow) return null;
  // Links typed in the text or caption, plus the link chip older Glows carried.
  const links = linksIn(...allDesignTexts(glow.design), glow.design.link ?? "");
  const name = isOwner ? t("glows.you") : row.person.displayName || row.person.username;
  const age = glowAge(glow.createdAt);
  const ageText = age.unit === "now" ? t("glows.justNow") : age.unit === "m" ? t("glows.minutesAgo", { n: age.n }) : t("glows.hoursAgo", { n: age.n });
  const pages = [person - 1, person, person + 1].filter((i) => i >= 0 && i < rows.length);

  return <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => { if (confirming) { if (!deleting) setConfirming(false); } else close(); }}>
    <GestureHandlerRootView style={styles.root}>
      <Animated.View style={[styles.sheet, sheetStyle]}>
        <GestureDetector gesture={gesture}>
          <Animated.View style={[StyleSheet.absoluteFill, styles.ltr, pagesStyle]}>
            {pages.map((index) => <View key={rows[index]!.person.id} style={[styles.page, { left: index * width * dir, width, height }]}>
              <GlowPage row={rows[index]!} glowIndex={index === person ? glowIndex : (rows[index]!.person.id === myUserId ? 0 : firstUnseen(rows[index]!))} active={index === person}
                paused={paused} muted={muted} size={size} calm={calm} onVideoTime={onVideoTime} onVideoEnd={next} onReady={onReady} />
            </View>)}
          </Animated.View>
        </GestureDetector>

        <Animated.View pointerEvents="box-none" style={[styles.header, { paddingTop: chrome.paddingTop + 6 }, chromeStyle]}>
          <View style={styles.bars}>{row.glows.map((g, index) => <ProgressSegment key={g.id} index={index} current={glowIndex} progress={progress} />)}</View>
          <View style={styles.who}>
            <GlowAvatar person={isOwner && myAvatarUrl !== undefined ? { ...row.person, avatarUrl: myAvatarUrl } : row.person} size={34} radius={12} style={styles.avatar} textStyle={styles.avatarText} />
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>{name}</Text>
              <Text style={styles.meta}>{ageText} · {t("glows.hoursLeft", { hours: hoursLeft(glow.expiresAt) })}</Text>
            </View>
            {glow.kind === "video" ? <Pressable accessibilityRole="button" accessibilityLabel={t(muted ? "glows.unmute" : "glows.mute")} onPress={() => setMuted((value) => !value)} style={styles.round}><Ionicons name={muted ? "volume-mute" : "volume-high"} size={19} color="#FFFFFF" /></Pressable> : null}
            {isOwner ? <Pressable accessibilityRole="button" accessibilityLabel={t("glows.deleteGlow")} onPress={askDelete} style={styles.round}><Ionicons name="trash-outline" size={19} color="#FFFFFF" /></Pressable> : null}
            <Pressable accessibilityRole="button" accessibilityLabel={t("glows.close")} onPress={close} style={styles.round}><Ionicons name="close" size={22} color="#FFFFFF" /></Pressable>
          </View>
        </Animated.View>

        {burst ? <Animated.Text key={burst.key} entering={FadeIn.duration(200)} exiting={FadeOut.duration(400)} style={styles.burst} onLayout={() => setTimeout(() => setBurst(null), 900)}>{burst.emoji}</Animated.Text> : null}
        {toast ? <Animated.Text entering={FadeIn.duration(200)} exiting={FadeOut.duration(200)} style={[styles.toast, { top: chrome.paddingTop + 74 }]}>{toast}</Animated.Text> : null}

        <KeyboardAvoidingView behavior="padding" style={styles.footerWrap} pointerEvents="box-none">
          <Animated.View style={[styles.footer, { paddingBottom: chrome.paddingBottom + 12 }, chromeStyle]}>
            {glow.design.music ? <GlowMusicActions glowId={glow.id} music={glow.design.music} onBusy={setTyping} /> : null}
            {links.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.links}>
              {links.map((link) => <Pressable key={link.href} accessibilityRole="link" accessibilityLabel={t("glows.openLink") + " " + linkLabel(link.href)} onPress={() => openLink(link.href)} style={styles.linkButton}>
                <Ionicons name="link" size={15} color="#0B0820" /><Text style={styles.linkText} numberOfLines={1}>{linkLabel(link.href)}</Text>
              </Pressable>)}
            </ScrollView> : null}
            {isOwner ? <Pressable accessibilityRole="button" onPress={() => void openViewers()} style={styles.seenBy}>
              <Ionicons name="eye-outline" size={18} color="#FFFFFF" />
              <Text style={styles.seenText}>{t("glows.seenBy", { count: glow.viewCount ?? 0 })}</Text>
            </Pressable> : <>
              <View style={styles.reactions}>{GLOW_REACTIONS.map((emoji) => <Pressable key={emoji} accessibilityRole="button" accessibilityLabel={t("glows.react") + " " + emoji} onPress={() => void react(emoji)} style={[styles.reaction, { width: 34 }, glow.myReaction === emoji && styles.reactionOn]}><Text style={styles.reactionText}>{emoji}</Text></Pressable>)}
                {/* Any emoji: "+" opens the full picker; a custom reaction shows in its place. */}
                {(() => { const custom = glow.myReaction && !(GLOW_REACTIONS as readonly string[]).includes(glow.myReaction) ? glow.myReaction : null; return <Pressable accessibilityRole="button" accessibilityLabel={custom ? t("glows.react") + " " + custom : t("emoji.moreReactions")} onPress={() => { setPickerOpen(true); setTyping(true); }} style={[styles.reaction, { width: 34 }, custom ? styles.reactionOn : null]}>{custom ? <Text style={styles.reactionText}>{custom}</Text> : <Ionicons name="add" size={24} color="#FFFFFF" />}</Pressable>; })()}</View>
              <EmojiPickerSheet open={pickerOpen} title={t("emoji.moreReactions")} onClose={() => { setPickerOpen(false); setTyping(false); }} onPick={(emoji) => void react(emoji)} />
              <View style={styles.replyRow}>
                <TextInput value={reply} onChangeText={setReply} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} placeholder={t("glows.reply", { name })} placeholderTextColor="rgba(255,255,255,0.6)" style={styles.replyInput} maxLength={1000} onSubmitEditing={() => void sendReply()} returnKeyType="send" />
                {reply.trim() ? <Pressable accessibilityRole="button" accessibilityLabel={t("reply")} onPress={() => void sendReply()} style={styles.send}><Ionicons name="arrow-up" size={18} color="#0B0820" /></Pressable> : null}
              </View>
            </>}
          </Animated.View>
        </KeyboardAvoidingView>
      </Animated.View>

      {confirming ? <View style={[StyleSheet.absoluteFill, { zIndex: 200, elevation: 200 }]} collapsable={false}>
        <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(160)} style={StyleSheet.absoluteFill}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("cancel")} style={styles.confirmScrim} onPress={() => { if (!deleting) setConfirming(false); }} />
        </Animated.View>
        <Animated.View entering={SlideInDown.duration(260).easing(Easing.out(Easing.cubic))} exiting={SlideOutDown.duration(200).easing(Easing.in(Easing.cubic))} style={[styles.confirmSheet, { paddingBottom: chrome.paddingBottom + 16 }]} accessibilityViewIsModal>
          <View style={styles.confirmIcon}><Ionicons name="trash-outline" size={22} color="#F43F5E" /></View>
          <Text style={styles.confirmTitle}>{t("glows.deleteConfirm")}</Text>
          <Text style={styles.confirmDetail}>{t("glows.deleteDetail")}</Text>
          <Pressable accessibilityRole="button" disabled={deleting} onPress={() => void deleteGlow()} style={({ pressed }) => [styles.confirmDelete, pressed && { opacity: 0.85 }]}>
            {deleting ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.confirmDeleteText}>{t("glows.deleteGlow")}</Text>}
          </Pressable>
          <Pressable accessibilityRole="button" disabled={deleting} onPress={() => setConfirming(false)} style={({ pressed }) => [styles.confirmCancel, pressed && { opacity: 0.7 }]}>
            <Text style={styles.confirmCancelText}>{t("cancel")}</Text>
          </Pressable>
        </Animated.View>
      </View> : null}

      <Modal visible={showViewers} transparent animationType="slide" statusBarTranslucent onRequestClose={() => setShowViewers(false)}>
        <Pressable style={styles.scrim} onPress={() => setShowViewers(false)} />
        <View style={[styles.viewerSheet, { paddingBottom: chrome.paddingBottom + 16 }]}>
          <View style={styles.grabber} />
          <Text style={styles.sheetTitle}>{t("glows.seenByTitle")}</Text>
          {viewers === null ? <ActivityIndicator color="#A855F7" style={{ marginVertical: 24 }} /> : viewers.length === 0 ? <Text style={styles.sheetEmpty}>{t("glows.noViews")}</Text> : <ScrollView style={{ maxHeight: 380 }}>
            {viewers.map((v) => <View key={v.person.id} style={styles.viewerRow}>
              <GlowAvatar person={v.person} size={36} radius={13} style={styles.viewerDot} textStyle={styles.viewerInitial} />
              <View style={{ flex: 1 }}><Text style={styles.viewerName}>{v.person.displayName || v.person.username}</Text><Text style={styles.viewerSub}>@{v.person.username}</Text></View>
              {v.reaction ? <Text style={{ fontSize: 22 }}>{v.reaction}</Text> : null}
            </View>)}
          </ScrollView>}
        </View>
      </Modal>
    </GestureHandlerRootView>
  </Modal>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "rgba(0,0,0,0.85)" },
  sheet: { flex: 1, overflow: "hidden", backgroundColor: "#05060F" },
  page: { position: "absolute", top: 0 },
  ltr: { direction: "ltr" },
  loading: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  failed: { textAlign: "center", color: "#FFFFFF", backgroundColor: "rgba(0,0,0,0.4)", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14, overflow: "hidden" },
  header: { position: "absolute", left: 0, right: 0, top: 0, paddingHorizontal: 10 },
  bars: { flexDirection: "row", gap: 4, marginBottom: 10 },
  segment: { flex: 1, height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.3)", overflow: "hidden" },
  segmentFill: { height: 3, borderRadius: 2, backgroundColor: "#FFFFFF", shadowColor: "#FFFFFF", shadowOpacity: 0.8, shadowRadius: 4 },
  who: { flexDirection: "row", alignItems: "center", gap: 10 },
  avatar: { width: 36, height: 36, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.22)", borderWidth: 1, borderColor: "rgba(255,255,255,0.5)" },
  avatarText: { color: "#FFFFFF", fontWeight: "800" },
  name: { color: "#FFFFFF", fontWeight: "800", fontSize: 15, textShadowColor: "rgba(0,0,0,0.4)", textShadowRadius: 6 },
  meta: { color: "rgba(255,255,255,0.8)", fontSize: 12 },
  round: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(10,8,26,0.4)" },
  burst: { position: "absolute", alignSelf: "center", top: "40%", fontSize: 96 },
  toast: { position: "absolute", alignSelf: "center", color: "#FFFFFF", backgroundColor: "rgba(10,8,26,0.75)", paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, overflow: "hidden", fontWeight: "600" },
  footerWrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  footer: { paddingHorizontal: 12, gap: 10 },
  links: { flexGrow: 1, justifyContent: "center", gap: 8, paddingHorizontal: 4 },
  linkButton: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: "#FFFFFF", maxWidth: 260 },
  linkText: { color: "#0B0820", fontWeight: "700", flexShrink: 1 },
  retry: { marginTop: 12, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, backgroundColor: "#FFFFFF" },
  retryText: { color: "#0B0820", fontWeight: "700" },
  confirmScrim: { flex: 1, backgroundColor: "rgba(3,2,12,0.55)" },
  confirmSheet: { position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: "#14112A", borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 22, paddingTop: 22, alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.18)" },
  confirmIcon: { width: 48, height: 48, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(244,63,94,0.14)", marginBottom: 12 },
  confirmTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "800", textAlign: "center" },
  confirmDetail: { color: "rgba(255,255,255,0.72)", fontSize: 14, lineHeight: 20, textAlign: "center", marginTop: 6, marginBottom: 18 },
  confirmDelete: { alignSelf: "stretch", height: 50, borderRadius: 25, backgroundColor: "#F43F5E", alignItems: "center", justifyContent: "center" },
  confirmDeleteText: { color: "#FFFFFF", fontWeight: "800", fontSize: 15 },
  confirmCancel: { alignSelf: "stretch", height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", marginTop: 8 },
  confirmCancelText: { color: "#FFFFFF", fontWeight: "700", fontSize: 15 },
  seenBy: { alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, backgroundColor: "rgba(10,8,26,0.55)" },
  seenText: { color: "#FFFFFF", fontWeight: "700" },
  reactions: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 4 },
  reaction: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  reactionOn: { backgroundColor: "rgba(255,255,255,0.28)" },
  reactionText: { fontSize: 24 },
  replyRow: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 24, borderWidth: 1, borderColor: "rgba(255,255,255,0.45)", backgroundColor: "rgba(10,8,26,0.35)", paddingStart: 16, paddingEnd: 5, minHeight: 46 },
  replyInput: { flex: 1, color: "#FFFFFF", fontSize: 15, paddingVertical: 10 },
  send: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.3)" },
  viewerSheet: { backgroundColor: "#FFFFFF", borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 18, paddingTop: 10 },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: "rgba(17,24,39,0.18)", marginBottom: 12 },
  sheetTitle: { fontSize: 19, fontWeight: "800", color: "#111827", marginBottom: 8 },
  sheetEmpty: { color: "#6B7280", marginVertical: 18 },
  viewerRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  viewerDot: { width: 36, height: 36, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "#EDE9FE" },
  viewerInitial: { color: "#6D28D9", fontWeight: "800" },
  viewerName: { color: "#111827", fontWeight: "700", fontSize: 15 },
  viewerSub: { color: "#6B7280", fontSize: 12 },
});
