import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import React, { useEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";
import { avatarForPerson, type AvatarConfig, type AvatarPerson } from "../../frontend/lib/avatar/config";
import { buildAvatar } from "../../frontend/lib/avatar/geometry";
import { createAvatarRenderer } from "../../frontend/lib/avatar/gl";
import { prefersStaticAvatars, presentationMode } from "../../frontend/lib/avatar/greeting";
import { blendPoses, poseAt, type AvatarAnimation, type Pose } from "../../frontend/lib/avatar/pose";
import { useAvatarPrefs } from "./avatar-prefs";
import { PersonBadge } from "./person-badge";

function AvatarGl({
  config,
  animation,
  playing,
  size,
  onFail,
}: {
  config: AvatarConfig;
  animation: AvatarAnimation;
  playing: boolean;
  size: number;
  onFail: () => void;
}) {
  const stop = useRef<(() => void) | null>(null);
  const animationRef = useRef(animation);
  const playingRef = useRef(playing);
  const lastAnimation = useRef(animation);
  const lastPlaying = useRef(playing);
  const started = useRef(0);
  const transitionFrom = useRef<Pose | null>(null);
  const transitionStarted = useRef<number | null>(null);
  const currentPose = useRef<Pose | null>(null);
  animationRef.current = animation;
  playingRef.current = playing;
  useEffect(() => () => stop.current?.(), []);
  return (
    <GLView
      style={{ width: size, height: size }}
      onContextCreate={(gl: ExpoWebGLRenderingContext) => {
        try {
          const renderer = createAvatarRenderer(gl, buildAvatar(config));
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
            const target = poseAt(animationRef.current, now - started.current, playingRef.current);
            let pose = target;
            if (transitionFrom.current && transitionStarted.current !== null) {
              const progress = Math.min(1, (now - transitionStarted.current) / 180);
              const eased = progress * progress * (3 - 2 * progress);
              pose = blendPoses(transitionFrom.current, target, eased);
              if (progress === 1) {
                transitionFrom.current = null;
                transitionStarted.current = null;
              }
            }
            currentPose.current = pose;
            renderer.draw(
              pose,
              gl.drawingBufferWidth,
              gl.drawingBufferHeight,
            );
            gl.endFrameEXP();
          };
          loop();
          stop.current = () => {
            alive = false;
            cancelAnimationFrame(frame);
            renderer.dispose();
          };
        } catch {
          onFail();
        }
      }}
    />
  );
}

export function AvatarStage({
  person,
  size,
  animation = "idle",
  playing = true,
}: {
  person?: AvatarPerson | null;
  size: number;
  animation?: AvatarAnimation;
  playing?: boolean;
}) {
  const prefs = useAvatarPrefs();
  const config = avatarForPerson(person);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const [glFailed, setGlFailed] = useState(false);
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
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", backgroundColor: "#F0ECF7" }}>
      <AvatarGl config={config} animation={animation} playing={playing} size={size} onFail={() => setGlFailed(true)} />
    </View>
  );
}
