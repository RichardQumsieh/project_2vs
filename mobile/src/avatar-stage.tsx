import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { Asset } from "expo-asset";
import { File } from "expo-file-system";
import React, { useEffect, useRef, useState } from "react";
import { AppState, Platform, View } from "react-native";
import { Renderer, TextureLoader as ExpoTextureLoader, THREE } from "expo-three";
import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  Clock,
  Group,
  Mesh,
  PerspectiveCamera,
  Scene,
  Vector3,
  type TextureLoader as ThreeTextureLoader,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { avatarClipForAction, avatarTextureFilename, type AvatarAction, type AvatarTextureFilename } from "./avatar-director";
import { PersonBadge } from "./person-badge";
import type { AvatarPerson } from "../../frontend/lib/avatar/config";

const MODEL_ASSET = require("../assets/avatars/companion.glb");
const TEXTURE_ASSETS: Record<AvatarTextureFilename, number> = {
  "companion-normal.png": require("../assets/avatars/companion-normal.png"),
  "companion-albedo.jpg": require("../assets/avatars/companion-albedo.jpg"),
  "companion-metallic-roughness.png": require("../assets/avatars/companion-metallic-roughness.png"),
};
const ACTION_FADE_SECONDS = 0.28;
let avatarTextureLoaderInstalled = false;

function installAvatarTextureLoader() {
  if (avatarTextureLoaderInstalled) return;
  const loadTexture = THREE.TextureLoader.prototype.load;
  THREE.TextureLoader.prototype.load = function (
    this: ThreeTextureLoader,
    uri: string,
    onLoad?: (texture: THREE.Texture) => void,
    onProgress?: (event: ProgressEvent) => void,
    onError?: (event: unknown) => void,
  ) {
    const filename = avatarTextureFilename(uri);
    if (!filename) return loadTexture.call(this, uri, onLoad, onProgress, onError);
    if (Platform.OS === "web") {
      return new ExpoTextureLoader(this.manager).load(
        TEXTURE_ASSETS[filename],
        onLoad,
        onProgress,
        onError,
      );
    }

    const texture = new THREE.Texture();
    void Asset.fromModule(TEXTURE_ASSETS[filename])
      .downloadAsync()
      .then((asset) => {
        if (!asset.localUri?.startsWith("file://")) {
          throw new Error(`The bundled avatar texture ${filename} has no local file.`);
        }
        texture.image = asset;
        texture.needsUpdate = true;
        onLoad?.(texture);
      })
      .catch((error: unknown) => {
        if (onError) {
          onError(error);
        } else {
          console.warn(`Could not load the bundled avatar texture ${filename}.`, error);
        }
      });
    return texture;
  };
  avatarTextureLoaderInstalled = true;
}

type LoadedAvatar = {
  scene: Group;
  animations: AnimationClip[];
};

function isLoadedAvatar(value: unknown): value is LoadedAvatar {
  if (typeof value !== "object" || value === null || !("scene" in value) || !("animations" in value)) {
    return false;
  }
  return value.scene instanceof Group &&
    Array.isArray(value.animations) &&
    value.animations.every((animation) => animation instanceof AnimationClip);
}

function configureCamera(model: Group, camera: PerspectiveCamera, width: number, height: number, compact: boolean) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new Vector3());
  if (!Number.isFinite(size.y) || size.y <= 0) {
    throw new Error("The avatar model has no measurable height.");
  }
  model.scale.setScalar(1.75 / size.y);
  model.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(model);
  const center = scaledBox.getCenter(new Vector3());
  model.position.x -= center.x;
  model.position.y -= scaledBox.min.y;
  model.position.z -= center.z;
  camera.aspect = width / Math.max(1, height);
  camera.fov = compact ? 42 : 35;
  camera.position.set(0, compact ? 1.32 : 0.98, compact ? 1.75 : 3.8);
  camera.lookAt(0, compact ? 1.3 : 0.9, 0);
  camera.updateProjectionMatrix();
}

