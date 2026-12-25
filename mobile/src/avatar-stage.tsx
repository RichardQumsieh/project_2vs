import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { Asset } from "expo-asset";
import { File } from "expo-file-system";
import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, AppState, Easing, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Defs, Ellipse, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { Renderer, THREE } from "expo-three";
import {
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
  speechChannel,
  type MotionFrame,
  type SophiaActionDirective,
} from "./avatar-motion";
import { decodeAvatarImage, prepareAvatarGlb, type DecodedImage, type SkinImage, type SkinPlan, type TextureSlot } from "./avatar-textures";
import { applySkin, makeSkinTexture, skinImagesFor, useBindPoseBounds, type SkinTextures } from "./avatar-skin";
import { AVATAR_SKIN_SIDECARS } from "./avatar-skins.generated";
import { clampShot, DEFAULT_FILL_FRAME, fillCameraPose, roomCameraPose, type AvatarFrame } from "./avatar-framing";
import { avatarViewStore, easeView, isOffHome, rotateView, VIEW_HOME, zoomView, type AvatarView } from "./avatar-view-control";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { normaliseAvatar } from "./avatar-measure";
import type { SophiaConductor } from "./sophia-conductor";
import { withAlpha } from "./color";
import { PersonBadge } from "./person-badge";
import type { AvatarPerson } from "../../frontend/lib/avatar/config";
import type { StudioScene } from "../../frontend/lib/sophia/studio-scene";
import { StudioWeather } from "./studio-weather";
import { AvatarRuntime } from "./avatar-runtime";
import { musicRuntime } from "./music-controller";
import {
  avatarCharacterStore,
  characterCopy,
  getCharacter,
  useAvatarCharacter,
  type CharacterId,
} from "./avatar-characters";
import { applyMorphValues, AvatarMorphDriver } from "./avatar-morphs";
import { pickSpeechMorphNames } from "./clip-resolve";
import { initialTier } from "./studio-weather-math";
import { t } from "./i18n";

const LOAD_TIMEOUT_MS = 60_000;

export type AvatarLoadPhase = "model" | "skin" | "stage";

export type PreparedModel = { glb: Uint8Array; plan: SkinPlan };

let cachedCharacterId: CharacterId | null = null;
let cachedModel: Promise<PreparedModel> | null = null;
const cachedImages = new Map<string, Promise<DecodedImage>>();
const decodedImages = new Map<string, DecodedImage>();

/** Release the inactive character's decoded textures and GLB bytes so only one character stays in RAM. */
export function releaseInactiveCharacterCache(nextId: CharacterId) {
  if (cachedCharacterId && cachedCharacterId !== nextId) {
    cachedModel = null;
    cachedImages.clear();
    decodedImages.clear();
  }
}

/** Lets the JS thread breathe between multi-second decodes so the loader keeps animating. */
export const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 16));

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

/** Reads and prepares the active character's GLB lazily (only one character is held in memory). */
export function loadModel(characterId: CharacterId = avatarCharacterStore.get()) {
  releaseInactiveCharacterCache(characterId);
  if (cachedCharacterId === characterId && cachedModel) return cachedModel;
  cachedCharacterId = characterId;
  const moduleId = getCharacter(characterId).loadGlbModule();
  cachedModel = readBundledBytes(moduleId).then((bytes) => {
    const own = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
    return prepareAvatarGlb(own);
  }).catch((error: unknown) => {
    if (cachedCharacterId === characterId) {
      cachedModel = null;
      cachedCharacterId = null;
    }
    throw error;
  });
  return cachedModel;
}

/**
 * One GLB image, decoded. Baked `.bin` sidecars (scripts/bake-avatar-skins.mjs)
 * are preferred: they are sized for phones and keyed by the exact image they
 * replace. An embedded image without a sidecar still decodes from the GLB
 * itself (slower), so a new model never borrows another model's skin.
 */
function loadSkinImage(model: PreparedModel, image: SkinImage) {
  const cacheKey = `${image.key}|${image.colorSpace}`;
  let pending = cachedImages.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const sidecar = AVATAR_SKIN_SIDECARS[image.key];
      let decoded: DecodedImage;
      if (sidecar) {
        const bytes = await readBundledBytes(sidecar.module);
        await breathe();
        decoded = decodeAvatarImage(sidecar.sidecar, bytes, image.colorSpace);
      } else if (image.embedded) {
        console.warn(`[avatar] No baked sidecar for ${image.key}; decoding the embedded image (run scripts/bake-avatar-skins.mjs).`);
        const bytes = model.glb.subarray(image.embedded.start, image.embedded.start + image.embedded.length);
        decoded = decodeAvatarImage(image.key, bytes, image.colorSpace);
      } else {
        throw new Error(`The avatar texture ${image.uri ?? image.key} has no bundled sidecar.`);
      }
      decodedImages.set(cacheKey, decoded);
      return decoded;
    })().catch((error: unknown) => {
      cachedImages.delete(cacheKey);
      throw error;
    });
    cachedImages.set(cacheKey, pending);
  }
  return pending;
}

