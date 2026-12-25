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
import { AvatarRig, Presence, makeInPlace, makeRootInPlace, stepHeading } from "./avatar-pose";
import { AvatarBehavior, type BehaviorContext } from "./avatar-behavior";
import { resolveClipTable, type ClipKind } from "./clip-resolve";
import { HairFollowThrough } from "./avatar-hair";
import { BONES } from "./avatar-motion";

const DEG = Math.PI / 180;
const LOCOMOTION_LOGICAL = ["walk", "walkBack", "run"] as const;
/** Gestures that read better as a full-body clip; nod/shake stay procedural so the camera gaze keeps them. */
const CLIP_GESTURES = ["wave", "point", "shrug", "celebrate"] as const;
const IDLE_VARIANT_MS = 16_000;
const TALK_VARIANT_MS = 7_000;
const GESTURE_FADE = 0.35;
/** Eased crossfades between real clips, seconds. */
export const CROSSFADE_MIN = 0.45;
export const CROSSFADE_MAX = 0.6;
/** Procedural arm/body offsets shrink to this share while a real clip is acting. */
const PROCEDURAL_BODY_SCALE = 0.15;
/** Sophia's calm idle clip (slowed 05 Listening). */
const SOPHIA_IDLE_CLIP = "05 Listening | gaze and nod";
/** Idle head lift, degrees: split between neck and head so it stays natural. */
const IDLE_LIFT_NECK = 2.5;
const IDLE_LIFT_HEAD = 5;
const ARM_BONES = /(arm|forearm|hand|shoulder)/i;

function smoothstep(t: number) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

