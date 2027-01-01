import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import React, { useEffect, useMemo, useState } from "react";
import { AppState, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { cancelAnimation, Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withRepeat, withTiming, type EntryExitAnimationFunction } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RTCView } from "react-native-webrtc";
import { formatCallDuration, layoutControls } from "./call-controls-layout";
import { PressableScale, useReduceMotion } from "./motion";
import { NeonOrbs } from "./neon-orbs";
import { t } from "./i18n";
import { GroupCallGrid } from "./group-call-grid";
import type { GroupTileModel } from "./group-call-logic";
import { breathRing, breathRuns, BREATH_HALF_MS, callEnterSpec, callExitSpec } from "./call-motion";

export type CallControl = {
  id: string;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  active?: boolean;
  onPress: () => void;
};

type Props = {
  title: string;
  status: string;
  mode: "audio" | "video";
  incoming: boolean;
  connectedAt: number | null;
  remoteUrl: string | null;
  localUrl: string | null;
  cameraOn: boolean;
  groupTiles: { id: string; url: string }[];
  /** Group calls: tiles with names, photos, mute/camera and speaking state. */
  group?: { tiles: GroupTileModel[]; renderVideo: boolean } | null;
  controls: CallControl[];
  pip: boolean;
  onMinimize: () => void;
  onAnswer: () => void;
  onDecline: () => void;
  onEnd: () => void;
  /** Group calls: "Leave" while others stay on the call. */
  endLabel?: string;
};

function initials(title: string) {
  const parts = title.trim().split(/\s+/).filter(Boolean);
  return (parts[0]?.[0] ?? "?").toUpperCase() + (parts[1]?.[0] ?? "").toUpperCase();
}

/** Elapsed call time (m:ss, h:mm:ss past an hour) since `since`, ticking every second; null before connecting. */
export function useCallClock(since: number | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!since) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return since ? formatCallDuration(Math.max(0, now - since)) : null;
}

const easeOut = Easing.out(Easing.cubic);

/** Smooth entrance: fade in while settling from slightly larger. Timing only, never a spring. */
function callEntering(reduce: boolean): EntryExitAnimationFunction {
  const spec = callEnterSpec(reduce);
  return (() => {
    "worklet";
    const timing = (to: number) => withTiming(to, { duration: spec.duration, easing: easeOut });
    return {
      initialValues: { opacity: 0, transform: [{ scale: spec.fromScale }] },
      animations: { opacity: timing(1), transform: [{ scale: timing(1) }] },
    };
  }) as EntryExitAnimationFunction;
}

function callExiting(reduce: boolean): EntryExitAnimationFunction {
  const spec = callExitSpec(reduce);
  return (() => {
    "worklet";
    return {
      initialValues: { opacity: 1 },
      animations: { opacity: withTiming(0, { duration: spec.duration, easing: Easing.in(Easing.cubic) }) },
    };
  }) as EntryExitAnimationFunction;
}

/** True while the app is in the foreground, so loops stop when the screen can't be seen. */
function useAppActive() {
  const [active, setActive] = useState(AppState.currentState === "active");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setActive(state === "active"));
    return () => sub.remove();
  }, []);
  return active;
}

