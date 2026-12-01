import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppState, PanResponder, View } from "react-native";
import { avatarForPerson, type AvatarConfig, type AvatarPerson } from "../../frontend/lib/avatar/config";
import { prefersStaticAvatars, presentationMode } from "../../frontend/lib/avatar/greeting";
import {
  blendMobileAvatarPoses,
  mobileAvatarPoseAt,
  type MobileAvatarAnimation,
  type MobileAvatarPose,
  type MobileSpeechCue,
} from "./avatar-motion";
import { buildMobileAvatar } from "./avatar-model";
import { createMobileAvatarRenderer } from "./avatar-renderer";
import { useAvatarPrefs } from "./avatar-prefs";
import { PersonBadge } from "./person-badge";

function AvatarGl({
  config,
  animation,
  speechText,
  speechCue,
  speechActive,
  playing,
  size,
  explore,
  onFail,
}: {
  config: AvatarConfig;
  animation: MobileAvatarAnimation;
  speechText?: string;
  speechCue?: { charIndex: number; charLength: number; startedAt: number };
  speechActive?: boolean;
  playing: boolean;
  size: number;
  explore: { yaw: number; x: number; z: number };
  onFail: () => void;
}) {
  const stop = useRef<(() => void) | null>(null);
  const animationRef = useRef(animation);
  const playingRef = useRef(playing);
  const speechTextRef = useRef(speechText);
  const speechCueRef = useRef(speechCue);
  const speechActiveRef = useRef(speechActive);
  const exploreRef = useRef(explore);
  const lastAnimation = useRef(animation);
  const lastPlaying = useRef(playing);
  const started = useRef(0);
  const transitionFrom = useRef<MobileAvatarPose | null>(null);
  const transitionStarted = useRef<number | null>(null);
  const currentPose = useRef<MobileAvatarPose | null>(null);
  animationRef.current = animation;
  playingRef.current = playing;
  speechTextRef.current = speechText;
  speechCueRef.current = speechCue;
  speechActiveRef.current = speechActive;
  exploreRef.current = explore;
  useEffect(() => () => stop.current?.(), []);
  return (
    <GLView
      style={{ width: size, height: size }}
      onContextCreate={(gl: ExpoWebGLRenderingContext) => {
        try {
          const renderer = createMobileAvatarRenderer(gl, buildMobileAvatar(config));
          let frame = 0;
          started.current = Date.now();
          let alive = true;
          const loop = () => {
            if (!alive) return;
            frame = requestAnimationFrame(loop);
            const now = Date.now();
            if (lastAnimation.current !== animationRef.current || lastPlaying.current !== playingRef.current) {
              transitionFrom.current = currentPose.current;
              transitionStarted.current = now;
              lastAnimation.current = animationRef.current;
              lastPlaying.current = playingRef.current;
              started.current = now;
            }
            const target = mobileAvatarPoseAt(
              animationRef.current,
              now - started.current,
              playingRef.current,
              speechTextRef.current,
              createSpeechCue(speechTextRef.current, speechCueRef.current, now),
              speechActiveRef.current,
            );
            let pose = target;
            if (transitionFrom.current && transitionStarted.current !== null) {
              const progress = Math.min(1, (now - transitionStarted.current) / 180);
              pose = blendMobileAvatarPoses(transitionFrom.current, target, progress);
              if (progress === 1) {
                transitionFrom.current = null;
                transitionStarted.current = null;
              }
            }
            currentPose.current = pose;
            try {
              renderer.draw(
                pose,
                gl.drawingBufferWidth,
                gl.drawingBufferHeight,
                exploreRef.current.yaw,
                exploreRef.current.x,
                exploreRef.current.z,
              );
              gl.endFrameEXP();
            } catch (error) {
              console.warn("Could not render the mobile avatar.", error);
              alive = false;
              cancelAnimationFrame(frame);
              renderer.dispose();
              onFail();
            }
          };
          loop();
          stop.current = () => {
            alive = false;
            cancelAnimationFrame(frame);
            renderer.dispose();
          };
        } catch (error) {
          console.warn("Could not initialize the mobile avatar.", error);
          onFail();
        }
      }}
    />
  );
}

function createSpeechCue(
  text: string | undefined,
  cue: { charIndex: number; charLength: number; startedAt: number } | undefined,
  now: number,
): MobileSpeechCue | undefined {
  if (!text || !cue || cue.charIndex < 0 || cue.charLength <= 0) return undefined;
  const word = text.slice(cue.charIndex, cue.charIndex + cue.charLength).trim();
  return word ? { word, elapsedMs: Math.max(0, now - cue.startedAt) } : undefined;
}

export function AvatarStage({
  person,
  size,
  animation = "roam",
  speechText,
  speechCue,
  speechActive,
  playing = true,
  interactive = false,
}: {
  person?: AvatarPerson | null;
  size: number;
  animation?: MobileAvatarAnimation;
  speechText?: string;
  speechCue?: { charIndex: number; charLength: number; startedAt: number };
  speechActive?: boolean;
  playing?: boolean;
  interactive?: boolean;
}) {
  const prefs = useAvatarPrefs();
  const config = avatarForPerson(person);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const [glFailed, setGlFailed] = useState(false);
  const [explore, setExplore] = useState({ yaw: 0, x: 0, z: 0 });
  const exploreRef = useRef(explore);
  const dragStart = useRef(explore);
  exploreRef.current = explore;
  const panResponder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) =>
      interactive && Math.max(Math.abs(gesture.dx), Math.abs(gesture.dy)) > 4,
    onPanResponderGrant: () => {
      dragStart.current = exploreRef.current;
    },
    onPanResponderMove: (_event, gesture) => {
      setExplore({
        yaw: Math.max(-1.25, Math.min(1.25, dragStart.current.yaw + gesture.dx / Math.max(1, size) * 2.4)),
        x: Math.max(-0.45, Math.min(0.45, dragStart.current.x + gesture.dx / Math.max(1, size) * 0.45)),
        z: Math.max(-0.2, Math.min(0.2, dragStart.current.z - gesture.dy / Math.max(1, size) * 0.4)),
      });
    },
  }), [interactive, size]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => setAppActive(state === "active"));
    return () => subscription.remove();
  }, []);
  const mode = presentationMode({
    focused: appActive,
    staticAvatars: prefersStaticAvatars(prefs, false),
    glFailed,
  });
  if (!config || mode === "still") return <PersonBadge person={person} size={size} />;
  return (
    <View
      {...(interactive ? panResponder.panHandlers : {})}
      style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", backgroundColor: "#E8E4EF" }}
    >
      <AvatarGl
        key={JSON.stringify(config)}
        config={config}
        animation={animation}
        speechText={speechText}
        speechCue={speechCue}
        speechActive={speechActive}
        playing={playing}
        size={size}
        explore={explore}
        onFail={() => setGlFailed(true)}
      />
    </View>
  );
}
