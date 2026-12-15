import { Ionicons } from "@expo/vector-icons";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { useEvent } from "expo";
import { useVideoPlayer, VideoView } from "expo-video";
import React, { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { formatClock, fractionOf, isAtEnd, nextSpeed, seekFraction, speedLabel, stepSeek, timeAtFraction } from "./media-time";
import { t } from "./i18n";

/**
 * A scrubber: tap or drag anywhere on the track to jump to that exact moment. While dragging, the
 * thumb follows the finger and the time label shows where you'll land; the seek happens on release.
 */
export function SeekBar({ time, duration, onSeek, tint = "#FFFFFF", track = "rgba(255,255,255,0.28)", onScrubbing }: {
  time: number;
  duration: number;
  onSeek: (seconds: number) => void;
  tint?: string;
  track?: string;
  onScrubbing?: (seconds: number | null) => void;
}) {
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? fractionOf(time, duration);
  const move = (x: number) => { const f = seekFraction(x, width); setDrag(f); onScrubbing?.(timeAtFraction(f, duration)); };
  const finish = () => setDrag((current) => {
    if (current !== null) onSeek(timeAtFraction(current, duration));
    onScrubbing?.(null);
    return null;
  });
  const gesture = Gesture.Pan().runOnJS(true).minDistance(0).hitSlop({ top: 14, bottom: 14 })
    .onBegin((event) => move(event.x))
    .onUpdate((event) => move(event.x))
    .onFinalize(finish);
  return <GestureDetector gesture={gesture}>
    <View accessibilityRole="adjustable" accessibilityLabel={t("mediaPlayers.seek")} accessibilityValue={{ min: 0, max: Math.round(duration), now: Math.round(time), text: formatClock(time) + " of " + formatClock(duration) }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) => onSeek(stepSeek(time, event.nativeEvent.actionName === "increment" ? 5 : -5, duration))}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.seekHit}>
      <View style={[styles.seekTrack, { backgroundColor: track }]}>
        <View style={[styles.seekFill, { width: (shown * 100) + "%", backgroundColor: tint }]} />
      </View>
      <View style={[styles.seekThumb, { left: Math.max(0, shown * width - 7), backgroundColor: tint }, drag !== null && styles.seekThumbActive]} />
    </View>
  </GestureDetector>;
}

/** Inline chat video with play/pause, replay, -10/+10 s, a seek bar with times, 0.5×–2× speed and full screen. */
export function ChatVideoPlayer({ uri, width }: { uri: string; width: number }) {
  const viewRef = useRef<VideoView>(null);
  const player = useVideoPlayer(uri, (next) => {
    next.loop = false;
    next.timeUpdateEventInterval = 0.25;
    next.play();
  });
  const { isPlaying } = useEvent(player, "playingChange", { isPlaying: player.playing });
  const timeEvent = useEvent(player, "timeUpdate", { currentTime: player.currentTime, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 });
  const [speed, setSpeed] = useState(1);
  const [scrub, setScrub] = useState<number | null>(null);
  const duration = player.duration || 0;
  const time = scrub ?? timeEvent?.currentTime ?? 0;
  const ended = !isPlaying && isAtEnd(time, duration);

  function toggle() {
    if (isPlaying) player.pause();
    else if (ended) player.replay();
    else player.play();
  }
  function seek(seconds: number) { player.currentTime = seconds; }
  function changeSpeed() { const next = nextSpeed(speed); player.playbackRate = next; setSpeed(next); }

  const height = width * 9 / 16;
  return <View style={{ width }}>
    <Pressable accessibilityRole="button" accessibilityLabel={isPlaying ? t("mediaPlayers.pauseVideo") : t("mediaPlayers.playVideo")} onPress={toggle}>
      <VideoView ref={viewRef} player={player} style={[styles.video, { width, height }]} nativeControls={false} contentFit="contain" />
      {!isPlaying ? <View style={styles.centerBadge} pointerEvents="none"><Ionicons name={ended ? "refresh" : "play"} size={22} color="#FFFFFF" /></View> : null}
    </Pressable>
    <View style={styles.videoBar}>
      <ControlButton icon={isPlaying ? "pause" : ended ? "refresh" : "play"} label={isPlaying ? t("mediaPlayers.pause") : ended ? t("mediaPlayers.replay") : t("mediaPlayers.play")} onPress={toggle} />
      <ControlButton icon="play-back" label={t("mediaPlayers.back10Seconds")} onPress={() => seek(stepSeek(time, -10, duration))} />
      <Text style={styles.clock}>{formatClock(time)}</Text>
      <View style={{ flex: 1 }}><SeekBar time={time} duration={duration} onSeek={seek} onScrubbing={setScrub} /></View>
      <Text style={styles.clock}>{formatClock(duration)}</Text>
      <ControlButton icon="play-forward" label={t("mediaPlayers.forward10Seconds")} onPress={() => seek(stepSeek(time, 10, duration))} />
      <Pressable accessibilityRole="button" accessibilityLabel={"Playback speed " + speedLabel(speed)} onPress={changeSpeed} style={styles.speed}><Text style={styles.speedText}>{speedLabel(speed)}</Text></Pressable>
      <ControlButton icon="refresh" label={t("mediaPlayers.replayFromStart")} onPress={() => player.replay()} />
      <ControlButton icon="expand" label={t("mediaPlayers.fullScreen")} onPress={() => void viewRef.current?.enterFullscreen()} />
    </View>
  </View>;
}

