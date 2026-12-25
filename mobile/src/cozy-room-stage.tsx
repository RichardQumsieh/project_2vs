import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { Renderer } from "expo-three";
import React, { useEffect, useRef } from "react";
import { AppState, PanResponder, PixelRatio, StyleSheet, View } from "react-native";
import { AnimationMixer, Clock, Group, PerspectiveCamera, Scene } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { AvatarRuntime } from "./avatar-runtime";
import { musicRuntime } from "./music-controller";
import { speechChannel } from "./avatar-motion";
import { applySkin, useBindPoseBounds } from "./avatar-skin";
import { normaliseAvatar } from "./avatar-measure";
import {
  COLOUR_SLOTS,
  applyFace,
  breathe,
  collectNames,
  disposeAvatar,
  isLoadedAvatar,
  loadModel,
  loadSkin,
  toTextures,
  withTimeout,
} from "./avatar-stage";
import { applyOrbitDrag, capPixelRatio, createOrbit, orbitCamera, shouldDrawFrame, stepOrbit } from "./cozy-room-math";
import { buildRoom, type RoomHandle } from "./cozy-rooms";
import type { RoomId } from "./music-model";

const LOAD_TIMEOUT_MS = 60_000;

export function CozyRoomStage({
  room,
  active = true,
  pulse = true,
  energyRef,
  voiceRef,
}: {
  room: RoomId;
  active?: boolean;
  pulse?: boolean;
  energyRef: React.MutableRefObject<number>;
  voiceRef: React.MutableRefObject<number>;
}) {
  const roomRef = useRef(room);
  const activeRef = useRef(active);
  const pulseRef = useRef(pulse);
  roomRef.current = room;
  activeRef.current = active;
  pulseRef.current = pulse;
  const rebuild = useRef<((id: RoomId) => void) | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const orbit = useRef(createOrbit());
  const lastGesture = useRef({ dx: 0, dy: 0 });

  useEffect(() => { rebuild.current?.(room); }, [room]);
  useEffect(() => () => { stop.current?.(); }, []);

  const responder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) + Math.abs(gesture.dy) > 2,
    onPanResponderGrant: () => { lastGesture.current = { dx: 0, dy: 0 }; },
    onPanResponderMove: (_event, gesture) => {
      const dx = gesture.dx - lastGesture.current.dx;
      const dy = gesture.dy - lastGesture.current.dy;
      lastGesture.current = { dx: gesture.dx, dy: gesture.dy };
      applyOrbitDrag(orbit.current, dx, dy, 280, 420);
    },
  })).current;

  return (
    <View style={styles.fill} {...responder.panHandlers}>
      <GLView
        msaaSamples={0}
        style={styles.fill}
        onContextCreate={(gl: ExpoWebGLRenderingContext) => {
          let alive = true;
          let frameId = 0;
          let renderer: Renderer | null = null;
          let model: Group | null = null;
          let mixer: AnimationMixer | null = null;
          let roomHandle: RoomHandle | null = null;
          const scene = new Scene();
          const clock = new Clock();
          const camera = new PerspectiveCamera(42, 1, 0.1, 40);
          let lastDraw = 0;
          let idle = 0;
          const paused = { current: AppState.currentState !== "active" };
          const app = AppState.addEventListener("change", (state) => { paused.current = state !== "active"; });

          const swapRoom = (id: RoomId) => {
            if (roomHandle) {
              scene.remove(roomHandle.group);
              roomHandle.dispose();
            }
            roomHandle = buildRoom(id);
            scene.add(roomHandle.group);
          };
          rebuild.current = swapRoom;

          const cleanup = () => {
            if (!alive) return;
            alive = false;
            cancelAnimationFrame(frameId);
            app.remove();
            roomHandle?.dispose();
            if (model) disposeAvatar(model, mixer, renderer);
            else renderer?.dispose();
          };
          stop.current = cleanup;

          void (async () => {
            try {
              const prepared = await withTimeout(loadModel(), LOAD_TIMEOUT_MS, "Reading Sophia's model");
              if (!alive) return;
              await breathe();
              const loaded: unknown = await withTimeout(new Promise((resolve, reject) => {
                new GLTFLoader().parse(prepared.glb.buffer as ArrayBuffer, "", resolve, reject);
              }), LOAD_TIMEOUT_MS, "Parsing Sophia's model");
              if (!alive || !isLoadedAvatar(loaded)) return;
              const colours = await withTimeout(loadSkin(prepared, COLOUR_SLOTS), LOAD_TIMEOUT_MS, "Decoding Sophia's colours");
              if (!alive) return;
              const avatar = loaded.scene;
              model = avatar;
              applySkin(avatar, prepared.plan, toTextures(prepared.plan, colours));
              useBindPoseBounds(avatar);
              normaliseAvatar(avatar);
              avatar.position.set(0.15, 0, 0.35);
              scene.add(avatar);
              mixer = new AnimationMixer(avatar);
              const runtime = new AvatarRuntime(avatar, loaded.animations, mixer);
              const rig = collectNames(avatar);
              const mouth = speechChannel(rig.bones, rig.morphs);
              swapRoom(roomRef.current);

              const pixel = capPixelRatio(PixelRatio.get());
              const glRenderer = new Renderer({ gl, alpha: false, antialias: false, powerPreference: "low-power" });
              renderer = glRenderer;
              glRenderer.setPixelRatio(pixel);
              const width = Math.max(1, gl.drawingBufferWidth);
              const height = Math.max(1, gl.drawingBufferHeight);
              glRenderer.setSize(width, height, false);
              camera.aspect = width / Math.max(1, height);
              camera.updateProjectionMatrix();

              const draw = () => {
                if (!alive) return;
                frameId = requestAnimationFrame(draw);
                const now = performance.now();
                if (!shouldDrawFrame(now, lastDraw, paused.current || !activeRef.current)) return;
                lastDraw = now;
                const delta = Math.min(clock.getDelta(), 0.05);
                idle += delta;
                const energy = energyRef.current;
                const voice = voiceRef.current;
                const stepped = runtime.step({
                  delta,
                  nowMs: now,
                  directives: [],
                  legacyAction: energy > 0.35 ? "dance" : "idle",
                  musicPlaying: musicRuntime().playing || energy > 0.35,
                  speech: voice > 0.08 ? { amplitude: Math.min(1, voice), emphasis: Math.min(1, voice) } : null,
                  beats: energy > 0.2 ? [{ gesture: "nod", phase: (idle * 2) % 1, intensity: energy }] : undefined,
                });
                applyFace(avatar, rig.boneObjects, stepped, mouth);
                runtime.pose(camera.position, delta, now);
                stepOrbit(orbit.current, delta, idle, false);
                const pose = orbitCamera(orbit.current);
                camera.position.set(pose.x, pose.y, pose.z);
                camera.lookAt(0, pose.lookY, 0);
                roomHandle?.update(idle, energy, pulseRef.current);
                glRenderer.render(scene, camera);
                gl.endFrameEXP();
              };
              clock.getDelta();
              draw();
            } catch (error) {
              console.warn("[cozy-room]", error);
            }
          })();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: "hidden" },
});
