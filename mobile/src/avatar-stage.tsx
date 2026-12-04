import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { Asset } from "expo-asset";
import { File } from "expo-file-system";
import React, { useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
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
  createMotion,
  directiveFromLegacyAction,
  speechChannel,
  stepMotion,
  type MotionFrame,
  type MotionState,
  type SophiaActionDirective,
} from "./avatar-motion";
import { decodeAvatarImage, detachGlbImageReferences, type DecodedImage } from "./avatar-textures";
import { PersonBadge } from "./person-badge";
import type { AvatarPerson } from "../../frontend/lib/avatar/config";

const MODEL_ASSET = require("../assets/avatars/companion.glb");
const TEXTURE_ASSETS = {
  albedo: require("../assets/avatars/companion-albedo.jpg"),
  normal: require("../assets/avatars/companion-normal.png"),
  metal: require("../assets/avatars/companion-metallic-roughness.png"),
} as const;

type CachedAssets = {
  model: Uint8Array;
  albedo: DecodedImage;
  normal: DecodedImage;
  metal: DecodedImage;
};

let cachedAssets: Promise<CachedAssets> | null = null;

async function readBundledBytes(moduleId: number): Promise<Uint8Array> {
  const asset = await Asset.fromModule(moduleId).downloadAsync();
  const uri = asset.localUri ?? asset.uri;
  if (!uri) throw new Error("The bundled avatar asset has no file.");
  if (uri.startsWith("file://")) return new Uint8Array(await new File(uri).arrayBuffer());
  const response = await fetch(uri);
  if (!response.ok) throw new Error("The bundled avatar asset could not be read.");
  return new Uint8Array(await response.arrayBuffer());
}

function loadAssets() {
  cachedAssets ??= (async () => {
    const [model, albedoBytes, normalBytes, metalBytes] = await Promise.all([
      readBundledBytes(MODEL_ASSET),
      readBundledBytes(TEXTURE_ASSETS.albedo),
      readBundledBytes(TEXTURE_ASSETS.normal),
      readBundledBytes(TEXTURE_ASSETS.metal),
    ]);
    return {
      model,
      albedo: decodeAvatarImage("companion-albedo.jpg", albedoBytes),
      normal: decodeAvatarImage("companion-normal.png", normalBytes),
      metal: decodeAvatarImage("companion-metallic-roughness.png", metalBytes),
    };
  })();
  return cachedAssets;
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

function presentMaterials(model: Group, maps: { albedo: DataTexture; normal: DataTexture; metal: DataTexture }) {
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    const hasVertexColors = Boolean(object.geometry.getAttribute("color"));
    for (const material of materials) {
      if (!(material instanceof MeshStandardMaterial)) continue;
      material.map = maps.albedo;
      material.normalMap = maps.normal;
      material.metalnessMap = maps.metal;
      material.roughnessMap = maps.metal;
      material.metalness = 1;
      material.roughness = 1;
      material.vertexColors = hasVertexColors;
      material.map.colorSpace = THREE.SRGBColorSpace;
      material.normalMap.colorSpace = THREE.NoColorSpace;
      material.metalnessMap.colorSpace = THREE.NoColorSpace;
      material.roughnessMap.colorSpace = THREE.NoColorSpace;
      material.needsUpdate = true;
    }
  });
}