export function easedCrossfadeSeconds(fade: number) {
  return Math.min(CROSSFADE_MAX, Math.max(CROSSFADE_MIN, fade));
}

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
  /** Music is playing (musicRuntime().playing): the companion dances along. */
  musicPlaying?: boolean;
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
  /** Context-aware clip choice for the full Cream Knit set (null on older rigs). */
  readonly behavior: AvatarBehavior;
  private behaviorContext: BehaviorContext | null = null;
  private activeDirective: SophiaActionDirective | null = null;
  private fade: { from: AnimationAction | null; to: AnimationAction; start: number; duration: number } | null = null;
  private previousName = "";
  /** Sophia only: secondary hair motion on top of the clip pose (no-op without hair bones). */
  readonly hair: HairFollowThrough;
  /** Sophia idle: eased 0..1 weight of the small head lift toward the viewer. */
  private idleLift = 0;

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
    this.behavior = new AvatarBehavior(available);
    for (const clip of animations) {
      this.behavior.durations.set(clip.name, clip.duration);
      // Every clip plays in place (hips and armature root), so turns, dances and
      // grooves stay centred; locomotion keeps its own stride handling below.
      if (this.behavior.enabled) makeRootInPlace(clip);
    }
    this.clips = new Map(animations.map((clip) => [clip.name, clip]));
    for (const [name, clip] of this.clips) this.actions.set(name, mixer.clipAction(clip));
    this.baseX = avatar.position.x;
    this.baseZ = avatar.position.z;
    this.rig = new AvatarRig(avatar);
    this.hair = new HairFollowThrough(avatar);
    // Idle from the very first frame, so she never shows the bind pose.
    this.play(this.defaultClip, true, 1, 0);
    this.applyFadeWeights();
  }

  get playing() {
    return this.currentName;
  }

  /** Behaviour context of the clip playing now (greet, idle, talk, listen, dance, ...). */
  get context() {
    return this.behaviorContext;
  }

  /** Active directive emotion (for facial morphs). */
  get emotion() {
    return this.activeDirective?.emotion ?? "neutral";
  }

  /** Clip that is fading out, if a crossfade is running. */
  get fadingFrom() {
    return this.fade?.from?.getClip().name ?? null;
  }

  private resolveName(name: string) {
    const aliased = this.aliases.get(name);
    if (aliased && this.clips.has(aliased)) return aliased;
    if (this.clips.has(name)) return name;
    return this.defaultClip;
  }

  /** Cream Knit: the behaviour layer picks one of the model's real clips. */
  private chooseBehavior(frame: MotionFrame, input: RuntimeInput) {
    const directive = this.activeDirective;
    const choice = this.behavior.choose({
      nowMs: input.nowMs,
      logicalClip: frame.clip,
      emotion: directive?.emotion ?? "neutral",
      gesture: directive?.gesture ?? "none",
      speaking: frame.speaking,
      moving: frame.moving,
      musicPlaying: input.musicPlaying ?? false,
      beatGestures: (input.beats ?? []).filter((beat) => beat.phase > 0 && beat.phase < 1).map((beat) => beat.gesture),
      legacyAction: input.legacyAction,
      directiveClip: directive?.clip,
    }, (logical) => this.resolveName(logical));
    this.behaviorContext = choice.context;
    const name = this.clips.has(choice.name) ? choice.name : this.resolveName(choice.name);
    const speed = frame.speed * (choice.speed ?? 1) * (frame.moving ? this.strideRatio.get(name) ?? 1 : 1);
    return { name, loop: choice.loop, speed, fade: easedCrossfadeSeconds(choice.fade) };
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
    // A fade still running: drop the older outgoing clip so at most two blend.
    if (this.fade?.from && this.fade.from !== this.currentAction && this.fade.from !== next) this.fade.from.stop();
    const previous = this.currentAction;
    if (previous === next) previous.stop();
    next.reset();
    next.enabled = true;
    next.timeScale = speed;
    next.setLoop(loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1);
    next.clampWhenFinished = !loop;
    next.play();
    if (fade > 0 && previous && previous !== next) {
      // Eased crossfade driven by applyFadeWeights (smoothstep), not three's linear fade.
      previous.stopFading();
      next.stopFading();
      next.setEffectiveWeight(0);
      previous.setEffectiveWeight(1);
      this.fade = { from: previous, to: next, start: this.mixer.time, duration: fade };
    } else {
      next.setEffectiveWeight(1);
      this.fade = null;
    }
    this.previousName = this.currentName;
    this.currentAction = next;
    this.currentName = clipName;
  }

  /** Smoothstep weights for the running crossfade; call before mixer.update. */
  private applyFadeWeights() {
    const fade = this.fade;
    if (!fade) return;
    const t = fade.duration > 0 ? (this.mixer.time - fade.start) / fade.duration : 1;
    const eased = smoothstep(t);
    fade.to.enabled = true;
    fade.to.setEffectiveWeight(eased);
    if (fade.from) {
      fade.from.enabled = true;
      fade.from.setEffectiveWeight(1 - eased);
    }
    if (t >= 1) {
      fade.to.setEffectiveWeight(1);
      if (fade.from && fade.from !== fade.to) {
        fade.from.setEffectiveWeight(0);
        fade.from.stop();
      }
      this.fade = null;
    }
  }

  /** Steps 1–3. Returns the motion frame (camera director and UI read it). */
  step(input: RuntimeInput) {
    const delta = Math.max(0, Math.min(input.delta, 0.05));
    const directives = input.directives.length > 0 ? input.directives : [directiveFromLegacyAction(input.legacyAction)];
    this.activeDirective = directives[0] ?? null;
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
    const chosen = this.behavior.enabled ? this.chooseBehavior(frame, input) : this.choose(frame, input.nowMs);
    this.play(chosen.name, chosen.loop, chosen.speed, chosen.fade);
    this.applyFadeWeights();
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
      offsets: this.behavior.enabled ? this.temperOffsets(frame) : frame.offsets,
    }, this.first);
    this.first = false;
    // Sophia: lift the slumped idle head a little toward the viewer, then let the
    // hair follow the final head motion (additive, on top of the clip pose).
    this.applyIdleLift(delta);
    if (this.hair.enabled) this.hair.update(delta);
    return error;
  }

  /**
   * The slowed 05 Listening idle leaves Sophia's chin tucked and her eyes down,
   * which reads as sad. On her idle only, add a small neck/head pitch (negative =
   * up) after gaze, eased in and out so talk, listen and laugh clips are untouched.
   */
  private applyIdleLift(delta: number) {
    if (this.behavior.profile !== "sophia") return;
    const want = this.behaviorContext === "idle" && this.currentName === SOPHIA_IDLE_CLIP ? 1 : 0;
    const dt = Math.max(0, Math.min(delta, 0.1));
    this.idleLift += (want - this.idleLift) * (1 - Math.exp(-dt * 2.5));
    if (this.idleLift < 1e-3) return;
    this.rig.applyOffsets([
      { bone: BONES.neck, pitch: -IDLE_LIFT_NECK * DEG * this.idleLift, yaw: 0, roll: 0 },
      { bone: BONES.head, pitch: -IDLE_LIFT_HEAD * DEG * this.idleLift, yaw: 0, roll: 0 },
    ]);
    this.rig.clampToLimits();
    this.avatar.updateMatrixWorld(true);
  }

  /**
   * Real clips already carry the body acting, so procedural arm and torso offsets
   * shrink to a tiny additive layer while one plays. Exceptions: the think
   * hand-to-chin pose stays whole on the calm Idle_9 base, and procedural arm
   * gestures stay whole when the behaviour is on the plain idle (no clip acting).
   */
  private temperOffsets(frame: MotionFrame) {
    const clip = this.currentName;
    const idleBase = clip === this.table.idle;
    if (idleBase) return frame.offsets;
    return frame.offsets.map((offset) => {
      if (!ARM_BONES.test(offset.bone) && !/spine/i.test(offset.bone)) return offset;
      return {
        ...offset,
        pitch: offset.pitch * PROCEDURAL_BODY_SCALE,
        yaw: offset.yaw * PROCEDURAL_BODY_SCALE,
        roll: offset.roll * PROCEDURAL_BODY_SCALE,
      };
    });
  }
}