function ControlButton({ icon, label, onPress, color = "#FFFFFF" }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; color?: string }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={6} onPress={onPress} style={({ pressed }) => [styles.ctrl, pressed && { opacity: 0.6 }]}>
    <Ionicons name={icon} size={16} color={color} />
  </Pressable>;
}

/** Voice note controls: play/pause, stop (back to 0:00), a scrubber with current/total time, and speed. */
export function VoiceNotePlayer({ uri, duration: hintDuration, wave, ink, accent, track }: { uri: string | null; duration: number; wave: number[]; ink: string; accent: string; track: string }) {
  const playerRef = useRef<AudioPlayer | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(hintDuration);
  const [speed, setSpeed] = useState(1);
  const [scrub, setScrub] = useState<number | null>(null);
  useEffect(() => () => { playerRef.current?.remove(); playerRef.current = null; }, []);

  function ensure(): AudioPlayer | null {
    if (playerRef.current) return playerRef.current;
    if (!uri) return null;
    const created = createAudioPlayer(uri, { updateInterval: 200 });
    created.addListener("playbackStatusUpdate", (status) => {
      if (!status.isLoaded) return;
      setPlaying(status.playing);
      setTime(status.currentTime);
      if (status.duration > 0) setDuration(status.duration);
      if (status.didJustFinish) { setPlaying(false); setTime(status.duration || 0); }
    });
    playerRef.current = created;
    return created;
  }
  function toggle() {
    const player = ensure();
    if (!player) return;
    if (player.playing) { player.pause(); setPlaying(false); return; }
    if (isAtEnd(time, duration)) void player.seekTo(0);
    player.setPlaybackRate(speed);
    player.play();
    setPlaying(true);
  }
  function stop() {
    const player = playerRef.current;
    if (!player) return;
    player.pause();
    void player.seekTo(0);
    setPlaying(false);
    setTime(0);
  }
  function seek(seconds: number) {
    const player = ensure();
    if (!player) return;
    setTime(seconds);
    void player.seekTo(seconds);
  }
  function changeSpeed() { const next = nextSpeed(speed); setSpeed(next); playerRef.current?.setPlaybackRate(next); }

  const shownTime = scrub ?? time;
  const progress = fractionOf(shownTime, duration);
  const bars = (wave.length ? wave : [0.3, 0.6, 0.4, 0.8, 0.5, 0.7, 0.35]).slice(0, 32);
  return <View style={styles.voice}>
    <View style={styles.voiceRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={playing ? t("mediaPlayers.pauseVoiceNote") : t("mediaPlayers.playVoiceNote")} disabled={!uri} onPress={toggle} style={[styles.voicePlay, { backgroundColor: accent }]}>
        <Ionicons name={playing ? "pause" : "play"} size={16} color="#FFFFFF" />
      </Pressable>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={styles.waveRow} pointerEvents="none">
          {bars.map((level, index) => <View key={index} style={[styles.waveBar, { height: 4 + level * 16, backgroundColor: ink, opacity: (index + 0.5) / bars.length <= progress ? 1 : 0.35 }]} />)}
        </View>
        <SeekBar time={shownTime} duration={duration} onSeek={seek} onScrubbing={setScrub} tint={ink} track={track} />
      </View>
    </View>
    <View style={styles.voiceRow}>
      <Text style={[styles.voiceClock, { color: ink }]}>{formatClock(shownTime)} / {formatClock(duration)}</Text>
      <View style={{ flex: 1 }} />
      <ControlButton icon="stop" label={t("mediaPlayers.stopVoiceNote")} color={ink} onPress={stop} />
      <Pressable accessibilityRole="button" accessibilityLabel={"Playback speed " + speedLabel(speed)} onPress={changeSpeed} style={[styles.speed, { borderColor: ink }]}><Text style={[styles.speedText, { color: ink }]}>{speedLabel(speed)}</Text></Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  seekHit: { height: 22, justifyContent: "center" },
  seekTrack: { height: 4, borderRadius: 2, overflow: "hidden" },
  seekFill: { height: 4 },
  seekThumb: { position: "absolute", width: 14, height: 14, borderRadius: 7, top: 4 },
  seekThumbActive: { transform: [{ scale: 1.3 }] },
  video: { backgroundColor: "#000000", borderTopStartRadius: 14, borderTopEndRadius: 14 },
  centerBadge: { position: "absolute", left: "50%", top: "50%", width: 48, height: 48, marginLeft: -24, marginTop: -24, borderRadius: 24, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center" },
  videoBar: { flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 4, paddingVertical: 4, backgroundColor: "rgba(0,0,0,0.78)", borderBottomStartRadius: 14, borderBottomEndRadius: 14, flexWrap: "nowrap" },
  ctrl: { width: 28, height: 30, alignItems: "center", justifyContent: "center" },
  clock: { color: "#FFFFFF", fontSize: 10, fontVariant: ["tabular-nums"], minWidth: 28, textAlign: "center" },
  speed: { borderWidth: 1, borderColor: "#FFFFFF", borderRadius: 8, paddingHorizontal: 4, minHeight: 20, justifyContent: "center", marginHorizontal: 2 },
  speedText: { color: "#FFFFFF", fontSize: 10, fontWeight: "800" },
  voice: { gap: 2, paddingHorizontal: 10, paddingVertical: 8 },
  voiceRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  voicePlay: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  waveRow: { flexDirection: "row", alignItems: "center", gap: 2, height: 20 },
  waveBar: { width: 3, borderRadius: 2 },
  voiceClock: { fontSize: 11, fontVariant: ["tabular-nums"], fontWeight: "600" },
});
