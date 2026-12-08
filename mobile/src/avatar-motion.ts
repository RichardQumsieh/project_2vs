export const FACE_CLEAR_RATIO = 0.46;

export const SOPHIA_EMOTIONS = ["neutral", "happy", "calm", "curious", "thinking", "sad"] as const;
export const SOPHIA_GESTURES = ["none", "nod", "shake", "shrug", "point", "wave"] as const;
export const SOPHIA_CLIPS = [
  "idle", "walk", "walkBack", "run", "listen", "dance", "jump", "hop",
  "talk", "think", "breathe", "sit", "stand", "sad", "wave",
] as const;
export const LOOK_TARGETS = ["user", "camera", "away", "down"] as const;

/**
 * Where her face points. "camera" keeps her eyes on the person; "think" adds
 * short glances up-and-aside and back; "down" lowers the gaze a little.
 */
export type GazeMode = "camera" | "down" | "think" | "away";

export type SophiaEmotion = (typeof SOPHIA_EMOTIONS)[number];
export type SophiaGesture = (typeof SOPHIA_GESTURES)[number];
export type SophiaClip = (typeof SOPHIA_CLIPS)[number];
export type LookTarget = (typeof LOOK_TARGETS)[number];

export type ProceduralRequest = {
  kind: string;
  intensity: number;
  durationMs: number;
};

/** Fully filled action. New procedural kinds go in `procedural` and need no clip file. */
export type SophiaActionDirective = {
  emotion: SophiaEmotion;
  gesture: SophiaGesture;
  clip: SophiaClip;
  lookAt: LookTarget;
  moveTo: { x: number; z: number } | null;
  intensity: number;
  procedural: ProceduralRequest[];
};

/**
 * Additive rotation for one bone, in radians, in *character space* (the pose
 * layer maps it into the bone's own axes through the rest pose):
 *  pitch: about her left-right axis. + bends forward / looks down; for an arm,
 *         − raises it forward.
 *  yaw:   about the vertical. + turns toward her left; for a hanging limb, twist.
 *  roll:  about the forward axis. + tilts toward her right; − lifts her right
 *         arm out sideways, + lifts her left arm.
 */
export type BoneOffset = {
  bone: string;
  pitch: number;
  yaw: number;
  roll: number;
};

export type ProceduralContext = {
  elapsedMs: number;
  durationMs: number;
  intensity: number;
  phase: number;
  /** count only: fingers to tick off. */
  count?: number;
};

export type ProceduralHandler = (context: ProceduralContext) => BoneOffset[];

export type MotionFrame = {
  clip: string;
  loop: boolean;
  speed: number;
  fadeSeconds: number;
  positionX: number;
  positionZ: number;
  facingYaw: number;
  offsets: BoneOffset[];
  blink: number;
  jaw: number;
  speaking: boolean;
  ignoredProcedural: string[];
  /** Where the face aims this frame. */
  gaze: GazeMode;
  /** Travelling to moveTo this frame. */
  moving: boolean;
  /** Walking backwards (keeps facing the camera). */
  backward: boolean;
  /** Stationary "presence" clip: the stage keeps her body squared to the camera. */
  facesCamera: boolean;
  /** Gesture this avatar performs with a real clip right now (its procedural offsets are skipped). */
  gestureClip: string | null;
};

/** A timed gesture from the performance track, already placed on the speech clock. */
export type MotionBeat = {
  gesture: string;
  /** 0..1 progress through the gesture. */
  phase: number;
  intensity: number;
  count?: number;
};

/** Live speech energy from the speech clock (overrides the text estimate). */
export type SpeechDrive = {
  /** 0..1 mouth/head energy right now. */
  amplitude: number;
  /** 0..1 pulse on stressed words, for emphasis nods. */
  emphasis: number;
};

export type MotionState = {
  queue: SophiaActionDirective[];
  startedMs: number;
  gestureStartedMs: number;
  positionX: number;
  positionZ: number;
  nextBlinkMs: number;
  blinkUntilMs: number;
};

const CLIP_LIBRARY: Record<SophiaClip, { name: string; loop: boolean }> = {
  idle: { name: "Idle_9", loop: true },
  walk: { name: "Walking", loop: true },
  walkBack: { name: "Walk_Backward", loop: true },
  run: { name: "Running", loop: true },
  listen: { name: "Listening_Gesture", loop: true },
  dance: { name: "Shake_It_Off_Dance", loop: true },
  jump: { name: "Regular_Jump", loop: false },
  hop: { name: "happy_jump_m", loop: false },
  talk: { name: "Talk_with_Hands_Open", loop: true },
  // Thinking is idle + hand-to-chin + glances (pose layer); the old head-scratch clip put a hand on top of her head.
  think: { name: "Idle_9", loop: true },
  breathe: { name: "Long_Breathe_and_Look_Around", loop: true },
  sit: { name: "Stand_to_Sit_Transition_M", loop: false },
  stand: { name: "Sit_to_Stand_Transition_M", loop: false },
  sad: { name: "Depressed_Full_Turn_Left", loop: false },
  wave: { name: "Wave_One_Hand", loop: false },
};

