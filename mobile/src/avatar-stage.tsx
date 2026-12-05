import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { Asset } from "expo-asset";
import { File } from "expo-file-system";
import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, AppState, Easing, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Defs, Ellipse, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { Renderer, THREE } from "expo-three";
import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  Bone,
  Clock,
  DataTexture,
  Euler,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Vector3,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { AvatarAction } from "./avatar-director";
import {
  canonicalBoneName,
  createMotion,
  directiveFromLegacyAction,
  speechChannel,
  stepMotion,
  type MotionFrame,
  type MotionState,
  type SophiaActionDirective,
} from "./avatar-motion";
import { decodeAvatarImage, detachGlbImageReferences, type DecodedImage } from "./avatar-textures";
import { DEFAULT_FILL_FRAME, fillCameraPose, framedCameraPose, type AvatarFrame } from "./avatar-framing";
import type { SophiaConductor } from "./sophia-conductor";
import { withAlpha } from "./color";
import { PersonBadge } from "./person-badge";
import type { AvatarPerson } from "../../frontend/lib/avatar/config";
import type { StudioScene } from "../../frontend/lib/sophia/studio-scene";
import { StudioWeather } from "./studio-weather";
import { initialTier } from "./studio-weather-math";

const MODEL_ASSET = require("../assets/avatars/companion.glb");
/**
 * `.bin` on purpose, see avatar-textures.ts: as `.jpg`/`.png` they became
 * Android drawables in release builds, which expo-asset cannot hand back as a
 * file, so every release APK fell back to the initials badge.
 */
const TEXTURE_ASSETS = {
  albedo: require("../assets/avatars/companion-albedo-png.bin"),
  normal: require("../assets/avatars/companion-normal-png.bin"),
  metal: require("../assets/avatars/companion-metallic-roughness-png.bin"),
} as const;

const LOAD_TIMEOUT_MS = 60_000;

export type AvatarLoadPhase = "model" | "skin" | "stage";

let cachedModel: Promise<Uint8Array> | null = null;
let cachedAlbedo: Promise<DecodedImage> | null = null;
let cachedDetail: Promise<{ normal: DecodedImage; metal: DecodedImage }> | null = null;

/** Lets the JS thread breathe between multi-second decodes so the loader keeps animating. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 16));

async function readBundledBytes(moduleId: number): Promise<Uint8Array> {
  const asset = Asset.fromModule(moduleId);
  // On Android release builds an image-typed asset is marked "downloaded" with a bare
  // resource name as its localUri. That is not a file, so force a real copy to cache.
  if (asset.localUri && !asset.localUri.includes(":")) {
    asset.localUri = null;
    asset.downloaded = false;
  }
  await asset.downloadAsync();
  const uri = asset.localUri ?? asset.uri;
  if (!uri) throw new Error(`The bundled avatar file ${asset.name}.${asset.type} has no location.`);
  if (uri.startsWith("file://")) return new Uint8Array(await new File(uri).arrayBuffer());
  if (/^https?:\/\//.test(uri)) {
    const response = await fetch(uri);
    if (!response.ok) throw new Error(`The avatar file ${asset.name}.${asset.type} answered ${response.status}.`);
    return new Uint8Array(await response.arrayBuffer());
  }
  throw new Error(`The avatar file ${asset.name}.${asset.type} is not readable on this device (${uri}).`);
}

function loadModelBytes() {
  cachedModel ??= readBundledBytes(MODEL_ASSET).catch((error: unknown) => {
    cachedModel = null;
    throw error;
  });
  return cachedModel;
}

function loadAlbedo() {
  cachedAlbedo ??= (async () => {
    const bytes = await readBundledBytes(TEXTURE_ASSETS.albedo);
    await breathe();
    return decodeAvatarImage("companion-albedo-png.bin", bytes);
  })().catch((error: unknown) => {
    cachedAlbedo = null;
    throw error;
  });
  return cachedAlbedo;
}

/** Normal and metal/roughness maps refine the look after she is already on screen. */
function loadDetail() {
  cachedDetail ??= (async () => {
    const normalBytes = await readBundledBytes(TEXTURE_ASSETS.normal);
    await breathe();
    const normal = decodeAvatarImage("companion-normal-png.bin", normalBytes);
    await breathe();
    const metalBytes = await readBundledBytes(TEXTURE_ASSETS.metal);
    await breathe();
    const metal = decodeAvatarImage("companion-metallic-roughness-png.bin", metalBytes);
    return { normal, metal };
  })().catch((error: unknown) => {
    cachedDetail = null;
    throw error;
  });
  return cachedDetail;
}