function configureCamera(model: Group, camera: PerspectiveCamera, width: number, height: number, mode: "compact" | "portrait" | "fill") {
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
    camera.fov = 30;
    camera.position.set(0, 0.95, 3.35);
    camera.lookAt(0, 0.95, 0);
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
      boneObjects.set(object.name, object as Bone);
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

export function AvatarStage({
  person,
  size = 280,
  action,
  directives,
  speechText = "",
  speechStartedAt = null,
  active = true,
  fill = false,
}: {
  person?: AvatarPerson | null;
  size?: number;
  action: AvatarAction;
  directives?: SophiaActionDirective[];
  speechText?: string;
  speechStartedAt?: number | null;
  active?: boolean;
  fill?: boolean;
}) {
  const stop = useRef<(() => void) | null>(null);
  const actionRef = useRef(action);
  const directivesRef = useRef(directives ?? []);
  const speechTextRef = useRef(speechText);
  const speechStartedRef = useRef(speechStartedAt);
  const activeRef = useRef(active);
  const [failed, setFailed] = useState(false);
  actionRef.current = action;
  directivesRef.current = directives ?? [];
  speechTextRef.current = speechText;
  speechStartedRef.current = speechStartedAt;
  activeRef.current = active && AppState.currentState !== "background" && AppState.currentState !== "inactive";

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      activeRef.current = active && state !== "background" && state !== "inactive";
    });
    return () => subscription.remove();
  }, [active]);

  useEffect(() => () => stop.current?.(), []);

  if (failed) {
    return <View style={fill ? styles.fill : framed(size)}><PersonBadge person={person} size={fill ? 96 : size} /></View>;
  }

  return (
    <View pointerEvents="none" style={fill ? styles.fill : framed(size)}>
      {fill ? <View style={styles.sky} /> : null}
      {fill ? <View style={styles.floor} /> : null}
      <GLView
        pointerEvents="none"
        style={fill ? StyleSheet.absoluteFill : { width: size, height: size }}
        onContextCreate={(gl: ExpoWebGLRenderingContext) => {
          let alive = true;
          let frameId = 0;
          let renderer: Renderer | null = null;
          let model: Group | null = null;
          let mixer: AnimationMixer | null = null;
          const cleanup = () => {
            if (!alive) return;
            alive = false;
            cancelAnimationFrame(frameId);
            if (model) disposeAvatar(model, mixer, renderer);
            else renderer?.dispose();
          };
          stop.current?.();
          stop.current = cleanup;
          setFailed(false);

          void (async () => {
            try {
              const assets = await loadAssets();
              if (!alive) return;
              const detached = detachGlbImageReferences(assets.model).buffer as ArrayBuffer;
              const loaded: unknown = await new Promise((resolve, reject) => {
                new GLTFLoader().parse(detached, "", resolve, reject);
              });
              if (!alive || !isLoadedAvatar(loaded)) {
                if (alive) throw new Error("The bundled avatar GLB could not be parsed.");
                return;
              }

              model = loaded.scene;
              const maps = {
                albedo: makeDataTexture(assets.albedo),
                normal: makeDataTexture(assets.normal),
                metal: makeDataTexture(assets.metal),
              };
              presentMaterials(model, maps);
              const scene = new Scene();
              scene.add(model);
              mixer = new AnimationMixer(model);
              scene.add(new THREE.HemisphereLight(0xf7f8fb, 0xc5ccd4, 0.72));
              const keyLight = new THREE.DirectionalLight(0xffffff, 2.15);
              keyLight.position.set(1.4, 3.4, 2.6);
              scene.add(keyLight);
              const fillLight = new THREE.DirectionalLight(0xe7eeff, 0.7);
              fillLight.position.set(-2.4, 1.6, 1.8);
              scene.add(fillLight);
              const rimLight = new THREE.DirectionalLight(0xfff6ee, 0.42);
              rimLight.position.set(0.2, 2.4, -2.8);
              scene.add(rimLight);

              const width = Math.max(1, gl.drawingBufferWidth);
              const height = Math.max(1, gl.drawingBufferHeight);
              const camera = new PerspectiveCamera(30, width / height, 0.1, 50);
              const mode = fill ? "fill" : size < 100 ? "compact" : "portrait";
              configureCamera(model, camera, width, height, mode);
              const baseX = model.position.x;
              const baseZ = model.position.z;
              const rig = collectNames(model);
              const mouth = speechChannel(rig.bones, rig.morphs);

              renderer = new Renderer({ gl, alpha: true, antialias: false, powerPreference: "low-power" });
              renderer.setSize(width, height);
              renderer.setClearColor(0x000000, 0);
              renderer.outputColorSpace = THREE.SRGBColorSpace;
              renderer.toneMapping = THREE.ACESFilmicToneMapping;
              renderer.toneMappingExposure = 1.05;

              const clips = new Map(loaded.animations.map((clip) => [clip.name, clip]));
              const actions = new Map<string, AnimationAction>();
              for (const [name, clip] of clips) actions.set(name, mixer.clipAction(clip));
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
              const draw = () => {
                if (!alive || !renderer || !mixer || !model) return;
                frameId = requestAnimationFrame(draw);
                try {
                  const delta = Math.min(clock.getDelta(), 0.05);
                  if (!activeRef.current) return;
                  const now = performance.now();
                  const activeDirectives = directivesRef.current.length > 0
                    ? directivesRef.current
                    : [directiveFromLegacyAction(actionRef.current)];
                  const nextSignature = `${JSON.stringify(activeDirectives)}|${actionRef.current}`;
                  if (!motion || nextSignature !== signature) {
                    signature = nextSignature;
                    motion = createMotion(activeDirectives, now, { x: motion?.positionX ?? 0, z: motion?.positionZ ?? 0 });
                  }
                  const stepped = stepMotion(motion, {
                    dt: delta,
                    nowMs: now,
                    speechText: speechTextRef.current,
                    speechStartedAt: speechStartedRef.current,
                  });
                  motion = stepped.state;
                  play(stepped.frame.clip, stepped.frame.loop, stepped.frame.speed);
                  mixer.update(delta);
                  applyPose(model, rig.boneObjects, stepped.frame, mouth, euler, deltaQuat);
                  model.position.x = baseX + stepped.frame.positionX;
                  model.position.z = baseZ + stepped.frame.positionZ;
                  model.rotation.y = stepped.frame.facingYaw;
                  const resizedWidth = Math.max(1, gl.drawingBufferWidth);
                  const resizedHeight = Math.max(1, gl.drawingBufferHeight);
                  if (resizedWidth !== lastWidth || resizedHeight !== lastHeight) {
                    lastWidth = resizedWidth;
                    lastHeight = resizedHeight;
                    renderer.setSize(resizedWidth, resizedHeight);
                    camera.aspect = resizedWidth / resizedHeight;
                    camera.updateProjectionMatrix();
                  }
                  renderer.render(scene, camera);
                  gl.endFrameEXP();
                } catch (error) {
                  console.warn("Could not render the animated avatar; showing the profile fallback.", error);
                  cleanup();
                  setFailed(true);
                }
              };
              frameId = requestAnimationFrame(draw);
            } catch (error) {
              if (!alive) return;
              console.warn("Could not initialize the animated avatar; showing the profile fallback.", error);
              cleanup();
              setFailed(true);
            }
          })();
        }}
      />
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
    const bone = bones.get(offset.bone);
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
  fill: { flex: 1, backgroundColor: "#d7e3f2" },
  sky: { position: "absolute", top: 0, left: 0, right: 0, height: "58%", backgroundColor: "#d5e3f3" },
  floor: { position: "absolute", bottom: 0, left: 0, right: 0, height: "48%", backgroundColor: "#efe6da" },
});
