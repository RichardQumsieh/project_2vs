export const FACE_CLEAR_RATIO = 0.46;

export const SOPHIA_EMOTIONS = ["neutral", "happy", "calm", "curious", "thinking", "sad"] as const;
export const SOPHIA_GESTURES = ["none", "nod", "shake", "shrug", "point", "wave"] as const;
export const SOPHIA_CLIPS = [
  "idle", "walk", "walkBack", "run", "listen", "dance", "jump", "hop",
  "talk", "think", "breathe", "sit", "stand", "sad", "wave",
] as const;
export const LOOK_TARGETS = ["user", "camera", "away", "down"] as const;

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
  think: { name: "Confused_Scratch", loop: false },
  breathe: { name: "Long_Breathe_and_Look_Around", loop: true },
  sit: { name: "Stand_to_Sit_Transition_M", loop: false },
  stand: { name: "Sit_to_Stand_Transition_M", loop: false },
  sad: { name: "Depressed_Full_Turn_Left", loop: false },
  wave: { name: "Wave_One_Hand", loop: false },
};

const RAW_CLIP_NAMES = new Map(Object.values(CLIP_LIBRARY).map((clip) => [clip.name, clip]));
const ONE_SHOT_HOLD_MS = 2600;
const MOVE_LIMIT = 0.55;
const extraProcedural = new Map<string, ProceduralHandler>();

/**
 * Bone names exactly as three's GLTFLoader exposes them: it strips the ":" from
 * Mixamo names ("mixamorig:Head" loads as "mixamorigHead"). The stage also
 * matches bones by a canonical key, so either spelling resolves.
 */