export async function loadSkin(model: PreparedModel, slots: readonly TextureSlot[]) {
  const decoded = new Map<number, DecodedImage>();
  for (const image of skinImagesFor(model.plan, slots)) {
    decoded.set(image.index, await loadSkinImage(model, image));
    await breathe();
  }
  return decoded;
}

export const COLOUR_SLOTS: readonly TextureSlot[] = ["baseColor"];
const DETAIL_SLOTS: readonly TextureSlot[] = ["normal", "metallicRoughness"];

export function toTextures(plan: SkinPlan, decoded: Map<number, DecodedImage>, into: SkinTextures = new Map()) {
  for (const [index, image] of decoded) {
    if (into.has(index)) continue;
    const slot = plan.materials.flatMap((material) => Object.values(material.slots)).find((entry) => entry?.image === index);
    into.set(index, makeSkinTexture(image, slot));
  }
  return into;
}

function cachedSkinIfReady(model: PreparedModel, slots: readonly TextureSlot[]): Map<number, DecodedImage> | null {
  const ready = new Map<number, DecodedImage>();
  for (const image of skinImagesFor(model.plan, slots)) {
    const hit = decodedImages.get(image.key + "|" + image.colorSpace);
    if (!hit) return null;
    ready.set(image.index, hit);
  }
  return ready;
}

