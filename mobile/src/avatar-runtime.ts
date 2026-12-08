/**
 * The per-frame avatar driver, free of React Native so the exact same code runs
 * in the app (avatar-stage.tsx) and in the headless presence test.
 *
 * Frame order (matters):
 *   1. stepMotion → which clip, where to stand, which offsets
 *   2. rig.restoreBase → mixer.update → rig.captureBase   (no accumulation)
 *   3. root position + damped heading (faces the camera when still)
 *   4. caller positions the camera
 *   5. pose(): body offsets → camera gaze → head life → joint limits
 */
import { AnimationAction, AnimationClip, AnimationMixer, LoopOnce, LoopRepeat, Object3D, Vector3 } from "three";
import {
  SOPHIA_CLIPS,
  STRIDE_SPEED,
  canonicalBoneName,
  clipInfo,
  createMotion,
  directiveFromLegacyAction,
  stepMotion,
  type MotionBeat,
  type MotionFrame,
  type MotionState,
  type SophiaActionDirective,
  type SpeechDrive,
} from "./avatar-motion";
import { AvatarRig, Presence, makeInPlace, stepHeading } from "./avatar-pose";
import { resolveClipTable, type ClipKind } from "./clip-resolve";

const DEG = Math.PI / 180;
const LOCOMOTION_LOGICAL = ["walk", "walkBack", "run"] as const;
/** Gestures that read better as a full-body clip; nod/shake stay procedural so the camera gaze keeps them. */
const CLIP_GESTURES = ["wave", "point", "shrug", "celebrate"] as const;
const IDLE_VARIANT_MS = 16_000;
const TALK_VARIANT_MS = 7_000;
const GESTURE_FADE = 0.35;

/** Ground speed (m/s at the avatar's world scale) of a clip's hips travel, before it is made in place. */
export function measureStrideSpeed(clip: AnimationClip, avatar: Object3D) {
  const track = clip.tracks.find((candidate) => candidate.name.endsWith(".position")
    && canonicalBoneName(candidate.name.split(".")[0] ?? "") === "hips");
  if (!track || clip.duration <= 0 || track.values.length < 6) return 0;
  const v = track.values;
  const last = v.length - 3;
  const distance = Math.hypot((v[last] ?? 0) - (v[0] ?? 0), (v[last + 2] ?? 0) - (v[2] ?? 0));
  avatar.updateMatrixWorld(true);
  let hips: Object3D | undefined;
  avatar.traverse((object) => {
    if (!hips && canonicalBoneName(object.name) === "hips") hips = object;
  });
  const scale = hips?.parent ? hips.parent.getWorldScale(new Vector3()).x : 1;
  return (distance * scale) / clip.duration;
}

export type RuntimeInput = {
  delta: number;
  nowMs: number;
  directives: readonly SophiaActionDirective[];
  legacyAction: string;
  speechText?: string;
  speechStartedAt?: number | null;
  speech?: SpeechDrive | null;
  beats?: readonly MotionBeat[];
};

export class AvatarRuntime {
  readonly rig: AvatarRig;
  readonly presence = new Presence();
  readonly mixer: AnimationMixer;
  private readonly avatar: Object3D;
  private readonly clips: Map<string, AnimationClip>;
  /** Library clip name (CLIP_LIBRARY) → real clip on this GLB. */
  private readonly aliases = new Map<string, string>();
  readonly table: Record<ClipKind, string | null>;
  readonly clipGestures: ReadonlySet<string>;
  private readonly strideRatio = new Map<string, number>();
  private gestureName = "";
  private gestureUntilMs = 0;
  private lastGesture: string | null = null;
  private readonly actions = new Map<string, AnimationAction>();
  private readonly defaultClip: string;
  private currentAction: AnimationAction | null = null;
  private currentName = "";
  private motion: MotionState | null = null;
  private signature = "";
  private readonly baseX: number;
  private readonly baseZ: number;
  heading = 0;
  private first = true;
  lastFrame: MotionFrame | null = null;
  private readonly lastCamera = new Vector3(0, 1.5, 3);

  constructor(avatar: Object3D, animations: readonly AnimationClip[], mixer = new AnimationMixer(avatar)) {
    this.avatar = avatar;
    this.mixer = mixer;
    const available = animations.map((clip) => clip.name);
    this.table = resolveClipTable(available);
    this.defaultClip = this.table.idle ?? available[0] ?? clipInfo("idle").name;
    for (const kind of SOPHIA_CLIPS) {
      this.aliases.set(clipInfo(kind).name, this.table[kind as ClipKind] ?? this.defaultClip);
    }
    // Library names win over identically named clips (Idle_9 is "idle", which is Listening_Gesture on Cream Knit).
    if (this.table.idle) this.aliases.set(clipInfo("idle").name, this.table.idle);
    this.clipGestures = new Set(CLIP_GESTURES.filter((gesture) => this.table[gesture]));
    for (const kind of LOCOMOTION_LOGICAL) {
      const name = this.table[kind];
      const clip = name ? animations.find((candidate) => candidate.name === name) : undefined;
      if (!clip || this.strideRatio.has(clip.name)) continue;
      const measured = measureStrideSpeed(clip, avatar);
      // Keep the feet planted: the motion layer moves her at STRIDE_SPEED × speed.
      this.strideRatio.set(clip.name, measured > 0.2 ? Math.min(2, Math.max(0.5, STRIDE_SPEED[kind] / measured)) : 1);
      // Locomotion plays in place; the runtime moves her at the clip's stride speed.
      makeInPlace(clip);
    }
    this.clips = new Map(animations.map((clip) => [clip.name, clip]));
    for (const [name, clip] of this.clips) this.actions.set(name, mixer.clipAction(clip));
    this.baseX = avatar.position.x;
    this.baseZ = avatar.position.z;
    this.rig = new AvatarRig(avatar);
    // Idle from the very first frame, so she never shows the bind pose.
    this.play(this.defaultClip, true, 1, 0);
  }