export const BONES = {
  head: "mixamorigHead",
  neck: "mixamorigNeck",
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

/** Lower-case letters and digits only, so "mixamorig:Head" and "mixamorigHead" match. */
export function canonicalBoneName(name: string) {
  return name.replace(/[^a-z0-9]/gi, "").toLowerCase();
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

export function createMotion(directives: SophiaActionDirective[], nowMs: number, position = { x: 0, z: 0 }): MotionState {
  const queue = directives.length > 0 ? directives.map((item) => ({ ...item, procedural: [...item.procedural] })) : [directiveFromLegacyAction("idle")];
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
  if (current.moveTo) {
    const dx = current.moveTo.x - positionX;
    const dz = current.moveTo.z - positionZ;
    const distance = Math.hypot(dx, dz);
    if (distance > 0.04) {
      moving = true;
      const step = Math.min(distance, (0.35 + current.intensity * 0.45) * Math.max(0, input.dt));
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
  if (moving) clip = current.intensity > 0.8 ? "run" : "walk";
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
  const facingYaw = moving && current.moveTo
    ? Math.atan2(current.moveTo.x - positionX, current.moveTo.z - positionZ)
    : 0;
  const gestureScale = performance.has(clip) ? 0.25 : 1;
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
      speed: 0.82 + current.intensity * 0.5,
      fadeSeconds: 0.28,
      positionX,
      positionZ,
      facingYaw,
      offsets,
      blink,
      jaw,
      speaking,
      ignoredProcedural: ignoredProcedural(current),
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
  emphasis?: number;
  speaking?: boolean;
  beatScale?: number;
}): BoneOffset[] {
  const offsets: BoneOffset[] = [];
  const breath = Math.sin(input.nowMs / 900) * (0.02 + input.intensity * 0.012);
  offsets.push({ bone: BONES.spine, pitch: breath, yaw: 0, roll: 0 });
  offsets.push({ bone: BONES.spine2, pitch: breath * 0.6, yaw: 0, roll: 0 });
  if (input.clip === "idle" || input.clip === "listen" || input.clip === "breathe") {
    offsets.push({ bone: BONES.hips, pitch: 0, yaw: Math.sin(input.nowMs / 1400) * 0.015, roll: 0 });
    offsets.push({ bone: BONES.head, pitch: Math.sin(input.nowMs / 1700) * 0.012, yaw: Math.sin(input.nowMs / 2100) * 0.018, roll: 0 });
  }
  const look = lookOffsets(input.lookAt, input.intensity);
  const headGesture = input.directive.gesture === "nod" || input.directive.gesture === "shake";
  if (!headGesture) offsets.push(look);
  const elapsedMs = Math.max(0, input.nowMs - input.startedMs);
  if (input.directive.gesture !== "none") {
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
  for (const beat of input.beats ?? []) {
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
  if (input.jaw > 0) {
    // No jaw bone or visemes on this rig: speech reads through the head and neck.
    offsets.push({ bone: BONES.headFront, pitch: input.jaw * 0.1, yaw: 0, roll: 0 });
    offsets.push({ bone: BONES.neck, pitch: input.jaw * 0.03, yaw: 0, roll: 0 });
  }
  if (input.speaking) {
    // Conversational head life: slow sway plus a small nod on stressed words.
    const sway = Math.sin(input.nowMs / 820) * 0.035 + Math.sin(input.nowMs / 1930) * 0.02;
    const tilt = Math.sin(input.nowMs / 1370) * 0.025;
    const beat = (input.emphasis ?? 0) * 0.09;
    offsets.push({ bone: BONES.head, pitch: beat + input.jaw * 0.025, yaw: sway, roll: tilt });
    offsets.push({ bone: BONES.neck, pitch: beat * 0.4, yaw: sway * 0.4, roll: 0 });
    offsets.push({ bone: BONES.spine2, pitch: beat * 0.15, yaw: sway * 0.2, roll: 0 });
  }
  return foldOffsets(offsets);
}

function lookOffsets(target: LookTarget, intensity: number): BoneOffset {
  if (target === "away") return { bone: BONES.head, pitch: 0, yaw: 0.38 * (0.6 + intensity), roll: 0 };
  if (target === "down") return { bone: BONES.head, pitch: 0.2 * (0.6 + intensity), yaw: 0, roll: 0 };
  return { bone: BONES.head, pitch: -0.05, yaw: 0, roll: 0 };
}

function gestureOffsets(gesture: SophiaGesture, context: ProceduralContext): BoneOffset[] {
  if (gesture === "none") return [];
  return builtinProcedural[gesture](context);
}

const builtinProcedural: Record<Exclude<SophiaGesture, "none">, ProceduralHandler> = {
  nod: ({ phase, intensity }) => {
    const pitch = Math.sin(phase * Math.PI * 2) * 0.2 * intensity * (1 - phase * 0.35);
    return [{ bone: BONES.head, pitch, yaw: 0, roll: 0 }, { bone: BONES.neck, pitch: pitch * 0.35, yaw: 0, roll: 0 }];
  },
  shake: ({ phase, intensity }) => {
    const yaw = Math.sin(phase * Math.PI * 2) * 0.24 * intensity;
    return [{ bone: BONES.head, pitch: 0, yaw, roll: 0 }];
  },
  shrug: ({ phase, intensity }) => {
    const lift = Math.sin(Math.min(1, phase) * Math.PI) * 0.28 * intensity;
    return [
      { bone: BONES.leftShoulder, pitch: 0, yaw: 0, roll: lift },
      { bone: BONES.rightShoulder, pitch: 0, yaw: 0, roll: -lift },
      { bone: BONES.head, pitch: 0.05 * intensity, yaw: 0, roll: 0 },
    ];
  },
  point: ({ phase, intensity }) => {
    const amount = Math.sin(Math.min(1, phase) * Math.PI) * intensity;
    return [
      { bone: BONES.rightArm, pitch: -0.9 * amount, yaw: -0.25 * amount, roll: 0 },
      { bone: BONES.rightForeArm, pitch: -0.2 * amount, yaw: 0, roll: 0 },
    ];
  },
  wave: ({ phase, intensity }) => {
    const flap = Math.sin(phase * Math.PI * 4) * 0.35 * intensity;
    return [
      { bone: BONES.rightArm, pitch: -1.15 * intensity, yaw: 0, roll: 0.2 * intensity },
      { bone: BONES.rightForeArm, pitch: 0, yaw: 0, roll: flap },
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

/**
 * Performance-track gestures approximated from the bones this rig has (arms,
 * forearms, hands, spine, neck, head; no fingers, jaw or eye bones).
 */
export const performanceProcedural: Record<string, ProceduralHandler> = {
  nod: (context) => builtinProcedural.nod(context),
  shake: (context) => builtinProcedural.shake(context),
  shrug: (context) => builtinProcedural.shrug(context),
  point: (context) => builtinProcedural.point(context),
  wave: ({ phase, intensity }) => {
    const e = gestureEnvelope(phase);
    const flap = Math.sin(phase * Math.PI * 6) * 0.32 * intensity * e;
    return [
      { bone: BONES.rightArm, pitch: -1.15 * intensity * e, yaw: 0, roll: 0.2 * intensity * e },
      { bone: BONES.rightForeArm, pitch: -0.35 * intensity * e, yaw: 0, roll: flap },
      { bone: BONES.head, pitch: 0, yaw: 0, roll: 0.05 * intensity * e },
    ];
  },
  "open-palms": ({ phase, intensity }) => {
    const e = gestureEnvelope(phase) * intensity;
    const breathe = Math.sin(phase * Math.PI * 2) * 0.06 * e;
    return [
      { bone: BONES.leftArm, pitch: -0.35 * e, yaw: 0.25 * e, roll: 0 },
      { bone: BONES.rightArm, pitch: -0.35 * e, yaw: -0.25 * e, roll: 0 },
      { bone: BONES.leftForeArm, pitch: -0.45 * e, yaw: 0, roll: -0.7 * e + breathe },
      { bone: BONES.rightForeArm, pitch: -0.45 * e, yaw: 0, roll: 0.7 * e - breathe },
      { bone: BONES.leftHand, pitch: 0.25 * e, yaw: 0, roll: 0 },
      { bone: BONES.rightHand, pitch: 0.25 * e, yaw: 0, roll: 0 },
      { bone: BONES.spine2, pitch: 0.04 * e, yaw: 0, roll: 0 },
    ];
  },
  think: ({ phase, intensity }) => {
    const e = gestureEnvelope(phase) * intensity;
    const tap = Math.max(0, Math.sin(phase * Math.PI * 5)) * 0.06 * e;
    return [
      { bone: BONES.rightArm, pitch: -0.75 * e, yaw: -0.35 * e, roll: 0 },
      { bone: BONES.rightForeArm, pitch: -1.45 * e, yaw: 0, roll: 0 },
      { bone: BONES.rightHand, pitch: -0.2 * e + tap, yaw: 0, roll: 0 },
      { bone: BONES.head, pitch: 0.08 * e, yaw: 0.16 * e, roll: 0.09 * e },
    ];
  },
  celebrate: ({ phase, intensity }) => {
    const e = gestureEnvelope(phase) * intensity;
    const pump = Math.abs(Math.sin(phase * Math.PI * 4)) * 0.18 * e;
    return [
      { bone: BONES.leftArm, pitch: -1.35 * e - pump, yaw: 0, roll: -0.15 * e },
      { bone: BONES.rightArm, pitch: -1.35 * e - pump, yaw: 0, roll: 0.15 * e },
      { bone: BONES.leftForeArm, pitch: -0.3 * e, yaw: 0, roll: 0 },
      { bone: BONES.rightForeArm, pitch: -0.3 * e, yaw: 0, roll: 0 },
      { bone: BONES.spine2, pitch: -0.06 * e, yaw: 0, roll: 0 },
      { bone: BONES.head, pitch: -0.08 * e, yaw: 0, roll: 0 },
    ];
  },
  "lean-in": ({ phase, intensity }) => {
    const e = gestureEnvelope(phase) * intensity;
    return [
      { bone: BONES.spine, pitch: 0.1 * e, yaw: 0, roll: 0 },
      { bone: BONES.spine2, pitch: 0.07 * e, yaw: 0, roll: 0 },
      // Eyes stay on the person: the head counter-rotates the lean.
      { bone: BONES.head, pitch: -0.1 * e, yaw: 0, roll: 0.05 * e },
    ];
  },
  count: ({ phase, intensity, count = 3 }) => {
    const e = gestureEnvelope(phase) * intensity;
    const ticks = Math.max(1, Math.min(5, count));
    const tick = Math.max(0, Math.sin(phase * Math.PI * 2 * ticks)) * e;
    return [
      { bone: BONES.leftArm, pitch: -0.75 * e, yaw: 0.35 * e, roll: 0 },
      { bone: BONES.leftForeArm, pitch: -1.05 * e, yaw: 0, roll: -0.35 * e },
      { bone: BONES.rightArm, pitch: -0.55 * e, yaw: -0.3 * e, roll: 0 },
      { bone: BONES.rightForeArm, pitch: -0.95 * e - tick * 0.18, yaw: 0, roll: 0 },
      { bone: BONES.rightHand, pitch: tick * 0.25, yaw: 0, roll: 0 },
      { bone: BONES.head, pitch: 0.07 * e + tick * 0.04, yaw: 0.06 * e, roll: 0 },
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