/** Warm the model, colour skin, and detail maps while the boot screen is up so the Avatar Room opens without stalling. */
export function preloadAvatar(characterId: CharacterId = avatarCharacterStore.get()) {
  void loadModel(characterId)
    .then(async (model) => {
      await loadSkin(model, COLOUR_SLOTS);
      for (const image of skinImagesFor(model.plan, DETAIL_SLOTS)) {
        await new Promise<void>((resolve) => setTimeout(resolve, 60));
        await loadSkinImage(model, image);
      }
    })
    .catch(() => undefined);
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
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

function configureCamera(model: Group, camera: PerspectiveCamera, width: number, height: number, mode: "compact" | "portrait" | "fill", frame: AvatarFrame = DEFAULT_FILL_FRAME) {
  // Measure what is actually drawn (skinned vertices / skeleton in world space), never cached mesh bounds.
  const measured = normaliseAvatar(model);
  console.log(`[avatar] measured ${measured.rawHeight.toFixed(3)} m via ${measured.source}; scale ${measured.scale.toFixed(4)} -> ${measured.height.toFixed(3)} m`);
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

export type LoadedAvatar = { scene: Group; animations: AnimationClip[] };

export function isLoadedAvatar(value: unknown): value is LoadedAvatar {
  if (typeof value !== "object" || value === null || !("scene" in value) || !("animations" in value)) return false;
  return value.scene instanceof Group && Array.isArray(value.animations) && value.animations.every((clip) => clip instanceof AnimationClip);
}

export function disposeAvatar(model: Group, mixer: AnimationMixer | null, renderer: Renderer | null) {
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

export function collectNames(model: Group) {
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
  characterId: characterIdProp,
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
  /** Override the active character; defaults to the persisted user selection. */
  characterId?: CharacterId;
}) {
  const [selectedCharacter] = useAvatarCharacter();
  const characterId = characterIdProp ?? selectedCharacter;
  const copy = characterCopy(characterId);
  const stageFade = useRef(new Animated.Value(0)).current;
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

  useEffect(() => {
    stageFade.setValue(0);
    setStatus({ kind: "loading", phase: "model" });
  }, [characterId, stageFade]);

  useEffect(() => {
    if (status.kind !== "ready") return;
    Animated.timing(stageFade, {
      toValue: 1,
      duration: reduceMotionRef.current ? 120 : 280,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [status.kind, stageFade]);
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
      <Animated.View pointerEvents="none" style={[fill ? StyleSheet.absoluteFill : { width: size, height: size }, { opacity: stageFade }]}>
      <GLView
        key={`${characterId}-${attempt}`}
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
              const prepared = await withTimeout(loadModel(characterId), LOAD_TIMEOUT_MS, `Reading ${copy.name}'s model`);
              if (!alive) return;
              await breathe();
              const loaded: unknown = await withTimeout(new Promise((resolve, reject) => {
                new GLTFLoader().parse(prepared.glb.buffer as ArrayBuffer, "", resolve, reject);
              }), LOAD_TIMEOUT_MS, `Parsing ${copy.name}'s model`);
              if (!alive) return;
              if (!isLoadedAvatar(loaded)) throw new Error("The bundled avatar GLB could not be parsed.");

              setPhase("skin");
              const colours = await withTimeout(loadSkin(prepared, COLOUR_SLOTS), LOAD_TIMEOUT_MS, `Decoding ${copy.name}'s colours`);
              if (!alive) return;
              setPhase("stage");
              await breathe();
              if (!alive) return;

              const avatar = loaded.scene;
              model = avatar;
              const textures = toTextures(prepared.plan, colours);
              applySkin(avatar, prepared.plan, textures);
              useBindPoseBounds(avatar);
              const scene = new Scene();
              scene.add(avatar);
              const avatarMixer = new AnimationMixer(avatar);
              mixer = avatarMixer;
              const isSophia = characterId === "sophia";
              const hemiLight = new THREE.HemisphereLight(isSophia ? 0xfffaf5 : 0xf7f8fb, isSophia ? 0xd2c8c4 : 0xc5ccd4, isSophia ? 0.88 : 0.8);
              scene.add(hemiLight);
              const keyLight = new THREE.DirectionalLight(isSophia ? 0xfff8f1 : 0xffffff, isSophia ? 2.25 : 2.15);
              if (isSophia) {
                // Soft beauty key positioned to create a crisp eye catch-light and gentle facial modeling.
                keyLight.position.set(1.15, 2.85, 2.85);
              } else {
                keyLight.position.set(1.4, 3.4, 2.6);
              }
              scene.add(keyLight);
              const fillLight = new THREE.DirectionalLight(isSophia ? 0xeef2ff : 0xe7eeff, isSophia ? 0.85 : 0.7);
              fillLight.position.set(-2.4, 1.6, 1.8);
              scene.add(fillLight);
              const rimLight = new THREE.DirectionalLight(isSophia ? 0xfff1de : 0xfff6ee, isSophia ? 0.95 : 0.5);
              rimLight.position.set(isSophia ? -0.55 : 0.2, 2.45, -2.5);
              scene.add(rimLight);

              const width = Math.max(1, gl.drawingBufferWidth);
              const height = Math.max(1, gl.drawingBufferHeight);
              const camera = new PerspectiveCamera(30, width / height, 0.1, 50);
              const mode = fill ? "fill" : size < 100 ? "compact" : "portrait";
              configureCamera(avatar, camera, width, height, mode, frameRef.current);
              const rig = collectNames(avatar);
              const mouth = speechChannel(rig.bones, rig.morphs);
              // Pose layer + gaze + locomotion; constructed after configureCamera so the base position is final.
              const runtime = new AvatarRuntime(avatar, loaded.animations, avatarMixer);
              const morphDriver = new AvatarMorphDriver();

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

              const clock = new Clock();
              const cameraWorld = new Vector3();
              let lastWidth = width;
              let lastHeight = height;
              let firstFrame = true;
              const home = camera.position.clone();
              let view: AvatarView = { ...avatarViewStore.get() };
              let lastBlur = 0;
              const draw = () => {
                if (!alive) return;
                frameId = requestAnimationFrame(draw);
                try {
                  const delta = Math.min(clock.getDelta(), 0.05);
                  if (!activeRef.current && !firstFrame) return;
                  const now = performance.now();
                  const live = conductorRef.current?.sample(now) ?? null;
                  const stepped = runtime.step({
                    delta,
                    nowMs: now,
                    directives: directivesRef.current,
                    legacyAction: actionRef.current,
                    musicPlaying: musicRuntime().playing,
                    speechText: speechTextRef.current,
                    speechStartedAt: speechStartedRef.current,
                    speech: live?.speaking ? { amplitude: live.amplitude, emphasis: live.emphasis } : null,
                    beats: live?.beats,
                  });
                  const morphValues = morphDriver.step({
                    dt: delta,
                    nowMs: now,
                    jaw: stepped.jaw,
                    speaking: stepped.speaking,
                    emotion: runtime.emotion,
                    context: runtime.context,
                    clipName: runtime.playing,
                    externalBlink: stepped.blink,
                  });
                  if (!applyMorphValues(avatar, morphValues)) {
                    applyFace(avatar, rig.boneObjects, stepped, mouth);
                  }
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
                    // The user's own turn/zoom (one finger / pinch), eased; Recenter glides back to home.
                    view = firstFrame ? { ...avatarViewStore.get() } : easeView(view, avatarViewStore.get(), delta);
                    // Close framing on her head and upper body; chest-up when the band is short (keyboard open).
                    const pose = roomCameraPose(camera.aspect, frameRef.current, view.zoom);
                    const ease = firstFrame ? 1 : Math.min(1, delta * 3);
                    home.x += (avatar.position.x - home.x) * ease;
                    home.y += (pose.cameraY - home.y) * ease;
                    home.z += (avatar.position.z + pose.distance - home.z) * ease;
                    // Cinematic offset on top of the home framing; all-zero is exactly home.
                    const shot = live?.camera ? clampShot(live.camera) : undefined;
                    const zoomed = shot && shot.zoom !== 1 ? roomCameraPose(camera.aspect, frameRef.current, view.zoom * shot.zoom) : pose;
                    const distance = home.z - avatar.position.z + (zoomed.distance - pose.distance);
                    const targetY = home.y + (zoomed.cameraY - pose.cameraY);
                    const orbit = (shot?.orbit ?? 0) + view.yaw;
                    camera.position.set(
                      home.x + Math.sin(orbit) * distance + (shot?.truckX ?? 0),
                      targetY,
                      avatar.position.z + Math.cos(orbit) * distance,
                    );
                    // Always look level at the same point on her, so resizing never tips the camera to the floor.
                    camera.lookAt(home.x, targetY, avatar.position.z);
                    if (shot?.yaw) camera.rotateY(shot.yaw);
                    if (shot?.roll) camera.rotateZ(shot.roll);
                    const blur = shot?.blur ?? 0;
                    if (Math.abs(blur - lastBlur) > 0.02 || (blur === 0 && lastBlur !== 0)) {
                      lastBlur = blur;
                      veil.setValue(blur);
                    }
                  }
                  // Gaze locks on the camera's final position for this frame (director moves included).
                  camera.updateMatrixWorld(true);
                  runtime.pose(camera.getWorldPosition(cameraWorld), delta, now);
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
              const preloadedDetail = mode !== "compact" ? cachedSkinIfReady(prepared, DETAIL_SLOTS) : null;
              if (preloadedDetail) {
                applySkin(avatar, prepared.plan, toTextures(prepared.plan, preloadedDetail, textures));
              }

              clock.getDelta();
              draw();

              if (mode !== "compact" && !preloadedDetail) {
                void (async () => {
                  try {
                    await new Promise<void>((resolve) => setTimeout(resolve, 1400));
                    for (const image of skinImagesFor(prepared.plan, DETAIL_SLOTS)) {
                      if (!alive) return;
                      const decoded = await loadSkinImage(prepared, image);
                      if (!alive) return;
                      const single = new Map<number, DecodedImage>([[image.index, decoded]]);
                      applySkin(avatar, prepared.plan, toTextures(prepared.plan, single, textures));
                      await new Promise<void>((resolve) => setTimeout(resolve, 160));
                    }
                  } catch (error) {
                    console.warn("[avatar] Detail maps are unavailable; keeping the colour-only look.", error);
                  }
                })();
              }
            } catch (error) {
              fail("Loading", error);
            }
          })();
        }}
      />
      </Animated.View>
      {fill ? <MotionVeil value={veil} colors={colors} /> : null}
      {fill && status.kind === "ready" ? <AvatarViewControls frame={band} characterId={characterId} /> : null}
      {fill && status.kind !== "ready" ? (
        <StageOverlay status={status} colors={colors} frame={band} characterId={characterId} onRetry={retry} />
      ) : null}
    </View>
  );
}