  get playing() {
    return this.currentName;
  }

  private resolveName(name: string) {
    const aliased = this.aliases.get(name);
    if (aliased && this.clips.has(aliased)) return aliased;
    if (this.clips.has(name)) return name;
    return this.defaultClip;
  }

  /** Real clip for this frame: gesture clips, idle/talk variety, stride-matched locomotion. */
  private choose(frame: MotionFrame, nowMs: number) {
    if (frame.gestureClip && frame.gestureClip !== this.lastGesture) {
      const name = this.table[frame.gestureClip as ClipKind];
      const clip = name ? this.clips.get(name) : undefined;
      if (name && clip) {
        this.gestureName = name;
        this.gestureUntilMs = nowMs + (clip.duration * 1000) - GESTURE_FADE * 1000;
      }
    }
    this.lastGesture = frame.gestureClip;
    if (this.gestureName && (frame.moving || nowMs >= this.gestureUntilMs)) this.gestureName = "";
    if (this.gestureName) return { name: this.gestureName, loop: false, speed: 1, fade: GESTURE_FADE };
    let name = this.resolveName(frame.clip);
    let fade = frame.fadeSeconds;
    if (name === this.table.idle && this.table.idleAlt && !frame.speaking && Math.floor(nowMs / IDLE_VARIANT_MS) % 2 === 1) {
      name = this.table.idleAlt;
      fade = 0.5;
    } else if (name === this.table.talk && this.table.talkAlt && Math.floor(nowMs / TALK_VARIANT_MS) % 2 === 1) {
      name = this.table.talkAlt;
    }
    const speed = frame.speed * (frame.moving ? this.strideRatio.get(name) ?? 1 : 1);
    return { name, loop: frame.loop, speed, fade };
  }

  private play(name: string, loop: boolean, speed: number, fade = 0.4) {
    const clipName = this.resolveName(name);
    const next = this.actions.get(clipName);
    if (!next) return;
    if (clipName === this.currentName) {
      next.timeScale = speed;
      return;
    }
    next.reset();
    next.timeScale = speed;
    next.setLoop(loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1);
    next.clampWhenFinished = !loop;
    if (fade > 0 && this.currentAction) {
      next.play();
      next.crossFadeFrom(this.currentAction, fade, false);
    } else {
      next.play();
    }
    this.currentAction = next;
    this.currentName = clipName;
  }

  /** Steps 1–3. Returns the motion frame (camera director and UI read it). */
  step(input: RuntimeInput) {
    const delta = Math.max(0, Math.min(input.delta, 0.05));
    const directives = input.directives.length > 0 ? input.directives : [directiveFromLegacyAction(input.legacyAction)];
    const nextSignature = `${JSON.stringify(directives)}|${input.legacyAction}`;
    if (!this.motion || nextSignature !== this.signature) {
      this.signature = nextSignature;
      this.motion = createMotion([...directives], input.nowMs, { x: this.motion?.positionX ?? 0, z: this.motion?.positionZ ?? 0 });
    }
    const stepped = stepMotion(this.motion, {
      clipGestures: this.clipGestures,
      dt: delta,
      nowMs: input.nowMs,
      speechText: input.speechText,
      speechStartedAt: input.speechStartedAt,
      speech: input.speech,
      beats: input.beats,
    });
    this.motion = stepped.state;
    const frame = stepped.frame;
    const chosen = this.choose(frame, input.nowMs);
    this.play(chosen.name, chosen.loop, chosen.speed, chosen.fade);
    this.rig.restoreBase();
    this.mixer.update(delta);
    this.rig.captureBase();

    this.avatar.position.x = this.baseX + frame.positionX;
    this.avatar.position.z = this.baseZ + frame.positionZ;
    const cameraYaw = Math.atan2(this.lastCamera.x - this.avatar.position.x, this.lastCamera.z - this.avatar.position.z);
    // A presence clip that swings her hips round (sad turn, look-around) is squared back up.
    const hips = frame.facesCamera ? this.rig.hipsYaw() : 0;
    const excess = Math.sign(hips) * Math.max(0, Math.abs(hips) - 10 * DEG);
    this.heading = this.first
      ? cameraYaw
      : stepHeading(this.heading, {
        dt: delta,
        cameraYaw,
        travelYaw: frame.moving ? frame.facingYaw : null,
        backward: frame.backward,
        hipsCompensation: excess,
      });
    this.avatar.rotation.y = this.heading;
    this.avatar.updateMatrixWorld(true);
    this.lastFrame = frame;
    return frame;
  }

  /** Step 5, after the camera has its final position for this frame. Returns gaze error (rad). */
  pose(camera: Vector3, delta: number, nowMs: number) {
    this.lastCamera.copy(camera);
    const frame = this.lastFrame;
    if (!frame) return 0;
    const error = this.presence.apply(this.rig, {
      dt: delta,
      nowMs,
      camera,
      gaze: frame.gaze,
      offsets: frame.offsets,
    }, this.first);
    this.first = false;
    return error;
  }
}
