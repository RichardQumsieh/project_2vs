import { idlePose, poseAt, type AvatarAnimation } from "../../frontend/lib/avatar/pose";
import {
  multiply,
  rotateX,
  rotateY,
  rotateZ,
  scale,
  translate,
  type Mat4,
  type Vec3,
} from "../../frontend/lib/avatar/mat4";
import type { AvatarMeshGroup, AvatarModel } from "./avatar-model";

export type MobileAvatarAnimation = AvatarAnimation | "roam";
export type MobileSpeechCue = { word: string; elapsedMs: number };

export type MobileAvatarPose = {
  rootX: number;
  rootY: number;
  rootZ: number;
  bodyRotY: number;
  headRotX: number;
  headRotY: number;
  armLRotX: number;
  armLRotZ: number;
  armRRotX: number;
  armRRotZ: number;
  legLRotX: number;
  legRRotX: number;
  mouthOpen: number;
  eyeBlink: number;
  eyeLookX: number;
  eyeLookY: number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(value: number): number {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function blinkAt(elapsedMs: number): number {
  const phase = (elapsedMs + 2900) % 3900;
  if (phase < 125) return Math.sin((phase / 125) * Math.PI);
  if (phase > 210 && phase < 300) return Math.sin(((phase - 210) / 90) * Math.PI) * 0.7;
  return 0;
}

function isSpeechGlyph(character: string): boolean {
  if (/[a-z0-9]/i.test(character)) return true;
  const code = character.codePointAt(0) ?? 0;
  return code >= 0x80 &&
    !/\s/.test(character) &&
    code !== 0x060c &&
    code !== 0x061b &&
    code !== 0x061f &&
    !(code >= 0x2000 && code <= 0x206f) &&
    !(code >= 0x3000 && code <= 0x303f);
}

function visemeFor(character: string): number {
  if (!isSpeechGlyph(character)) return 0;
  if ("ae".includes(character)) return 0.9;
  if ("ou".includes(character)) return 0.64;
  if ("iy".includes(character)) return 0.42;
  if ("bmp".includes(character)) return 0;
  if ("fv".includes(character)) return 0.14;
  if ("lnrtd".includes(character)) return 0.3;
  if ((character.codePointAt(0) ?? 0) > 0x7f) {
    return 0.3 + ((character.codePointAt(0)! % 4) * 0.12);
  }
  return 0.22;
}

function wordMouthShape(word: string, elapsedMs: number): number {
  const characters = [...word.toLowerCase()].filter(isSpeechGlyph);
  if (characters.length === 0) return 0;
  const duration = Math.max(150, characters.length * 72);
  if (elapsedMs >= duration) return 0;
  const position = (elapsedMs / duration) * characters.length;
  const index = Math.floor(position);
  const progress = position - index;
  const current = visemeFor(characters[index] ?? "");
  const next = characters[index + 1] ? visemeFor(characters[index + 1]!) : 0;
  const envelope = Math.min(1, elapsedMs / 35, (duration - elapsedMs) / 45);
  return clamp((current + (next - current) * smoothstep(progress)) * envelope, 0, 1);
}

function mouthShape(
  text: string | undefined,
  elapsedMs: number,
  speechCue?: MobileSpeechCue,
  speechActive?: boolean,
): number {
  if (speechActive === false) return 0;
  if (speechCue) return wordMouthShape(speechCue.word, speechCue.elapsedMs);
  if (!text?.trim()) {
    return Math.max(0, Math.sin(elapsedMs / 1000 * 8)) * 0.55;
  }
  const characters = [...text.toLowerCase()].filter((character) =>
    isSpeechGlyph(character) || /\s/.test(character) || /[,.!?;:'-]/.test(character),
  );
  if (characters.length === 0) return 0;
  const total = Math.max(650, characters.length * 58 + (text.match(/\s/g)?.length ?? 0) * 55);
  if (elapsedMs >= total) return 0;
  const position = (elapsedMs / total) * characters.length;
  const index = Math.floor(position);
  const progress = position - index;
  const current = visemeFor(characters[index] ?? "");
  const next = characters[index + 1] ? visemeFor(characters[index + 1]!) : 0;
  const eased = smoothstep(progress);
  const envelope = Math.min(1, elapsedMs / 140, (total - elapsedMs) / 140);
  return clamp((current + (next - current) * eased) * envelope, 0, 1);
}

function idleMobilePose(elapsedMs: number): MobileAvatarPose {
  const base = idlePose(elapsedMs);
  return {
    rootX: 0,
    rootY: base.bodyY,
    rootZ: 0,
    bodyRotY: base.bodyRotY,
    headRotX: base.headRotX,
    headRotY: base.headRotY,
    armLRotX: base.armLRotX,
    armLRotZ: 0,
    armRRotX: base.armRRotX,
    armRRotZ: base.armRRotZ,
    legLRotX: 0,
    legRRotX: 0,
    mouthOpen: 0,
    eyeBlink: blinkAt(elapsedMs),
    eyeLookX: Math.sin(elapsedMs / 1000 * 0.54) * 0.009,
    eyeLookY: Math.sin(elapsedMs / 1000 * 0.82) * 0.006,
  };
}

function roamPose(elapsedMs: number): MobileAvatarPose {
  const seconds = elapsedMs / 1000;
  const cycle = seconds % 12;
  const movingOut = cycle < 4;
  const movingBack = cycle >= 6 && cycle < 10;
  const moving = movingOut || movingBack;
  const progress = movingOut
    ? smoothstep(cycle / 4)
    : movingBack
      ? 1 - smoothstep((cycle - 6) / 4)
      : cycle < 6 ? 1 : 0;
  const walking = moving ? Math.sin(Math.PI * (movingOut ? cycle / 4 : (cycle - 6) / 4)) : 0;
  const stride = seconds * 6.2;
  const pauseProgress = cycle >= 4 && cycle < 6
    ? (cycle - 4) / 2
    : cycle >= 10 ? (cycle - 10) / 2 : 0;
  const gesture = cycle >= 4 && cycle < 6 || cycle >= 10
    ? Math.sin(Math.PI * pauseProgress)
    : 0;
  const turn = moving ? (movingOut ? 0.42 : -0.42) : 0;
  return {
    rootX: -0.23 + progress * 0.46,
    rootY: Math.abs(Math.sin(stride)) * 0.026 * walking + Math.sin(seconds * 2.2) * 0.009,
    rootZ: Math.sin(progress * Math.PI) * 0.105,
    bodyRotY: turn + Math.sin(seconds * 0.29) * 0.055,
    headRotX: Math.sin(seconds * 1.7) * 0.035 - 0.025 * walking,
    headRotY: -turn * 0.35 + Math.sin(seconds * 1.05) * 0.07,
    armLRotX: Math.sin(stride + Math.PI) * 0.38 * walking,
    armLRotZ: -0.08 * walking,
    armRRotX: Math.sin(stride) * 0.38 * walking - 1.45 * gesture,
    armRRotZ: -0.28 * gesture,
    legLRotX: Math.sin(stride) * 0.46 * walking,
    legRRotX: Math.sin(stride + Math.PI) * 0.46 * walking,
    mouthOpen: gesture * 0.08,
    eyeBlink: blinkAt(elapsedMs),
    eyeLookX: Math.sin(seconds * 0.7) * 0.012,
    eyeLookY: Math.sin(seconds * 1.1) * 0.006,
  };
}

export function mobileAvatarPoseAt(
  animation: MobileAvatarAnimation,
  elapsedMs: number,
  playing: boolean,
  speechText?: string,
  speechCue?: MobileSpeechCue,
  speechActive?: boolean,
): MobileAvatarPose {
  if (!playing) return idleMobilePose(elapsedMs);
  if (animation === "roam") return roamPose(elapsedMs);
  if (animation === "talk") {
    const pose = idleMobilePose(elapsedMs);
    pose.mouthOpen = mouthShape(speechText, elapsedMs, speechCue, speechActive);
    pose.headRotX += Math.sin(elapsedMs / 1000 * 2.6) * 0.035;
    pose.headRotY += Math.sin(elapsedMs / 1000 * 1.8) * 0.055;
    pose.armRRotX = -0.11 + Math.sin(elapsedMs / 1000 * 3.5) * 0.07;
    pose.armLRotX = Math.sin(elapsedMs / 1000 * 2.5) * 0.035;
    return pose;
  }

  const pose = poseAt(animation, elapsedMs, true);
  return {
    rootX: 0,
    rootY: pose.bodyY,
    rootZ: 0,
    bodyRotY: pose.bodyRotY,
    headRotX: pose.headRotX,
    headRotY: pose.headRotY,
    armLRotX: pose.armLRotX,
    armLRotZ: 0,
    armRRotX: pose.armRRotX,
    armRRotZ: pose.armRRotZ,
    legLRotX: animation === "dance" ? Math.sin(elapsedMs / 1000 * 5) * 0.32 : 0,
    legRRotX: animation === "dance" ? Math.sin(elapsedMs / 1000 * 5 + Math.PI) * 0.32 : 0,
    mouthOpen: pose.mouthOpen,
    eyeBlink: blinkAt(elapsedMs),
    eyeLookX: Math.sin(elapsedMs / 1000 * 0.56) * 0.009,
    eyeLookY: Math.sin(elapsedMs / 1000 * 0.85) * 0.006,
  };
}

export function blendMobileAvatarPoses(
  from: MobileAvatarPose,
  to: MobileAvatarPose,
  progress: number,
): MobileAvatarPose {
  const amount = smoothstep(progress);
  const blend = (key: keyof MobileAvatarPose) => from[key] + (to[key] - from[key]) * amount;
  return {
    rootX: blend("rootX"),
    rootY: blend("rootY"),
    rootZ: blend("rootZ"),
    bodyRotY: blend("bodyRotY"),
    headRotX: blend("headRotX"),
    headRotY: blend("headRotY"),
    armLRotX: blend("armLRotX"),
    armLRotZ: blend("armLRotZ"),
    armRRotX: blend("armRRotX"),
    armRRotZ: blend("armRRotZ"),
    legLRotX: blend("legLRotX"),
    legRRotX: blend("legRRotX"),
    mouthOpen: blend("mouthOpen"),
    eyeBlink: blend("eyeBlink"),
    eyeLookX: blend("eyeLookX"),
    eyeLookY: blend("eyeLookY"),
  };
}

function pivotRotation(pivot: Vec3, x: number, y: number, z: number): Mat4 {
  return multiply(
    translate(pivot[0], pivot[1], pivot[2]),
    multiply(multiply(rotateZ(z), rotateY(y)), multiply(rotateX(x), translate(-pivot[0], -pivot[1], -pivot[2]))),
  );
}

export function mobileAvatarGroupMatrix(
  group: AvatarMeshGroup,
  pose: MobileAvatarPose,
  model: AvatarModel,
): Mat4 {
  const root = multiply(
    translate(pose.rootX, pose.rootY, pose.rootZ),
    rotateY(pose.bodyRotY),
  );
  if (group === "body") return root;
  if (group === "head" || group === "hair" || group === "face" || group === "accessory") {
    return multiply(root, pivotRotation(model.pivots.head, pose.headRotX, pose.headRotY, 0));
  }
  if (group === "eyes") {
    const head = multiply(root, pivotRotation(model.pivots.head, pose.headRotX, pose.headRotY, 0));
    const scaleY = Math.max(0.06, 1 - pose.eyeBlink * 0.95);
    return multiply(
      head,
      multiply(
        translate(pose.eyeLookX, 1.56 + pose.eyeLookY, 0),
        multiply(scale(1, scaleY, 1), translate(0, -1.56, 0)),
      ),
    );
  }
  if (group === "mouth") {
    const head = multiply(root, pivotRotation(model.pivots.head, pose.headRotX, pose.headRotY, 0));
    const [x, y, z] = model.pivots.mouth;
    return multiply(
      head,
      multiply(
        multiply(translate(x, y, z), scale(1, 0.22 + pose.mouthOpen * 3.4, 1)),
        translate(-x, -y, -z),
      ),
    );
  }
  if (group === "armL") {
    return multiply(root, pivotRotation(model.pivots.armL, pose.armLRotX, 0, pose.armLRotZ));
  }
  if (group === "armR") {
    return multiply(root, pivotRotation(model.pivots.armR, pose.armRRotX, 0, pose.armRRotZ));
  }
  if (group === "legL") {
    return multiply(root, pivotRotation(model.pivots.legL, pose.legLRotX, 0, 0));
  }
  return multiply(root, pivotRotation(model.pivots.legR, pose.legRRotX, 0, 0));
}
