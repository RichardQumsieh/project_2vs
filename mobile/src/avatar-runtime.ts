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
import { buildClipAliasMap, resolveClipName } from "./clip-resolve";

const DEG = Math.PI / 180;
const LOCOMOTION_LOGICAL = ["walk", "walkBack", "run"] as const;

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
  private readonly aliases: Map<string, string>;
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
    this.aliases = buildClipAliasMap(available);
    this.defaultClip = resolveClipName("idle", available) ?? available[0] ?? clipInfo("idle").name;
    const locomotionNames = new Set(
      LOCOMOTION_LOGICAL.map((kind) => resolveClipName(kind, available)).filter((name): name is string => Boolean(name)),
    );
    // Locomotion plays in place; the runtime moves her at the clip's stride speed.
    for (const clip of animations) if (locomotionNames.has(clip.name)) makeInPlace(clip);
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
    if (this.clips.has(name)) return name;
    const aliased = this.aliases.get(name);
    if (aliased && this.clips.has(aliased)) return aliased;
    return this.defaultClip;
  }

  private play(name: string, loop: boolean, speed: number, fade = 0.28) {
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
      dt: delta,
      nowMs: input.nowMs,
      speechText: input.speechText,
      speechStartedAt: input.speechStartedAt,
      speech: input.speech,
      beats: input.beats,
    });
    this.motion = stepped.state;
    const frame = stepped.frame;
    this.play(frame.clip, frame.loop, frame.speed, frame.fadeSeconds);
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