/** A glowing portrait of whoever is on the other end, with a slow, calm breathing glow. */
function Presence({ title, size, live }: { title: string; size: number; live: boolean }) {
  const breath = useSharedValue(0);
  const reduce = useReduceMotion();
  const appActive = useAppActive();
  // Runs on the UI thread, eases in and out and reverses, so it never snaps back. Paused in the background.
  const runs = breathRuns({ reduceMotion: reduce, appActive, visible: true });
  useEffect(() => {
    cancelAnimation(breath);
    if (!runs) { breath.value = withTiming(0.5, { duration: 300 }); return; }
    breath.value = 0;
    breath.value = withRepeat(withTiming(1, { duration: live ? BREATH_HALF_MS : BREATH_HALF_MS * 0.75, easing: Easing.inOut(Easing.sin) }), -1, true);
    return () => cancelAnimation(breath);
  }, [breath, live, runs]);
  const ring = useAnimatedStyle(() => {
    const look = breathRing(breath.value);
    return { opacity: look.opacity, transform: [{ scale: look.scale }] };
  });
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Animated.View style={[styles.ring, { width: size, height: size, borderRadius: size / 2 }, ring]} />
      <View style={[styles.portrait, { width: size, height: size, borderRadius: size / 2 }]}>
        <Text style={[styles.initials, { fontSize: size * 0.34 }]}>{initials(title)}</Text>
      </View>
    </View>
  );
}

function ControlButton({ control, size, danger = false, accept = false }: { control: CallControl; size: number; danger?: boolean; accept?: boolean }) {
  return (
    <View style={[styles.controlCell, { width: Math.max(size, 64) }]}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={control.label}
        accessibilityState={{ selected: Boolean(control.active) }}
        haptic
        pressedScale={0.88}
        onPress={control.onPress}
        style={[styles.control, { width: size, height: size, borderRadius: size / 2 }, control.active && styles.controlActive, danger && styles.danger, accept && styles.accept]}
      >
        <Ionicons name={control.icon} size={Math.round(size * 0.4)} color={control.active ? "#05060F" : "#FFFFFF"} />
      </PressableScale>
      <Text numberOfLines={1} style={styles.controlLabel}>{control.label}</Text>
    </View>
  );
}

/**
 * The call. Neon orbs drift behind everything; video sits in a glowing frame; the control bar
 * always fits the screen (extra actions fold into More); and in picture-in-picture the whole
 * screen collapses to the remote video or the caller's glowing portrait.
 */