function percent(value: number) {
  return (Math.round(value * 1000) / 10 + "%") as "0%";
}

/**
 * Touch layer over her band: one finger turns her around, pinch zooms, double-tap or the Recenter
 * button brings her back to the home framing. Only empty parts of the room reach it (the room's own
 * UI sits on top), so chat, buttons and the panel keep working.
 */
function AvatarViewControls({ frame, characterId }: { frame: AvatarFrame; characterId: CharacterId }) {
  const copy = characterCopy(characterId);
  const [offHome, setOffHome] = useState(() => isOffHome(avatarViewStore.get()));
  const start = useRef<AvatarView>({ ...VIEW_HOME });
  const width = useRef(360);
  useEffect(() => avatarViewStore.subscribe(() => setOffHome(isOffHome(avatarViewStore.get()))), []);
  useEffect(() => () => avatarViewStore.recenter(), []);
  const turn = Gesture.Pan().runOnJS(true).maxPointers(1).minDistance(6)
    .onBegin(() => { start.current = avatarViewStore.get(); })
    .onUpdate((event) => avatarViewStore.set({ ...rotateView(start.current, event.translationX, width.current), zoom: avatarViewStore.get().zoom }));
  const pinch = Gesture.Pinch().runOnJS(true)
    .onBegin(() => { start.current = avatarViewStore.get(); })
    .onUpdate((event) => avatarViewStore.set({ ...zoomView(start.current, event.scale), yaw: avatarViewStore.get().yaw }));
  const reset = Gesture.Tap().runOnJS(true).numberOfTaps(2).onEnd(() => avatarViewStore.recenter());
  const gesture = Gesture.Simultaneous(turn, pinch, reset);
  return <>
    <GestureDetector gesture={gesture}>
      <View
        accessibilityLabel={copy.dragToTurnLabel}
        onLayout={(event) => { width.current = event.nativeEvent.layout.width; }}
        style={{ position: "absolute", left: 0, right: 0, top: percent(frame.top), bottom: percent(1 - frame.bottom) }}
      />
    </GestureDetector>
    {offHome ? <Pressable
      accessibilityRole="button"
      accessibilityLabel={copy.recenterLabel}
      onPress={() => avatarViewStore.recenter()}
      style={({ pressed }) => [styles.recenter, { bottom: percent(1 - frame.bottom + 0.015) }, pressed && { opacity: 0.7 }]}
    >
      <Ionicons name="locate" size={18} color="#FFFFFF" />
      <Text style={styles.recenterText}>{t("avatarStage.recenter")}</Text>
    </Pressable> : null}
  </>;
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
  characterId,
  onRetry,
}: {
  status: Exclude<StageStatus, { kind: "ready" }>;
  colors: AvatarBackdrop;
  frame: AvatarFrame;
  characterId: CharacterId;
  onRetry: () => void;
}) {
  const copy = characterCopy(characterId);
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
          <Text style={[styles.errorTitle, { color: colors.ink }]}>{copy.couldntAppear}</Text>
          <Text style={[styles.errorBody, { color: colors.muted }]}>{copy.modelDidntLoad}</Text>
          <Text numberOfLines={2} style={[styles.errorDetail, { color: colors.muted }]}>{status.message}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.tryLoadingAgain}
            onPress={onRetry}
            hitSlop={8}
            style={({ pressed }) => [styles.retry, { backgroundColor: colors.accent }, pressed && styles.retryPressed]}
          >
            <Ionicons name="refresh" size={16} color="#FFFFFF" />
            <Text style={styles.retryText}>{t("app.tryAgain")}</Text>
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
      <Text style={[styles.loaderTitle, { color: colors.ink }]}>{copy.arriving}</Text>
      <Text style={[styles.loaderPhase, { color: colors.muted }]}>{copy.phaseCopy[status.phase]}</Text>
    </View>
  );
}