const RAW_CLIP_NAMES = new Map(Object.values(CLIP_LIBRARY).map((clip) => [clip.name, clip]));
const ONE_SHOT_HOLD_MS = 2600;
const MOVE_LIMIT = 0.55;
/**
 * Ground speed (m/s, 1.75 m avatar) each locomotion clip covers at timeScale 1,
 * measured from the stance foot in the shipped GLB. Matching speed to stride
 * keeps the feet planted instead of skating.
 */
export const STRIDE_SPEED: Record<"walk" | "walkBack" | "run", number> = {
  walk: 1.36,
  walkBack: 1.17,
  run: 4.0,
};
/** Clips where she should stay squared to the camera even if the clip turns her hips. */
const PRESENCE_CLIPS = new Set<SophiaClip>(["idle", "listen", "talk", "think", "breathe", "sad", "wave"]);
const extraProcedural = new Map<string, ProceduralHandler>();

/**
 * Bone names exactly as three's GLTFLoader exposes them: it strips the ":" from
 * Mixamo names ("mixamorig:Head" loads as "mixamorigHead"). The stage also
 * matches bones by a canonical key, so either spelling resolves.
 */
export const BONES = {
  head: "mixamorigHead",
  neck: "mixamorigNeck",
  spine0: "mixamorigSpine",
  spine: "mixamorigSpine1",
  spine2: "mixamorigSpine2",
  hips: "mixamorigHips",
  leftShoulder: "mixamorigLeftShoulder",
  rightShoulder: "mixamorigRightShoulder",
  leftArm: "mixamorigLeftArm",
  leftForeArm: "mixamorigLeftForeArm",
  leftHand: "mixamorigLeftHand",
  rightArm: "mixamorigRightArm",
  rightForeArm: "mixamorigRightForeArm",
  rightHand: "mixamorigRightHand",
  headFront: "headfront",
};

/**
 * One key per joint whatever the rig calls it. Lower-case letters and digits
 * only (so "mixamorig:Head" and three's "mixamorigHead" match), without the
 * Mixamo prefix, with Meshy/Blender spellings folded onto the Mixamo ones:
 * Cream Knit ships "Head", "neck", "Spine01", "Spine02" and "head_end" where
 * the companion rig has "mixamorig:Head", "mixamorig:Neck", "mixamorig:Spine1",
 * "mixamorig:Spine2" and "mixamorig:HeadTop_End". Without this the gaze,
 * gesture and joint-limit layers found no bones on Cream Knit and silently did nothing.
 */
export function canonicalBoneName(name: string) {
  const key = name.replace(/[^a-z0-9]/gi, "").toLowerCase().replace(/^mixamorig\d*/, "");
  const spine = /^spine0*(\d)$/.exec(key);
  if (spine) return `spine${spine[1]}`;
  if (key === "headend" || key === "headtop") return "headtopend";
  return key;
}

export function registerProceduralAction(kind: string, handler: ProceduralHandler) {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(kind)) {
    throw new Error("Procedural action names are short lowercase words.");
  }
  extraProcedural.set(kind, handler);
}

export function unregisterProceduralAction(kind: string) {
  extraProcedural.delete(kind);
}

export function clipInfo(clip: SophiaClip) {
  return CLIP_LIBRARY[clip];
}

export function knownClipCount() {
  return SOPHIA_CLIPS.length;
}

export function speechChannel(boneNames: readonly string[], morphNames: readonly string[]): "morph" | "jaw-bone" | "head" {
  if (morphNames.some((name) => /jaw|mouth|viseme/i.test(name))) return "morph";
  if (boneNames.some((name) => /jaw|chin/i.test(name))) return "jaw-bone";
  return "head";
}

export function speechDurationMs(text: string) {
  const length = text.trim().length;
  return Math.min(12_000, Math.max(700, length * 62));
}

export function speechAmplitude(text: string, elapsedMs: number, durationMs = speechDurationMs(text)) {
  if (!text.trim() || elapsedMs < 0 || elapsedMs > durationMs || durationMs <= 0) return 0;
  const index = Math.min(text.length - 1, Math.floor((elapsedMs / durationMs) * text.length));
  const character = text[index]?.toLowerCase() ?? " ";
  if (character === " " || ",.;:!?".includes(character)) return 0.04;
  const vowel = "aeiou".includes(character);
  const syllable = 0.55 + 0.45 * Math.abs(Math.sin(elapsedMs / 78));
  return Math.max(0, Math.min(1, (vowel ? 0.92 : 0.46) * syllable));
}