async function loadAvatarModel(): Promise<LoadedAvatar> {
  const asset = await Asset.fromModule(MODEL_ASSET).downloadAsync();
  if (!asset.localUri) throw new Error("The bundled avatar asset has no local file.");
  const data = await new File(asset.localUri).arrayBuffer();
  return new Promise((resolve, reject) => {
    new GLTFLoader().parse(data, "", resolve, reject);
  });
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

export function AvatarStage({
  person,
  size,
  action,
  active = true,
}: {
  person?: AvatarPerson | null;
  size: number;
  action: AvatarAction;
  active?: boolean;
}) {
  const stop = useRef<(() => void) | null>(null);
  const actionRef = useRef(action);
  const activeRef = useRef(active);
  const [failed, setFailed] = useState(false);
  actionRef.current = action;
  activeRef.current = active && AppState.currentState !== "background" && AppState.currentState !== "inactive";

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      activeRef.current = active && state !== "background" && state !== "inactive";
    });
    return () => subscription.remove();
  }, [active]);

  useEffect(() => () => stop.current?.(), []);

  if (failed) return <PersonBadge person={person} size={size} />;

  return (
    <View
      style={{
        width: size,
        height: size,
        overflow: "hidden",
        borderRadius: size < 100 ? size / 2 : 18,
      }}
    >
      <GLView
        pointerEvents="none"
        style={{ width: size, height: size }}
        onContextCreate={(gl: ExpoWebGLRenderingContext) => {
          let alive = true;
          let frame = 0;
          let renderer: Renderer | null = null;
          let model: Group | null = null;
          let mixer: AnimationMixer | null = null;
          const cleanup = () => {
            if (!alive) return;
            alive = false;
            cancelAnimationFrame(frame);
            if (model) disposeAvatar(model, mixer, renderer);
            else renderer?.dispose();
          };
          stop.current?.();
          stop.current = cleanup;
          setFailed(false);

          void (async () => {
            try {
              installAvatarTextureLoader();
              const loaded: unknown = await loadAvatarModel();
              if (!alive || !isLoadedAvatar(loaded)) {
                if (alive) throw new Error("The bundled avatar GLB could not be parsed.");
                return;
              }

              model = loaded.scene;
              const scene = new Scene();
              scene.add(model);
              mixer = new AnimationMixer(model);
              scene.add(new THREE.HemisphereLight(0xffffff, 0x4b3b58, 2.1));
              const keyLight = new THREE.DirectionalLight(0xffead5, 2.4);
              keyLight.position.set(-2.2, 3.4, 4);
              scene.add(keyLight);
              const fillLight = new THREE.DirectionalLight(0x9eb7ff, 1.1);
              fillLight.position.set(2.4, 1.8, -2.5);
              scene.add(fillLight);

              const width = Math.max(1, gl.drawingBufferWidth);
              const height = Math.max(1, gl.drawingBufferHeight);
              const camera = new PerspectiveCamera(35, width / height, 0.1, 50);
              configureCamera(model, camera, width, height, size < 100);

              renderer = new Renderer({
                gl,
                alpha: true,
                antialias: false,
                powerPreference: "low-power",
              });
              renderer.setSize(width, height);
              renderer.setClearColor(0x000000, 0);
              renderer.outputColorSpace = THREE.SRGBColorSpace;
              renderer.toneMapping = THREE.ACESFilmicToneMapping;
              renderer.toneMappingExposure = 1.1;
              let lastWidth = width;
              let lastHeight = height;

              const clips = new Map(loaded.animations.map((clip) => [clip.name, clip]));
              const actions = new Map<string, AnimationAction>();
              for (const [name, clip] of clips) actions.set(name, mixer.clipAction(clip));

              let currentAction: AnimationAction | null = null;
              let currentName = "";
              function play(name: string) {
                if (name === currentName) return;
                const clipName = clips.has(name) ? name : "Idle_9";
                const next = actions.get(clipName);
                if (!next) throw new Error(`The avatar is missing the ${clipName} animation.`);
                const looping = clipName === "Idle_9" ||
                  clipName === "Walking" ||
                  clipName === "Listening_Gesture" ||
                  clipName === "Long_Breathe_and_Look_Around" ||
                  clipName === "Running" ||
                  clipName === "Shake_It_Off_Dance";
                next.reset();
                next.setLoop(looping ? THREE.LoopRepeat : THREE.LoopOnce, looping ? Infinity : 1);
                next.clampWhenFinished = !looping;
                next.fadeIn(ACTION_FADE_SECONDS).play();
                currentAction?.fadeOut(ACTION_FADE_SECONDS);
                currentAction = next;
                currentName = clipName;
              }

              mixer.addEventListener("finished", (event) => {
                if (event.action === currentAction && currentName !== "Idle_9") play("Idle_9");
              });
              play(avatarClipForAction(actionRef.current));
              const clock = new Clock();
              let lastDraw = 0;
              const draw = () => {
                if (!alive || !renderer || !mixer || !model) return;
                frame = requestAnimationFrame(draw);
                try {
                  const delta = Math.min(clock.getDelta(), 0.05);
                  if (!activeRef.current) return;
                  play(avatarClipForAction(actionRef.current));
                  mixer.update(delta);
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
              frame = requestAnimationFrame(draw);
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