/** Blink and mouth channels only; bone rotations come from AvatarRuntime. */
export function applyFace(
  model: Group,
  bones: Map<string, Bone>,
  frame: MotionFrame,
  mouth: "morph" | "jaw-bone" | "head",
) {
  clearMorphs(model);
  if (frame.blink > 0) applyMorph(model, /blink|eyeclose/i, frame.blink);
  if (mouth === "morph") {
    // Drive every speech morph (visemes + jaw) for Cream Knit facial bones.
    const morphs = new Set<string>();
    model.traverse((object) => {
      if (object instanceof Mesh && object.morphTargetDictionary) {
        for (const name of pickSpeechMorphNames(Object.keys(object.morphTargetDictionary))) morphs.add(name);
      }
    });
    if (morphs.size === 0) {
      applyMorph(model, /jaw|mouth|viseme/i, frame.jaw);
    } else {
      for (const name of morphs) applyMorph(model, new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), frame.jaw);
    }
  }
  if (mouth === "jaw-bone") {
    const jaw = bones.get("jaw") ?? [...bones.entries()].find(([name]) => /jaw|chin/i.test(name))?.[1];
    if (jaw) jaw.quaternion.multiply(new Quaternion().setFromEuler(new Euler(frame.jaw * 0.35, 0, 0, "YXZ")));
  }
}

function framed(size: number) {
  return { width: size, height: size, overflow: "hidden" as const, borderRadius: size < 100 ? size / 2 : 18 };
}

const styles = StyleSheet.create({
  recenter: { position: "absolute", right: 14, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, paddingHorizontal: 12, borderRadius: 20, backgroundColor: "rgba(20,18,32,0.62)", borderWidth: 1, borderColor: "rgba(255,255,255,0.25)" },
  recenterText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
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