export function directiveFromLegacyAction(action: string): SophiaActionDirective {
  const clip = (Object.keys(CLIP_LIBRARY) as SophiaClip[]).find((candidate) => candidate === action)
    ?? (action === "walking" ? "walk" : action === "running" ? "run" : action === "listening" ? "listen" : action === "talking" ? "talk" : action === "thinking" ? "think" : action === "calm" ? "breathe" : "idle");
  return normalizeDirective({ clip, lookAt: "user", intensity: 0.5 });
}

export function directiveFromSentiment(text: string): SophiaActionDirective {
  const lower = text.toLowerCase();
  if (/\b(dance|dancing)\b/.test(lower)) return normalizeDirective({ emotion: "happy", clip: "dance", lookAt: "user", intensity: 0.85 });
  if (/\b(jump|hop)\b/.test(lower)) return normalizeDirective({ emotion: "happy", clip: "hop", lookAt: "user", intensity: 0.9 });
  if (/\brun\b/.test(lower)) return normalizeDirective({ clip: "run", lookAt: "user", intensity: 0.8 });
  if (/\b(walk|come here|step closer)\b/.test(lower)) return normalizeDirective({ clip: "walk", moveTo: { x: 0.35, z: 0.1 }, lookAt: "user", intensity: 0.6 });
  if (/\b(wave|hello|hi|hey)\b/.test(lower)) return normalizeDirective({ emotion: "happy", gesture: "wave", clip: "idle", lookAt: "user", intensity: 0.7 });
  if (/\b(nod|yes|yeah|sure|okay)\b/.test(lower)) return normalizeDirective({ gesture: "nod", clip: "listen", lookAt: "user", intensity: 0.6 });
  if (/\b(no|nope|don't|stop)\b/.test(lower)) return normalizeDirective({ gesture: "shake", clip: "idle", lookAt: "user", intensity: 0.6 });
  if (/\b(shrug|maybe|not sure|don't know)\b/.test(lower)) return normalizeDirective({ gesture: "shrug", emotion: "thinking", lookAt: "user", intensity: 0.55 });
  if (/\b(point|over there)\b/.test(lower)) return normalizeDirective({ gesture: "point", lookAt: "away", intensity: 0.6 });
  if (/\b(sad|sorry|upset)\b/.test(lower)) return normalizeDirective({ emotion: "sad", clip: "sad", lookAt: "down", intensity: 0.4 });
  if (/\b(think|why|how|what)\b/.test(lower)) return normalizeDirective({ emotion: "thinking", clip: "think", lookAt: "down", intensity: 0.5 });
  if (/\b(calm|breathe|relax)\b/.test(lower)) return normalizeDirective({ emotion: "calm", clip: "breathe", lookAt: "user", intensity: 0.4 });
  if (/[!]|(\blove\b|\bgreat\b|\bhappy\b|\bglad\b)/.test(lower)) return normalizeDirective({ emotion: "happy", gesture: "nod", clip: "idle", lookAt: "user", intensity: 0.7 });
  return normalizeDirective({ emotion: "curious", clip: "listen", lookAt: "user", intensity: 0.45 });
}

export function parseSophiaActions(value: unknown): SophiaActionDirective[] {
  const list = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
  const actions: SophiaActionDirective[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    actions.push(normalizeDirective(entry as Record<string, unknown>));
    if (actions.length >= 6) break;
  }
  return actions;
}

export function normalizeDirective(input: Record<string, unknown> | Partial<SophiaActionDirective>): SophiaActionDirective {
  const record = input as Record<string, unknown>;
  const emotion = oneOf(record.emotion, SOPHIA_EMOTIONS, "neutral");
  const gesture = oneOf(record.gesture, SOPHIA_GESTURES, "none");
  const lookAt = oneOf(record.lookAt, LOOK_TARGETS, emotion === "sad" || emotion === "thinking" ? "down" : "user");
  const clip = clipFrom(record.clip, emotion);
  const intensity = clamp(typeof record.intensity === "number" ? record.intensity : 0.55, 0, 1);
  return {
    emotion,
    gesture,
    clip,
    lookAt,
    moveTo: moveTarget(record.moveTo),
    intensity,
    procedural: proceduralList(record.procedural),
  };
}

const LOCOMOTION = new Set<SophiaClip>(["walk", "walkBack", "run"]);

export function createMotion(directives: SophiaActionDirective[], nowMs: number, position = { x: 0, z: 0 }): MotionState {
  const queue = directives.length > 0 ? directives.map((item) => ({ ...item, procedural: [...item.procedural] })) : [directiveFromLegacyAction("idle")];
  for (const item of queue) {
    // "walk" with nowhere to go: a short stroll across the stage instead of walking on the spot.
    if (LOCOMOTION.has(item.clip) && !item.moveTo) {
      const side = position.x > 0.05 ? -1 : 1;
      item.moveTo = { x: side * 0.32, z: item.clip === "walkBack" ? -0.3 : 0.08 };
    }
  }
  return {
    queue,
    startedMs: nowMs,
    gestureStartedMs: nowMs,
    positionX: position.x,
    positionZ: position.z,
    nextBlinkMs: nowMs + 3200,
    blinkUntilMs: 0,
  };
}

export function stepMotion(state: MotionState, input: {
  dt: number;
  nowMs: number;
  speechText?: string;
  speechStartedAt?: number | null;
  /** Live speech from the conductor; when set, speechText timing is ignored. */
  speech?: SpeechDrive | null;
  /** Gestures from the reply's performance track that are playing now. */
  beats?: readonly MotionBeat[];
  /** Gestures the loaded GLB has clips for (wave, point, shrug, celebrate on Cream Knit). */
  clipGestures?: ReadonlySet<string>;
}): { state: MotionState; frame: MotionFrame } {
  const active = state.queue[0] ?? directiveFromLegacyAction("idle");
  const info = CLIP_LIBRARY[active.clip];
  let queue = state.queue;
  let startedMs = state.startedMs;
  const held = input.nowMs - startedMs;
  if (!info.loop && held > ONE_SHOT_HOLD_MS && queue.length > 1) {
    queue = queue.slice(1);
    startedMs = input.nowMs;
  }
  const current = queue[0] ?? directiveFromLegacyAction("idle");
  const currentInfo = CLIP_LIBRARY[current.clip];
  let positionX = state.positionX;
  let positionZ = state.positionZ;
  let moving = false;
  let backward = false;
  let travelYaw = 0;
  let locomotion: "walk" | "walkBack" | "run" = "walk";
  let strideScale = 1;
  if (current.moveTo) {
    const dx = current.moveTo.x - positionX;
    const dz = current.moveTo.z - positionZ;
    const distance = Math.hypot(dx, dz);
    if (distance > 0.04) {
      moving = true;
      travelYaw = Math.atan2(dx, dz);
      // Stepping away from the camera: walk backwards so she keeps facing the person.
      backward = dz < 0 && Math.abs(dz) > Math.abs(dx) * 0.7;
      locomotion = backward ? "walkBack" : current.intensity > 0.8 ? "run" : "walk";
      strideScale = locomotion === "run" ? 0.55 : 0.72 + current.intensity * 0.2;
      // Ease in/out over the last few centimetres so she does not stop dead mid-stride.
      const arrive = Math.min(1, distance / 0.12);
      const speed = STRIDE_SPEED[locomotion] * strideScale * (0.45 + 0.55 * arrive);
      const step = Math.min(distance, speed * Math.max(0, input.dt));
      strideScale *= 0.45 + 0.55 * arrive;
      positionX += (dx / distance) * step;
      positionZ += (dz / distance) * step;
    }
  }
  const speechText = input.speechText ?? "";
  const speechStart = input.speechStartedAt ?? null;
  const jaw = input.speech
    ? clamp(input.speech.amplitude, 0, 1)
    : speechStart === null ? 0 : speechAmplitude(speechText, input.nowMs - speechStart);
  const speaking = input.speech ? input.speech.amplitude > 0.02 : jaw > 0.08;
  const beats = (input.beats ?? []).filter((beat) => beat.phase > 0 && beat.phase < 1 && resolveBeat(beat.gesture));
  const armBeat = beats.some((beat) => ARM_GESTURES.has(beat.gesture));
  const performance = new Set<SophiaClip>(["dance", "jump", "hop", "run", "walk", "walkBack", "sit", "stand", "sad", "wave"]);
  let clip = current.clip;
  if (moving) clip = locomotion;
  // Arrived: settle into idle rather than walking on the spot.
  else if (LOCOMOTION.has(clip)) clip = "idle";
  // Arm gestures read cleanly on the calm idle base; the talk clip would fight them.
  else if (speaking && !performance.has(current.clip)) clip = armBeat ? "idle" : "talk";
  else if (!currentInfo.loop && input.nowMs - startedMs > ONE_SHOT_HOLD_MS) clip = "idle";
  const playback = CLIP_LIBRARY[clip];
  let nextBlinkMs = state.nextBlinkMs;
  let blinkUntilMs = state.blinkUntilMs;
  if (input.nowMs >= nextBlinkMs) {
    blinkUntilMs = input.nowMs + 130;
    nextBlinkMs = input.nowMs + 2800 + (Math.floor(input.nowMs / 100) % 17) * 120;
  }
  const blink = input.nowMs < blinkUntilMs ? 1 : 0;
  const facingYaw = moving ? travelYaw : 0;
  const gaze: GazeMode = current.lookAt === "away"
    ? "think"
    : clip === "think" || current.emotion === "thinking" ? "think" : current.lookAt === "down" ? "down" : "camera";
  const gestureScale = performance.has(clip) ? 0.25 : 1;
  // A gesture with a real clip plays that clip (body acting) instead of its procedural offsets.
  let gestureClip: string | null = null;
  if (input.clipGestures && input.clipGestures.size > 0 && !moving && !performance.has(clip)) {
    gestureClip = beats.find((beat) => input.clipGestures!.has(beat.gesture))?.gesture ?? null;
    if (!gestureClip && current.gesture !== "none" && input.clipGestures.has(current.gesture)
      && input.nowMs - state.gestureStartedMs < 1600) gestureClip = current.gesture;
  }
  const offsets = composeOffsets({
    nowMs: input.nowMs,
    startedMs: state.gestureStartedMs,
    directive: current,
    clip,
    intensity: current.intensity * gestureScale,
    jaw,
    lookAt: current.lookAt,
    beats,
    emphasis: input.speech?.emphasis ?? 0,
    speaking,
    // Performance beats should read even during a dance, just smaller.
    beatScale: performance.has(clip) ? 0.4 : 1,
    skipGestures: !moving && !performance.has(clip) ? input.clipGestures : undefined,
  });
  return {
    state: {
      queue,
      startedMs,
      gestureStartedMs: state.gestureStartedMs,
      positionX,
      positionZ,
      nextBlinkMs,
      blinkUntilMs,
    },
    frame: {
      clip: playback.name,
      loop: playback.loop,
      speed: moving ? strideScale : 0.82 + current.intensity * 0.5,
      fadeSeconds: 0.4,
      positionX,
      positionZ,
      facingYaw,
      offsets,
      blink,
      jaw,
      speaking,
      ignoredProcedural: ignoredProcedural(current),
      gaze,
      moving,
      backward,
      facesCamera: !moving && PRESENCE_CLIPS.has(clip),
      gestureClip,
    },
  };
}

function composeOffsets(input: {
  nowMs: number;
  startedMs: number;
  directive: SophiaActionDirective;
  clip: SophiaClip;
  intensity: number;
  jaw: number;
  lookAt: LookTarget;
  beats?: readonly MotionBeat[];
  /** Gestures played as clips; their procedural offsets are skipped. */
  skipGestures?: ReadonlySet<string>;
  emphasis?: number;
  speaking?: boolean;
  beatScale?: number;
}): BoneOffset[] {
  const offsets: BoneOffset[] = [];
  // Breathing: a few millimetres of chest rise. Safe now that the pose layer resets every frame.
  const breath = Math.sin(input.nowMs / 900) * (0.012 + input.intensity * 0.006);
  offsets.push({ bone: BONES.spine, pitch: -breath, yaw: 0, roll: 0 });
  offsets.push({ bone: BONES.spine2, pitch: -breath * 0.6, yaw: 0, roll: 0 });
  offsets.push({ bone: BONES.leftShoulder, pitch: 0, yaw: 0, roll: breath * 0.5 });
  offsets.push({ bone: BONES.rightShoulder, pitch: 0, yaw: 0, roll: -breath * 0.5 });
  if (input.clip === "idle" || input.clip === "listen" || input.clip === "breathe") {
    // Slow weight shift; the gaze layer keeps her face on the camera through it.
    offsets.push({ bone: BONES.hips, pitch: 0, yaw: 0, roll: Math.sin(input.nowMs / 2300) * 0.012 });
  }
  // Gaze (camera / down / think glances) lives in the pose layer, not here.
  const elapsedMs = Math.max(0, input.nowMs - input.startedMs);
  if (input.directive.gesture !== "none" && !input.skipGestures?.has(input.directive.gesture)) {
    offsets.push(...gestureOffsets(input.directive.gesture, {
      elapsedMs,
      durationMs: 1600,
      intensity: input.intensity,
      phase: Math.min(1, elapsedMs / 1600),
    }));
  }
  for (const request of input.directive.procedural) {
    const handler = resolveProcedural(request.kind);
    if (!handler) continue;
    const durationMs = request.durationMs;
    offsets.push(...handler({
      elapsedMs,
      durationMs,
      intensity: request.intensity * input.intensity,
      phase: Math.min(1, elapsedMs / durationMs),
    }));
  }
  const armBeat = (input.beats ?? []).some((beat) => ARM_GESTURES.has(beat.gesture));
  if (input.clip === "think" && !armBeat) {
    // Held hand-to-chin while she thinks; eases in over ~0.7 s.
    const ramp = Math.min(1, elapsedMs / 700);
    const hold = ramp * ramp * (3 - 2 * ramp);
    offsets.push(...performanceProcedural.think!({
      elapsedMs,
      durationMs: 1,
      intensity: 0.85 * hold,
      phase: 0.46 + 0.12 * Math.sin(input.nowMs / 650),
    }));
  }
  for (const beat of input.beats ?? []) {
    if (input.skipGestures?.has(beat.gesture)) continue;
    const handler = resolveBeat(beat.gesture);
    if (!handler) continue;
    offsets.push(...handler({
      elapsedMs: 0,
      durationMs: 1,
      intensity: clamp(beat.intensity, 0, 1) * (input.beatScale ?? 1),
      phase: clamp(beat.phase, 0, 1),
      count: beat.count,
    }));
  }
  if (input.speaking) {
    // No jaw bone or visemes on this rig: speech reads through small head motion
    // layered on top of the camera gaze (a few degrees, so eye contact holds).
    const sway = Math.sin(input.nowMs / 820) * 0.03 + Math.sin(input.nowMs / 1930) * 0.015;
    const tilt = Math.sin(input.nowMs / 1370) * 0.03;
    const beat = (input.emphasis ?? 0) * 0.07;
    offsets.push({ bone: BONES.head, pitch: beat + input.jaw * 0.035, yaw: sway, roll: tilt });
    offsets.push({ bone: BONES.neck, pitch: beat * 0.3, yaw: 0, roll: 0 });
    offsets.push({ bone: BONES.spine2, pitch: beat * 0.12, yaw: sway * 0.2, roll: 0 });
  }
  return foldOffsets(offsets);
}

function gestureOffsets(gesture: SophiaGesture, context: ProceduralContext): BoneOffset[] {
  if (gesture === "none") return [];
  return builtinProcedural[gesture](context);
}

/*
 * Gestures in character space (see BoneOffset). Signs, checked against the GLB
 * in avatar-presence.test.ts:
 *  - upper arm: pitch − raises it forward, roll − lifts the right arm out to the
 *    side, roll + lifts the left arm; forearm pitch − bends the elbow.
 *  - head: pitch + nods down, yaw + turns to her left.
 * Only wave and celebrate lift a hand above the head, and both ease back down.
 */
const builtinProcedural: Record<Exclude<SophiaGesture, "none">, ProceduralHandler> = {
  nod: ({ phase, intensity }) => {
    const pitch = Math.sin(phase * Math.PI * 2) * 0.16 * intensity * (1 - phase * 0.35) * gestureEnvelope(Math.min(0.999, phase * 0.8 + 0.1));
    return [{ bone: BONES.head, pitch, yaw: 0, roll: 0 }, { bone: BONES.neck, pitch: pitch * 0.35, yaw: 0, roll: 0 }];
  },
  shake: ({ phase, intensity }) => {
    const yaw = Math.sin(phase * Math.PI * 4) * 0.13 * intensity * gestureEnvelope(Math.min(0.999, phase * 0.8 + 0.1));
    return [{ bone: BONES.head, pitch: 0, yaw, roll: 0 }, { bone: BONES.neck, pitch: 0, yaw: yaw * 0.3, roll: 0 }];
  },
  shrug: ({ phase, intensity }) => {
    const e = gestureEnvelope(phase) * intensity;
    return [
      { bone: BONES.leftShoulder, pitch: 0, yaw: 0, roll: 0.2 * e },
      { bone: BONES.rightShoulder, pitch: 0, yaw: 0, roll: -0.2 * e },
      { bone: BONES.rightArm, pitch: 0.19 * e, yaw: 0.05 * e, roll: 0.09 * e },
      { bone: BONES.rightForeArm, pitch: -1.34 * e, yaw: 0.11 * e, roll: 0 },
      { bone: BONES.leftArm, pitch: -0.39 * e, yaw: 0.26 * e, roll: 0 },
      { bone: BONES.leftForeArm, pitch: -0.96 * e, yaw: -0.15 * e, roll: 0 },
      { bone: BONES.head, pitch: 0, yaw: 0, roll: 0.06 * e },
    ];
  },
  point: ({ phase, intensity }) => {
    const e = gestureEnvelope(phase) * intensity;
    return [
      { bone: BONES.rightArm, pitch: -1.51 * e, yaw: 0.07 * e, roll: -0.37 * e },
      { bone: BONES.rightForeArm, pitch: 0.03 * e, yaw: -0.18 * e, roll: 0.07 * e },
    ];
  },
  wave: ({ phase, intensity }) => {
    const e = gestureEnvelope(phase) * intensity;
    // Hand up beside her head, forearm vertical; flap only while it is up.
    const flap = Math.sin(phase * Math.PI * 6) * 0.3 * e * gestureEnvelope(phase);
    return [
      { bone: BONES.rightShoulder, pitch: 0, yaw: 0, roll: -0.1 * e },
      { bone: BONES.rightArm, pitch: 0.26 * e, yaw: 0.08 * e, roll: -1.42 * e },
      { bone: BONES.rightForeArm, pitch: -0.04 * e, yaw: 0.57 * e, roll: -1.49 * e + flap },
      { bone: BONES.rightHand, pitch: 0, yaw: 0, roll: flap * 0.4 },
      { bone: BONES.head, pitch: 0, yaw: 0, roll: 0.04 * e },
    ];
  },
};

/** Rise over the first quarter, hold, settle over the last third. */
function gestureEnvelope(phase: number) {
  if (phase <= 0 || phase >= 1) return 0;
  const smooth = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
  if (phase < 0.25) return smooth(phase / 0.25);
  if (phase > 0.68) return smooth((1 - phase) / 0.32);
  return 1;
}

export const ARM_GESTURES = new Set(["wave", "point", "open-palms", "think", "celebrate", "count", "shrug"]);
/** The only gestures allowed to lift a hand above her head. */
export const RAISED_HAND_GESTURES = new Set(["wave", "celebrate"]);

/**
 * Performance-track gestures approximated from the bones this rig has (arms,
 * forearms, hands, spine, neck, head; no fingers, jaw or eye bones).
 */
export const performanceProcedural: Record<string, ProceduralHandler> = {
  nod: (context) => builtinProcedural.nod(context),
  shake: (context) => builtinProcedural.shake(context),
  shrug: (context) => builtinProcedural.shrug(context),
  point: (context) => builtinProcedural.point(context),
  wave: (context) => builtinProcedural.wave(context),
  "open-palms": ({ phase, intensity }) => {
    const e = gestureEnvelope(phase) * intensity;
    const breathe = Math.sin(phase * Math.PI * 2) * 0.05 * e;
    // Forearms forward at waist height, palms turned up and out.
    return [
      { bone: BONES.rightArm, pitch: -0.25 * e, yaw: -0.3 * e, roll: -0.02 * e },
      { bone: BONES.rightForeArm, pitch: -0.57 * e + breathe, yaw: 0.33 * e, roll: 0.16 * e },
      { bone: BONES.leftArm, pitch: -0.7 * e, yaw: 0.18 * e, roll: 0.01 * e },
      { bone: BONES.leftForeArm, pitch: -0.29 * e + breathe, yaw: 0.02 * e, roll: -0.01 * e },
      { bone: BONES.spine2, pitch: 0.03 * e, yaw: 0, roll: 0 },
    ];
  },
  think: ({ phase, intensity }) => {
    const e = gestureEnvelope(phase) * intensity;
    const tap = Math.max(0, Math.sin(phase * Math.PI * 5)) * 0.05 * e;
    // Hand to the chin: upper arm forward and across, elbow folded.
    return [
      { bone: BONES.rightArm, pitch: -0.78 * e, yaw: -0.21 * e, roll: 0.59 * e },
      { bone: BONES.rightForeArm, pitch: -1.61 * e + tap, yaw: 0.76 * e, roll: 0.73 * e },
      { bone: BONES.rightHand, pitch: 0.2 * e, yaw: 0, roll: 0 },
      { bone: BONES.head, pitch: 0.03 * e, yaw: 0, roll: 0.07 * e },
    ];
  },
  celebrate: ({ phase, intensity }) => {
    const e = gestureEnvelope(phase) * intensity;
    const pump = Math.abs(Math.sin(phase * Math.PI * 4)) * 0.12 * e;
    // Both arms up in a V, then back down.
    return [
      { bone: BONES.rightArm, pitch: 0.09 * e, yaw: 0.48 * e, roll: -2.37 * e + pump },
      { bone: BONES.rightForeArm, pitch: 0, yaw: -0.2 * e, roll: 0 },
      { bone: BONES.leftArm, pitch: 0.25 * e, yaw: -0.66 * e, roll: 2.24 * e - pump },
      { bone: BONES.leftForeArm, pitch: -0.07 * e, yaw: 0.29 * e, roll: 0.07 * e },
      { bone: BONES.spine2, pitch: -0.05 * e, yaw: 0, roll: 0 },
    ];
  },
  "lean-in": ({ phase, intensity }) => {
    const e = gestureEnvelope(phase) * intensity;
    // The gaze layer keeps her eyes on the person through the lean.
    return [
      { bone: BONES.spine, pitch: 0.09 * e, yaw: 0, roll: 0 },
      { bone: BONES.spine2, pitch: 0.06 * e, yaw: 0, roll: 0 },
    ];
  },
  count: ({ phase, intensity, count = 3 }) => {
    const e = gestureEnvelope(phase) * intensity;
    const ticks = Math.max(1, Math.min(5, count));
    const tick = Math.max(0, Math.sin(phase * Math.PI * 2 * ticks)) * e;
    // Left hand held in front of the chest, right hand ticking off points on it.
    return [
      { bone: BONES.leftArm, pitch: -0.51 * e, yaw: -0.46 * e, roll: -0.14 * e },
      { bone: BONES.leftForeArm, pitch: -1.14 * e, yaw: -0.56 * e, roll: -0.05 * e },
      { bone: BONES.rightArm, pitch: -0.5 * e, yaw: 0.27 * e, roll: 0.2 * e },
      { bone: BONES.rightForeArm, pitch: -1.09 * e - tick * 0.12, yaw: 0.57 * e, roll: 0.23 * e },
      { bone: BONES.rightHand, pitch: tick * 0.2, yaw: 0, roll: 0 },
      { bone: BONES.head, pitch: 0.04 * e + tick * 0.03, yaw: 0, roll: 0 },
    ];
  },
};

function resolveBeat(gesture: string): ProceduralHandler | undefined {
  return performanceProcedural[gesture] ?? extraProcedural.get(gesture);
}

function resolveProcedural(kind: string): ProceduralHandler | undefined {
  return extraProcedural.get(kind)
    ?? (kind in builtinProcedural ? builtinProcedural[kind as Exclude<SophiaGesture, "none">] : undefined)
    ?? performanceProcedural[kind];
}

function ignoredProcedural(directive: SophiaActionDirective) {
  return directive.procedural.filter((request) => !resolveProcedural(request.kind)).map((request) => request.kind);
}

function foldOffsets(offsets: BoneOffset[]): BoneOffset[] {
  const byBone = new Map<string, BoneOffset>();
  for (const offset of offsets) {
    const current = byBone.get(offset.bone) ?? { bone: offset.bone, pitch: 0, yaw: 0, roll: 0 };
    current.pitch += offset.pitch;
    current.yaw += offset.yaw;
    current.roll += offset.roll;
    byBone.set(offset.bone, current);
  }
  return [...byBone.values()];
}

function clipFrom(value: unknown, emotion: SophiaEmotion): SophiaClip {
  if (typeof value === "string") {
    if ((SOPHIA_CLIPS as readonly string[]).includes(value)) return value as SophiaClip;
    const raw = RAW_CLIP_NAMES.get(value);
    if (raw) {
      const match = (Object.keys(CLIP_LIBRARY) as SophiaClip[]).find((key) => CLIP_LIBRARY[key].name === value);
      if (match) return match;
    }
  }
  if (emotion === "happy") return "idle";
  if (emotion === "calm") return "breathe";
  if (emotion === "curious") return "listen";
  if (emotion === "thinking") return "think";
  if (emotion === "sad") return "sad";
  return "idle";
}

function moveTarget(value: unknown): { x: number; z: number } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as { x?: unknown; z?: unknown };
  if (typeof record.x !== "number" || typeof record.z !== "number") return null;
  if (!Number.isFinite(record.x) || !Number.isFinite(record.z)) return null;
  return { x: clamp(record.x, -MOVE_LIMIT, MOVE_LIMIT), z: clamp(record.z, -MOVE_LIMIT, MOVE_LIMIT) };
}

function proceduralList(value: unknown): ProceduralRequest[] {
  if (!Array.isArray(value)) return [];
  const requests: ProceduralRequest[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const kind = (entry as { kind?: unknown }).kind;
    if (typeof kind !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(kind)) continue;
    const intensity = (entry as { intensity?: unknown }).intensity;
    const durationMs = (entry as { durationMs?: unknown }).durationMs;
    requests.push({
      kind,
      intensity: clamp(typeof intensity === "number" ? intensity : 0.7, 0, 1),
      durationMs: clamp(typeof durationMs === "number" ? durationMs : 1600, 200, 8000),
    });
    if (requests.length >= 6) break;
  }
  return requests;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? value as T : fallback;
}

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}