/** Warm the model and skin while the boot screen is up so the Avatar Room opens fast. */
export function preloadAvatar() {
  void loadModelBytes().then(() => loadAlbedo()).catch(() => undefined);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} took longer than ${Math.round(ms / 1000)} seconds.`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function makeDataTexture(image: DecodedImage) {
  const texture = new DataTexture(new Uint8Array(image.rgba), image.width, image.height, THREE.RGBAFormat);
  texture.flipY = false;
  texture.colorSpace = image.colorSpace === "srgb" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

function presentMaterials(model: Group, maps: { albedo: DataTexture; normal?: DataTexture; metal?: DataTexture }) {
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    const hasVertexColors = Boolean(object.geometry.getAttribute("color"));
    for (const material of materials) {
      if (!(material instanceof MeshStandardMaterial)) continue;
      material.map = maps.albedo;
      material.map.colorSpace = THREE.SRGBColorSpace;
      material.vertexColors = hasVertexColors;
      if (maps.normal) {
        material.normalMap = maps.normal;
        material.normalMap.colorSpace = THREE.NoColorSpace;
      }
      if (maps.metal) {
        material.metalnessMap = maps.metal;
        material.roughnessMap = maps.metal;
        material.metalnessMap.colorSpace = THREE.NoColorSpace;
        material.metalness = 1;
        material.roughness = 1;
      } else {
        // Without the metal/roughness map, metalness 1 renders the whole body as dark chrome.
        material.metalness = 0;
        material.roughness = 0.82;
      }
      material.needsUpdate = true;
    }
  });
}

function configureCamera(model: Group, camera: PerspectiveCamera, width: number, height: number, mode: "compact" | "portrait" | "fill", frame: AvatarFrame = DEFAULT_FILL_FRAME) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new Vector3());
  if (!Number.isFinite(size.y) || size.y <= 0) throw new Error("The avatar model has no measurable height.");
  model.scale.setScalar(1.75 / size.y);
  model.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(model);
  const center = scaledBox.getCenter(new Vector3());
  model.position.x -= center.x;
  model.position.y -= scaledBox.min.y;
  model.position.z -= center.z;
  camera.aspect = width / Math.max(1, height);
  if (mode === "fill") {
    const pose = fillCameraPose(camera.aspect, frame);
    camera.fov = pose.fov;
    camera.position.set(0, pose.cameraY, pose.distance);
    camera.lookAt(0, pose.cameraY, 0);
  } else if (mode === "compact") {
    camera.fov = 42;
    camera.position.set(0, 1.32, 1.75);
    camera.lookAt(0, 1.3, 0);
  } else {
    camera.fov = 35;
    camera.position.set(0, 0.98, 3.8);
    camera.lookAt(0, 0.9, 0);
  }
  camera.updateProjectionMatrix();
}

type LoadedAvatar = { scene: Group; animations: AnimationClip[] };

function isLoadedAvatar(value: unknown): value is LoadedAvatar {
  if (typeof value !== "object" || value === null || !("scene" in value) || !("animations" in value)) return false;
  return value.scene instanceof Group && Array.isArray(value.animations) && value.animations.every((clip) => clip instanceof AnimationClip);
}

function disposeAvatar(model: Group, mixer: AnimationMixer | null, renderer: Renderer | null) {
  mixer?.stopAllAction();
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) value.dispose();
      }
      material.dispose();
    }
  });
  renderer?.dispose();
}

function collectNames(model: Group) {
  const bones: string[] = [];
  const morphs: string[] = [];
  const boneObjects = new Map<string, Bone>();
  model.traverse((object) => {
    if ((object as Bone).isBone) {
      bones.push(object.name);
      // Keyed canonically: three strips ":" from Mixamo names when it loads them.
      boneObjects.set(canonicalBoneName(object.name), object as Bone);
    }
    if (object instanceof Mesh && object.morphTargetDictionary) {
      morphs.push(...Object.keys(object.morphTargetDictionary));
    }
  });
  return { bones, morphs, boneObjects };
}

function applyMorph(model: Group, pattern: RegExp, amount: number) {
  model.traverse((object) => {
    if (!(object instanceof Mesh) || !object.morphTargetDictionary || !object.morphTargetInfluences) return;
    for (const [name, index] of Object.entries(object.morphTargetDictionary)) {
      if (pattern.test(name)) object.morphTargetInfluences[index] = amount;
    }
  });
}

function clearMorphs(model: Group) {
  model.traverse((object) => {
    if (!(object instanceof Mesh) || !object.morphTargetInfluences) return;
    object.morphTargetInfluences.fill(0);
  });
}

export type AvatarBackdrop = {
  /** Top of the room gradient. */
  top: string;
  /** Bottom of the room gradient. */
  bottom: string;
  /** Soft light behind her shoulders. */
  glow: string;
  /** Accent for the loader ring and retry button. */
  accent: string;
  /** Text colour on the backdrop. */
  ink: string;
  /** Secondary text colour on the backdrop. */
  muted: string;
};

/** Room colours from the active palette (theme tokens, floating neon, light or dark). */
export function avatarBackdropFor(colors: { scheme: "light" | "dark"; bg: string; lilac: string; purple: string; ink: string; muted: string }): AvatarBackdrop {
  return {
    top: colors.bg,
    bottom: colors.lilac,
    glow: colors.scheme === "dark" ? colors.purple : "#FFFFFF",
    accent: colors.purple,
    ink: colors.ink,
    muted: colors.muted,
  };
}

const DEFAULT_BACKDROP: AvatarBackdrop = {
  top: "#ECE8F8",
  bottom: "#D9E4F3",
  glow: "#FFFFFF",
  accent: "#6D55A5",
  ink: "#272433",
  muted: "#5F5A6B",
};

type StageStatus =
  | { kind: "loading"; phase: AvatarLoadPhase }
  | { kind: "ready" }
  | { kind: "error"; message: string };

const PHASE_COPY: Record<AvatarLoadPhase, string> = {
  model: "Unpacking her 3D model",
  skin: "Painting her true colours",
  stage: "Setting the stage",
};

export function AvatarStage({
  person,
  size = 280,
  action,
  directives,
  speechText = "",
  speechStartedAt = null,
  active = true,
  fill = false,
  frame,
  backdrop,
  conductor,
  studioScene = null,
}: {
  person?: AvatarPerson | null;
  size?: number;
  action: AvatarAction;
  directives?: SophiaActionDirective[];
  speechText?: string;
  speechStartedAt?: number | null;
  active?: boolean;
  fill?: boolean;
  /** Full-screen only: the band her face and upper body must stay inside. */
  frame?: AvatarFrame;
  backdrop?: AvatarBackdrop;
  /** Live voice, gesture track and camera cues for the reply being spoken. */
  conductor?: SophiaConductor;
  /** Full-screen only: live 3D weather and lighting around her (null = bare studio). */
  studioScene?: StudioScene | null;
}) {
  const stop = useRef<(() => void) | null>(null);
  const conductorRef = useRef(conductor);
  conductorRef.current = conductor;
  const veil = useRef(new Animated.Value(0)).current;
  const actionRef = useRef(action);
  const directivesRef = useRef(directives ?? []);
  const speechTextRef = useRef(speechText);
  const speechStartedRef = useRef(speechStartedAt);
  const activeRef = useRef(active);
  const frameRef = useRef<AvatarFrame>(frame ?? DEFAULT_FILL_FRAME);
  const sceneRef = useRef<StudioScene | null>(studioScene);
  sceneRef.current = studioScene;
  const reduceMotionRef = useRef(false);
  const [status, setStatus] = useState<StageStatus>({ kind: "loading", phase: "model" });
  const [attempt, setAttempt] = useState(0);
  actionRef.current = action;
  directivesRef.current = directives ?? [];
  speechTextRef.current = speechText;
  speechStartedRef.current = speechStartedAt;
  frameRef.current = frame ?? DEFAULT_FILL_FRAME;
  activeRef.current = active && AppState.currentState !== "background" && AppState.currentState !== "inactive";

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      activeRef.current = active && state !== "background" && state !== "inactive";
    });
    return () => subscription.remove();
  }, [active]);

  useEffect(() => () => stop.current?.(), []);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => { reduceMotionRef.current = value; }).catch(() => undefined);
  }, []);

  const retry = useCallback(() => {
    stop.current?.();
    stop.current = null;
    setStatus({ kind: "loading", phase: "model" });
    setAttempt((value) => value + 1);
  }, []);

  if (!fill && status.kind === "error") {
    return <View pointerEvents="none" style={framed(size)}><PersonBadge person={person} size={size} /></View>;
  }

  const colors = backdrop ?? DEFAULT_BACKDROP;
  const band = frame ?? DEFAULT_FILL_FRAME;

  return (
    <View pointerEvents={fill ? "box-none" : "none"} style={fill ? styles.fill : framed(size)}>
      {fill ? <StageBackdrop colors={colors} frame={band} /> : null}
      {!fill && status.kind !== "ready" ? (
        <View style={[StyleSheet.absoluteFill, styles.center]}><PersonBadge person={person} size={size} /></View>
      ) : null}
      <GLView
        key={attempt}
        pointerEvents="none"
        style={fill ? StyleSheet.absoluteFill : { width: size, height: size }}
        onContextCreate={(gl: ExpoWebGLRenderingContext) => {
          let alive = true;
          let frameId = 0;
          let renderer: Renderer | null = null;
          let model: Group | null = null;
          let mixer: AnimationMixer | null = null;
          let weatherRef: StudioWeather | null = null;
          const cleanup = () => {
            if (!alive) return;
            alive = false;
            cancelAnimationFrame(frameId);
            weatherRef?.dispose();
            if (model) disposeAvatar(model, mixer, renderer);
            else renderer?.dispose();
          };
          const fail = (stage: string, error: unknown) => {
            if (!alive) return;
            const message = error instanceof Error ? error.message : String(error);
            console.warn(`[avatar] ${stage} failed: ${message}`, error);
            cleanup();
            setStatus({ kind: "error", message });
          };
          const setPhase = (phase: AvatarLoadPhase) => {
            if (alive) setStatus({ kind: "loading", phase });
          };
          stop.current?.();
          stop.current = cleanup;

          void (async () => {
            try {
              setPhase("model");
              const modelBytes = await withTimeout(loadModelBytes(), LOAD_TIMEOUT_MS, "Reading Sophia's model");
              if (!alive) return;
              await breathe();
              const detached = detachGlbImageReferences(modelBytes).buffer as ArrayBuffer;
              const loaded: unknown = await withTimeout(new Promise((resolve, reject) => {
                new GLTFLoader().parse(detached, "", resolve, reject);
              }), LOAD_TIMEOUT_MS, "Parsing Sophia's model");
              if (!alive) return;
              if (!isLoadedAvatar(loaded)) throw new Error("The bundled avatar GLB could not be parsed.");

              setPhase("skin");
              const albedo = await withTimeout(loadAlbedo(), LOAD_TIMEOUT_MS, "Decoding Sophia's colours");
              if (!alive) return;
              setPhase("stage");
              await breathe();
              if (!alive) return;

              const avatar = loaded.scene;
              model = avatar;
              const albedoMap = makeDataTexture(albedo);
              presentMaterials(avatar, { albedo: albedoMap });
              const scene = new Scene();
              scene.add(avatar);
              const avatarMixer = new AnimationMixer(avatar);
              mixer = avatarMixer;
              const hemiLight = new THREE.HemisphereLight(0xf7f8fb, 0xc5ccd4, 0.8);
              scene.add(hemiLight);
              const keyLight = new THREE.DirectionalLight(0xffffff, 2.15);
              keyLight.position.set(1.4, 3.4, 2.6);
              scene.add(keyLight);
              const fillLight = new THREE.DirectionalLight(0xe7eeff, 0.7);
              fillLight.position.set(-2.4, 1.6, 1.8);
              scene.add(fillLight);
              const rimLight = new THREE.DirectionalLight(0xfff6ee, 0.5);
              rimLight.position.set(0.2, 2.4, -2.8);
              scene.add(rimLight);

              const width = Math.max(1, gl.drawingBufferWidth);
              const height = Math.max(1, gl.drawingBufferHeight);
              const camera = new PerspectiveCamera(30, width / height, 0.1, 50);
              const mode = fill ? "fill" : size < 100 ? "compact" : "portrait";
              configureCamera(avatar, camera, width, height, mode, frameRef.current);
              const baseX = avatar.position.x;
              const baseZ = avatar.position.z;
              const rig = collectNames(avatar);
              const mouth = speechChannel(rig.bones, rig.morphs);

              const glRenderer = new Renderer({ gl, alpha: true, antialias: false, powerPreference: "low-power" });
              renderer = glRenderer;
              glRenderer.setSize(width, height);
              glRenderer.setClearColor(0x000000, 0);
              glRenderer.outputColorSpace = THREE.SRGBColorSpace;
              glRenderer.toneMapping = THREE.ACESFilmicToneMapping;
              glRenderer.toneMappingExposure = 1.05;
              // Weather only on the full-screen studio; the header badge stays a plain portrait.
              const weather = fill
                ? new StudioWeather(scene, { hemi: hemiLight, key: keyLight, fill: fillLight, rim: rimLight }, glRenderer,
                  initialTier({ os: Platform.OS, reduceMotion: reduceMotionRef.current, androidApi: typeof Platform.Version === "number" ? Platform.Version : null }),
                  reduceMotionRef.current)
                : null;
              weatherRef = weather;
              let appliedScene: StudioScene | null | undefined;

              const clips = new Map(loaded.animations.map((clip) => [clip.name, clip]));
              const actions = new Map<string, AnimationAction>();
              for (const [name, clip] of clips) actions.set(name, avatarMixer.clipAction(clip));
              let currentAction: AnimationAction | null = null;
              let currentName = "";
              function play(name: string, loop: boolean, speed: number) {
                const clipName = clips.has(name) ? name : "Idle_9";
                const next = actions.get(clipName);
                if (!next) return;
                if (clipName === currentName) {
                  next.timeScale = speed;
                  return;
                }
                next.reset();
                next.timeScale = speed;
                next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
                next.clampWhenFinished = !loop;
                next.fadeIn(0.28).play();
                currentAction?.fadeOut(0.28);
                currentAction = next;
                currentName = clipName;
              }

              const clock = new Clock();
              const euler = new Euler(0, 0, 0, "YXZ");
              const deltaQuat = new Quaternion();
              let motion: MotionState | null = null;
              let signature = "";
              let lastWidth = width;
              let lastHeight = height;
              let firstFrame = true;
              const home = camera.position.clone();
              let lastBlur = 0;
              const draw = () => {
                if (!alive) return;
                frameId = requestAnimationFrame(draw);
                try {
                  const delta = Math.min(clock.getDelta(), 0.05);
                  if (!activeRef.current && !firstFrame) return;
                  const now = performance.now();
                  const activeDirectives = directivesRef.current.length > 0
                    ? directivesRef.current
                    : [directiveFromLegacyAction(actionRef.current)];
                  const nextSignature = `${JSON.stringify(activeDirectives)}|${actionRef.current}`;
                  if (!motion || nextSignature !== signature) {
                    signature = nextSignature;
                    motion = createMotion(activeDirectives, now, { x: motion?.positionX ?? 0, z: motion?.positionZ ?? 0 });
                  }
                  const live = conductorRef.current?.sample(now) ?? null;
                  const stepped = stepMotion(motion, {
                    dt: delta,
                    nowMs: now,
                    speechText: speechTextRef.current,
                    speechStartedAt: speechStartedRef.current,
                    speech: live?.speaking ? { amplitude: live.amplitude, emphasis: live.emphasis } : null,
                    beats: live?.beats,
                  });
                  motion = stepped.state;
                  play(stepped.frame.clip, stepped.frame.loop, stepped.frame.speed);
                  avatarMixer.update(delta);
                  applyPose(avatar, rig.boneObjects, stepped.frame, mouth, euler, deltaQuat);
                  avatar.position.x = baseX + stepped.frame.positionX;
                  avatar.position.z = baseZ + stepped.frame.positionZ;
                  avatar.rotation.y = stepped.frame.facingYaw;
                  const resizedWidth = Math.max(1, gl.drawingBufferWidth);
                  const resizedHeight = Math.max(1, gl.drawingBufferHeight);
                  if (resizedWidth !== lastWidth || resizedHeight !== lastHeight) {
                    lastWidth = resizedWidth;
                    lastHeight = resizedHeight;
                    glRenderer.setSize(resizedWidth, resizedHeight);
                    camera.aspect = resizedWidth / resizedHeight;
                    camera.updateProjectionMatrix();
                  }
                  if (mode === "fill") {
                    // Follow her when she roams and glide to the new framing when the panel grows.
                    const pose = fillCameraPose(camera.aspect, frameRef.current);
                    const ease = firstFrame ? 1 : Math.min(1, delta * 3);
                    home.x += (avatar.position.x - home.x) * ease;
                    home.y += (pose.cameraY - home.y) * ease;
                    home.z += (avatar.position.z + pose.distance - home.z) * ease;
                    // Cinematic offset on top of the home framing; all-zero is exactly home.
                    const shot = live?.camera;
                    if (shot && (shot.zoom !== 1 || shot.truckX || shot.yaw || shot.orbit || shot.roll)) {
                      const zoomed = framedCameraPose(camera.aspect, frameRef.current, shot.zoom);
                      const distance = home.z - avatar.position.z + (zoomed.distance - pose.distance);
                      const lift = zoomed.cameraY - pose.cameraY;
                      const targetY = home.y + lift;
                      camera.position.set(
                        home.x + Math.sin(shot.orbit) * distance + shot.truckX,
                        targetY,
                        avatar.position.z + Math.cos(shot.orbit) * distance,
                      );
                      // Dolly and orbit keep her centred (parallax); then pan and roll in camera space.
                      camera.lookAt(home.x, targetY, avatar.position.z);
                      if (shot.yaw) camera.rotateY(shot.yaw);
                      if (shot.roll) camera.rotateZ(shot.roll);
                    } else {
                      camera.position.copy(home);
                      camera.lookAt(home.x, home.y, avatar.position.z);
                    }
                    const blur = shot?.blur ?? 0;
                    if (Math.abs(blur - lastBlur) > 0.02 || (blur === 0 && lastBlur !== 0)) {
                      lastBlur = blur;
                      veil.setValue(blur);
                    }
                  }
                  if (weather) {
                    if (appliedScene !== sceneRef.current) {
                      appliedScene = sceneRef.current;
                      weather.setScene(appliedScene);
                    }
                    weather.update(delta, camera, avatar.position);
                  }
                  glRenderer.render(scene, camera);
                  gl.endFrameEXP();
                  if (firstFrame) {
                    firstFrame = false;
                    setStatus({ kind: "ready" });
                  }
                } catch (error) {
                  fail("Rendering", error);
                }
              };
              frameId = requestAnimationFrame(draw);

              void loadDetail().then((detail) => {
                if (!alive) return;
                presentMaterials(avatar, {
                  albedo: albedoMap,
                  normal: makeDataTexture(detail.normal),
                  metal: makeDataTexture(detail.metal),
                });
              }).catch((error: unknown) => {
                console.warn("[avatar] Detail maps are unavailable; keeping the colour-only look.", error);
              });
            } catch (error) {
              fail("Loading", error);
            }
          })();
        }}
      />
      {fill ? <MotionVeil value={veil} colors={colors} /> : null}
      {fill && status.kind !== "ready" ? (
        <StageOverlay status={status} colors={colors} frame={band} onRetry={retry} />
      ) : null}
    </View>
  );
}

/**
 * Motion-blur feel for whip pans and swipes: a soft horizontal smear of the
 * room colours that peaks mid-move. GL motion blur would cost too much on a
 * phone; this reads the same at 60 fps.
 */
function MotionVeil({ value, colors }: { value: Animated.Value; colors: AvatarBackdrop }) {
  const opacity = value.interpolate({ inputRange: [0, 1], outputRange: [0, 0.62], extrapolate: "clamp" });
  const stretch = value.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12], extrapolate: "clamp" });
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity, transform: [{ scaleX: stretch }] }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="smear" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={colors.top} stopOpacity="0.9" />
            <Stop offset="0.28" stopColor={colors.glow} stopOpacity="0.35" />
            <Stop offset="0.5" stopColor={colors.top} stopOpacity="0.12" />
            <Stop offset="0.72" stopColor={colors.glow} stopOpacity="0.35" />
            <Stop offset="1" stopColor={colors.bottom} stopOpacity="0.9" />
          </LinearGradient>
          <LinearGradient id="streak" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={colors.glow} stopOpacity="0" />
            <Stop offset="0.5" stopColor={colors.glow} stopOpacity="0.5" />
            <Stop offset="1" stopColor={colors.glow} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#smear)" />
        {[0.18, 0.31, 0.44, 0.57].map((y) => (
          <Rect key={y} x="-10%" y={`${y * 100}%`} width="120%" height="1.4%" fill="url(#streak)" />
        ))}
      </Svg>
    </Animated.View>
  );
}

function StageBackdrop({ colors, frame }: { colors: AvatarBackdrop; frame: AvatarFrame }) {
  const glowY = `${Math.round(((frame.top + frame.bottom) / 2) * 100)}%`;
  return (
    <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%">
      <Defs>
        <LinearGradient id="room" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={colors.top} />
          <Stop offset="1" stopColor={colors.bottom} />
        </LinearGradient>
        <RadialGradient id="halo" cx="50%" cy={glowY} rx="70%" ry="38%" fx="50%" fy={glowY}>
          <Stop offset="0" stopColor={colors.glow} stopOpacity="0.62" />
          <Stop offset="0.45" stopColor={colors.glow} stopOpacity="0.22" />
          <Stop offset="1" stopColor={colors.glow} stopOpacity="0" />
        </RadialGradient>
        <RadialGradient id="accent" cx="50%" cy="100%" rx="80%" ry="42%" fx="50%" fy="100%">
          <Stop offset="0" stopColor={colors.accent} stopOpacity="0.16" />
          <Stop offset="1" stopColor={colors.accent} stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#room)" />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#accent)" />
      <Ellipse cx="50%" cy={glowY} rx="70%" ry="38%" fill="url(#halo)" />
    </Svg>
  );
}

function StageOverlay({
  status,
  colors,
  frame,
  onRetry,
}: {
  status: Exclude<StageStatus, { kind: "ready" }>;
  colors: AvatarBackdrop;
  frame: AvatarFrame;
  onRetry: () => void;
}) {
  const spin = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const [calm, setCalm] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => { if (live) setCalm(enabled); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (status.kind !== "loading" || calm) return;
    const spinLoop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 1400, easing: Easing.linear, useNativeDriver: true }));
    const pulseLoop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 1300, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    spinLoop.start();
    pulseLoop.start();
    return () => {
      spinLoop.stop();
      pulseLoop.stop();
    };
  }, [calm, pulse, spin, status.kind]);

  const position = { top: `${frame.top * 100}%` as const, bottom: `${(1 - frame.bottom) * 100}%` as const };
  if (status.kind === "error") {
    return (
      <View pointerEvents="box-none" style={[styles.overlay, position]}>
        <View accessibilityRole="alert" style={[styles.errorCard, { borderColor: withAlpha(colors.accent, 0.2), backgroundColor: withAlpha(colors.top, 0.9) }]}>
          <View style={[styles.errorIcon, { backgroundColor: withAlpha(colors.accent, 0.12) }]}>
            <Ionicons name="sparkles-outline" size={22} color={colors.accent} />
          </View>
          <Text style={[styles.errorTitle, { color: colors.ink }]}>Sophia couldn't appear</Text>
          <Text style={[styles.errorBody, { color: colors.muted }]}>Her 3D model didn't load on this phone. You can still talk to her below.</Text>
          <Text numberOfLines={2} style={[styles.errorDetail, { color: colors.muted }]}>{status.message}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Try loading Sophia again"
            onPress={onRetry}
            hitSlop={8}
            style={({ pressed }) => [styles.retry, { backgroundColor: colors.accent }, pressed && styles.retryPressed]}
          >
            <Ionicons name="refresh" size={16} color="#FFFFFF" />
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const haloScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1.08] });
  const haloOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.7] });
  return (
    <View pointerEvents="none" style={[styles.overlay, position]} accessibilityLiveRegion="polite">
      <View style={styles.loaderWrap}>
        <Animated.View style={[styles.loaderHalo, { backgroundColor: withAlpha(colors.accent, 0.15), opacity: haloOpacity, transform: [{ scale: haloScale }] }]} />
        <Animated.View style={[styles.loaderRing, { borderTopColor: colors.accent, borderRightColor: withAlpha(colors.accent, 0.33), transform: [{ rotate }] }]} />
        <Ionicons name="sparkles" size={22} color={colors.accent} />
      </View>
      <Text style={[styles.loaderTitle, { color: colors.ink }]}>Sophia is arriving</Text>
      <Text style={[styles.loaderPhase, { color: colors.muted }]}>{PHASE_COPY[status.phase]}</Text>
    </View>
  );
}

function applyPose(
  model: Group,
  bones: Map<string, Bone>,
  frame: MotionFrame,
  mouth: "morph" | "jaw-bone" | "head",
  euler: Euler,
  deltaQuat: Quaternion,
) {
  clearMorphs(model);
  for (const offset of frame.offsets) {
    const bone = bones.get(canonicalBoneName(offset.bone));
    if (!bone) continue;
    euler.set(offset.pitch, offset.yaw, offset.roll, "YXZ");
    deltaQuat.setFromEuler(euler);
    bone.quaternion.multiply(deltaQuat);
  }
  if (frame.blink > 0) applyMorph(model, /blink|eyeclose/i, frame.blink);
  if (mouth === "morph") applyMorph(model, /jaw|mouth|viseme/i, frame.jaw);
  if (mouth === "jaw-bone") {
    const jaw = [...bones.entries()].find(([name]) => /jaw|chin/i.test(name))?.[1];
    if (jaw) {
      euler.set(frame.jaw * 0.35, 0, 0, "YXZ");
      deltaQuat.setFromEuler(euler);
      jaw.quaternion.multiply(deltaQuat);
    }
  }
}

function framed(size: number) {
  return { width: size, height: size, overflow: "hidden" as const, borderRadius: size < 100 ? size / 2 : 18 };
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, overflow: "hidden" },
  center: { alignItems: "center", justifyContent: "center" },
  overlay: { position: "absolute", left: 24, right: 24, alignItems: "center", justifyContent: "center" },
  loaderWrap: { width: 88, height: 88, alignItems: "center", justifyContent: "center" },
  loaderHalo: { position: "absolute", width: 88, height: 88, borderRadius: 44 },
  loaderRing: {
    position: "absolute",
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 3,
    borderColor: "transparent",
  },
  loaderTitle: { marginTop: 16, fontSize: 17, lineHeight: 24, fontWeight: "600", letterSpacing: 0.2 },
  loaderPhase: { marginTop: 4, fontSize: 13, lineHeight: 18 },
  errorCard: {
    width: "100%",
    maxWidth: 320,
    alignItems: "center",
    paddingHorizontal: 24,
    paddingVertical: 24,
    borderRadius: 24,
    borderWidth: 1,
  },
  errorIcon: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  errorTitle: { marginTop: 12, fontSize: 17, lineHeight: 24, fontWeight: "700", textAlign: "center" },
  errorBody: { marginTop: 4, fontSize: 14, lineHeight: 20, textAlign: "center" },
  errorDetail: { marginTop: 8, fontSize: 11, lineHeight: 16, textAlign: "center", opacity: 0.8 },
  retry: {
    marginTop: 16,
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: 22,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  retryPressed: { opacity: 0.82, transform: [{ scale: 0.98 }] },
  retryText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
});