export function CallScreen(props: Props) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduce = useReduceMotion();
  const clock = useCallClock(props.connectedAt);
  const [moreOpen, setMoreOpen] = useState(false);
  const layout = useMemo(() => layoutControls(props.controls, width), [props.controls, width]);
  const status = clock ?? props.status;
  const group = props.group ?? null;
  const hasVideo = props.mode === "video" && (Boolean(props.remoteUrl) || props.groupTiles.length > 0 || Boolean(group));

  if (props.pip) {
    return (
      <View style={styles.pipRoot}>
        <NeonOrbs calm={reduce} count={3} />
        {group ? (
          <GroupCallGrid tiles={group.tiles} video={props.mode === "video"} renderVideo={group.renderVideo} />
        ) : hasVideo && props.remoteUrl ? <RTCView streamURL={props.remoteUrl} style={StyleSheet.absoluteFill} objectFit="cover" /> : (
          <View style={styles.pipCenter}>
            <Presence title={props.title} size={64} live={Boolean(props.connectedAt)} />
            <Text numberOfLines={1} style={styles.pipName}>{props.title}</Text>
            <Text style={styles.pipStatus}>{status}</Text>
          </View>
        )}
      </View>
    );
  }

  const more: CallControl = { id: "more", icon: "ellipsis-horizontal", label: t("callScreen.more"), active: moreOpen, onPress: () => setMoreOpen((open) => !open) };
  return (
    <Animated.View entering={callEntering(reduce)} exiting={callExiting(reduce)} style={styles.root} accessibilityViewIsModal>
      <NeonOrbs calm={reduce} />
      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <PressableScale accessibilityRole="button" accessibilityLabel={t("callScreen.pictureInPicture")} haptic pressedScale={0.88} onPress={props.onMinimize} style={styles.topButton}>
          <Ionicons name="contract-outline" size={20} color="#FFFFFF" />
        </PressableScale>
        <View style={styles.secure}><Ionicons name="lock-closed" size={11} color="#86EFAC" /><Text style={styles.secureText}>{t("callScreen.endToEndEncrypted")}</Text></View>
        <View style={styles.topButtonSpacer} />
      </View>

      {group ? (
        <View style={styles.videoStage}>
          <GroupCallGrid tiles={group.tiles} video={props.mode === "video"} renderVideo={group.renderVideo} />
          <View style={styles.groupCaption}><Text numberOfLines={1} style={styles.videoName}>{props.title}</Text><Text style={styles.videoStatus}>{status}</Text></View>
        </View>
      ) : hasVideo ? (
        <View style={styles.videoStage}>
          <View style={styles.videoFrame}>
            {props.remoteUrl ? <RTCView streamURL={props.remoteUrl} style={StyleSheet.absoluteFill} objectFit="cover" /> : null}
            {props.groupTiles.length ? (
              <View style={styles.grid}>{props.groupTiles.map((tile) => <RTCView key={tile.id} streamURL={tile.url} style={styles.tile} objectFit="cover" />)}</View>
            ) : null}
            <View style={styles.videoCaption}><Text numberOfLines={1} style={styles.videoName}>{props.title}</Text><Text style={styles.videoStatus}>{status}</Text></View>
          </View>
        </View>
      ) : (
        <View style={styles.presenceStage}>
          <Presence title={props.title} size={Math.min(168, width * 0.42)} live={Boolean(props.connectedAt)} />
          <Text numberOfLines={2} style={styles.name}>{props.title}</Text>
          <Text style={styles.status} accessibilityLiveRegion="polite">{status}</Text>
        </View>
      )}
      {!group && props.mode === "video" && props.localUrl && props.cameraOn ? (
        <Animated.View entering={FadeIn} style={[styles.self, { top: insets.top + 64 }]}>
          <RTCView streamURL={props.localUrl} style={StyleSheet.absoluteFill} objectFit="cover" mirror zOrder={1} />
        </Animated.View>
      ) : null}

      {moreOpen && layout.overflow.length ? (
        <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(140)} style={[styles.moreSheet, { bottom: insets.bottom + layout.size + 64 }]}>
          {layout.overflow.map((control) => (
            <PressableScale key={control.id} accessibilityRole="button" accessibilityLabel={control.label} pressedScale={0.97} onPress={() => { setMoreOpen(false); control.onPress(); }} style={styles.moreRow}>
              <Ionicons name={control.icon} size={18} color={control.active ? "#67E8F9" : "#FFFFFF"} />
              <Text style={styles.moreText}>{control.label}</Text>
            </PressableScale>
          ))}
        </Animated.View>
      ) : null}

      <View style={[styles.bar, { paddingBottom: insets.bottom + 14 }]}>
        <BlurView pointerEvents="none" intensity={30} tint="dark" style={StyleSheet.absoluteFill} />
        {props.incoming ? (
          <View style={styles.answerRow}>
            <ControlButton control={{ id: "decline", icon: "close", label: t("callScreen.decline"), onPress: props.onDecline }} size={68} danger />
            <ControlButton control={{ id: "answer", icon: props.mode === "video" ? "videocam" : "call", label: t("callScreen.answer"), onPress: props.onAnswer }} size={68} accept />
          </View>
        ) : (
          <View style={[styles.controlRow, { gap: layout.gap }]}>
            {layout.visible.map((control) => <ControlButton key={control.id} control={control} size={layout.size} />)}
            {layout.overflow.length ? <ControlButton control={more} size={layout.size} /> : null}
            <ControlButton control={{ id: "end", icon: "call", label: props.endLabel ?? t("callScreen.end"), onPress: props.onEnd }} size={layout.size} danger />
          </View>
        )}
      </View>
    </Animated.View>
  );
}

const glass = "rgba(255,255,255,0.12)";
const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, backgroundColor: "#05060F", zIndex: 1000, elevation: 1000 },
  pipRoot: { ...StyleSheet.absoluteFill, backgroundColor: "#05060F", zIndex: 1000, elevation: 1000, overflow: "hidden" },
  pipCenter: { flex: 1, alignItems: "center", justifyContent: "center", padding: 8, gap: 4 },
  pipName: { color: "#FFFFFF", fontSize: 13, fontWeight: "700", maxWidth: "92%" },
  pipStatus: { color: "#A5F3FC", fontSize: 11, fontVariant: ["tabular-nums"] },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18 },
  topButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: glass, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.25)" },
  topButtonSpacer: { width: 42 },
  secure: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: "rgba(20,48,36,0.55)" },
  secureText: { color: "#D1FAE5", fontSize: 11, fontWeight: "600" },
  presenceStage: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, paddingHorizontal: 24 },
  ring: { position: "absolute", borderWidth: 2, borderColor: "#67E8F9" },
  portrait: { backgroundColor: "rgba(30,24,58,0.85)", alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: "rgba(103,232,249,0.7)", shadowColor: "#22D3EE", shadowOpacity: 0.8, shadowRadius: 24, shadowOffset: { width: 0, height: 0 }, elevation: 12 },
  initials: { color: "#F4F7FF", fontFamily: "Georgia" },
  name: { color: "#FFFFFF", fontSize: 30, fontFamily: "Georgia", textAlign: "center", marginTop: 6 },
  status: { color: "#A5F3FC", fontSize: 15, letterSpacing: 0.4, fontVariant: ["tabular-nums"] },
  videoStage: { flex: 1, paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12 },
  videoFrame: { flex: 1, borderRadius: 28, overflow: "hidden", backgroundColor: "rgba(16,22,42,0.6)", borderWidth: 1, borderColor: "rgba(103,232,249,0.45)" },
  grid: { flex: 1, flexDirection: "row", flexWrap: "wrap" },
  tile: { width: "50%", height: "50%" },
  groupCaption: { alignItems: "center", paddingTop: 6 },
  videoCaption: { position: "absolute", left: 16, bottom: 14, right: 16 },
  videoName: { color: "#FFFFFF", fontSize: 18, fontWeight: "700", textShadowColor: "rgba(0,0,0,0.6)", textShadowRadius: 6 },
  videoStatus: { color: "#A5F3FC", fontSize: 12, fontVariant: ["tabular-nums"] },
  self: { position: "absolute", right: 26, width: 96, height: 136, borderRadius: 18, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.4)", backgroundColor: "#111" },
  bar: { paddingTop: 14, overflow: "hidden", borderTopStartRadius: 28, borderTopEndRadius: 28, backgroundColor: "rgba(8,10,24,0.45)" },
  controlRow: { flexDirection: "row", justifyContent: "center", alignItems: "flex-start", paddingHorizontal: 24 },
  answerRow: { flexDirection: "row", justifyContent: "space-around", paddingHorizontal: 32 },
  controlCell: { alignItems: "center", gap: 6 },
  control: { backgroundColor: glass, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.3)" },
  controlActive: { backgroundColor: "#E0F2FE" },
  controlLabel: { color: "rgba(255,255,255,0.82)", fontSize: 11, maxWidth: 72 },
  danger: { backgroundColor: "#E11D48", borderColor: "#FDA4AF", shadowColor: "#F43F5E", shadowOpacity: 0.7, shadowRadius: 14, shadowOffset: { width: 0, height: 0 }, elevation: 8 },
  accept: { backgroundColor: "#10B981", borderColor: "#6EE7B7", shadowColor: "#34D399", shadowOpacity: 0.7, shadowRadius: 14, shadowOffset: { width: 0, height: 0 }, elevation: 8 },
  moreSheet: { position: "absolute", right: 18, minWidth: 200, borderRadius: 20, paddingVertical: 6, backgroundColor: "rgba(16,22,42,0.94)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(186,230,253,0.35)" },
  moreRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  moreText: { color: "#FFFFFF", fontSize: 14 },
});
