/**
 * Sophia mobile — 3D avatar lip-sync / viseme engine.
 * Asset-agnostic: returns normalized blendshape weights (0..1) + jawOpen for
 * common ARKit-style names. Consumers apply whichever blendshapes their GLB
 * exposes (see useAvatar).
 */

export type VisemeName =
  | "silent" | "AA" | "EH" | "IY" | "AO" | "UW" | "MPB" | "FV" | "TH" | "SZ"
  | "R" | "L" | "W" | "K" | "smile" | "frown" | "blink";

export type BlendshapeWeights = Record<string, number>;

export interface LipSyncFrame {
  viseme: VisemeName;
  amplitude: number; // 0..1 loudness
  jawOpen: number;   // 0..1 jaw rotation
  mouthOpen: number; // 0..1 mouth openness
  blendshapes: BlendshapeWeights;
}

const BS = {
  jawOpen: "jawOpen",
  mouthOpen: "mouthOpen",
  mouthSmile: "mouthSmile",
  mouthFrown: "mouthFrown",
  mouthPucker: "mouthPucker",
  mouthPress: "mouthPress",
  mouthLeft: "mouthLeft",
  mouthRight: "mouthRight",
  mouthUpperUp: "mouthUpperUp",
  mouthLowerDown: "mouthLowerDown",
  browDownL: "browDownL",
  browDownR: "browDownR",
  browInnerUp: "browInnerUp",
  browOuterUpL: "browOuterUpL",
  browOuterUpR: "browOuterUpR",
  cheekPuff: "cheekPuff",
  cheekSquint: "cheekSquint",
  eyeSquintL: "eyeSquintL",
  eyeSquintR: "eyeSquintR",
  eyeBlinkL: "eyeBlinkL",
  eyeBlinkR: "eyeBlinkR",
  eyeLookUpL: "eyeLookUpL",
  eyeLookUpR: "eyeLookUpR",
  eyeLookDownL: "eyeLookDownL",
  eyeLookDownR: "eyeLookDownR",
  eyeLookInL: "eyeLookInL",
  eyeLookInR: "eyeLookInR",
  eyeLookOutL: "eyeLookOutL",
  eyeLookOutR: "eyeLookOutR",
  tongueUp: "tongueUp",
  tongueDown: "tongueDown",
  tongueLeft: "tongueLeft",
  tongueRight: "tongueRight",
  noseSneer: "noseSneer",
  noseWrinkle: "noseWrinkle",
} as const;

const VISEME_POSES: Record<VisemeName, BlendshapeWeights> = {
  silent: { [BS.mouthPress]: 0.05 },
  AA: { [BS.jawOpen]: 0.9, [BS.mouthOpen]: 0.95, [BS.mouthLowerDown]: 0.6, [BS.mouthUpperUp]: 0.2 },
  EH: { [BS.jawOpen]: 0.55, [BS.mouthOpen]: 0.7, [BS.mouthLowerDown]: 0.35 },
  IY: { [BS.jawOpen]: 0.2, [BS.mouthSmile]: 0.85, [BS.mouthOpen]: 0.25, [BS.mouthUpperUp]: 0.5 },
  AO: { [BS.jawOpen]: 0.75, [BS.mouthOpen]: 0.85, [BS.mouthPucker]: 0.4, [BS.cheekPuff]: 0.2 },
  UW: { [BS.jawOpen]: 0.15, [BS.mouthPucker]: 0.9, [BS.mouthOpen]: 0.1, [BS.cheekPuff]: 0.35 },
  MPB: { [BS.mouthPress]: 0.95, [BS.jawOpen]: 0.0, [BS.mouthOpen]: 0.0 },
  FV: { [BS.jawOpen]: 0.25, [BS.mouthOpen]: 0.3, [BS.mouthUpperUp]: 0.6 },
  TH: { [BS.jawOpen]: 0.15, [BS.mouthOpen]: 0.2, [BS.tongueUp]: 0.8 },
  SZ: { [BS.jawOpen]: 0.05, [BS.mouthOpen]: 0.1, [BS.mouthPress]: 0.4 },
  R: { [BS.jawOpen]: 0.1, [BS.mouthPucker]: 0.6, [BS.mouthUpperUp]: 0.3 },
  L: { [BS.jawOpen]: 0.1, [BS.mouthOpen]: 0.15, [BS.tongueUp]: 0.9 },
  W: { [BS.jawOpen]: 0.1, [BS.mouthPucker]: 0.85, [BS.mouthOpen]: 0.05 },
  K: { [BS.mouthPress]: 0.6, [BS.jawOpen]: 0.05, [BS.mouthOpen]: 0.05 },
  smile: { [BS.mouthSmile]: 1.0, [BS.mouthUpperUp]: 0.5, [BS.cheekSquint]: 0.25 },
  frown: { [BS.mouthFrown]: 1.0, [BS.mouthLowerDown]: 0.5, [BS.browDownL]: 0.4, [BS.browDownR]: 0.4 },
  blink: { [BS.eyeBlinkL]: 1.0, [BS.eyeBlinkR]: 1.0 },
};

function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}

export function lerpBlendshapes(
  a: BlendshapeWeights,
  b: BlendshapeWeights,
  t: number,
): BlendshapeWeights {
  const out: BlendshapeWeights = { ...a };
  for (const [name, bValue] of Object.entries(b)) {
    out[name] = (a[name] ?? 0) + (bValue - (a[name] ?? 0)) * t;
  }
  for (const name of Object.keys(out)) {
    if (Math.abs(out[name]!) < 0.005) delete out[name];
  }
  return out;
}

export function visemeFrame(viseme: VisemeName, amplitude = 1): LipSyncFrame {
  const base = VISEME_POSES[viseme] ?? VISEME_POSES.silent;
  const a = clamp(amplitude);
  const blendshapes: BlendshapeWeights = {};
  for (const [name, weight] of Object.entries(base)) {
    blendshapes[name] = clamp(weight * a);
  }
  let jawOpen = 0;
  let mouthOpen = 0;
  if (viseme !== "blink" && viseme !== "smile" && viseme !== "frown") {
    jawOpen = clamp((base[BS.jawOpen] ?? 0) * a);
    mouthOpen = clamp((base[BS.mouthOpen] ?? 0) * a);
  }
  return { viseme, amplitude: a, jawOpen, mouthOpen, blendshapes };
}

export function charToViseme(char: string): VisemeName {
  const c = char.trim().toLowerCase();
  if (!c) return "silent";
  const first = c[0];
  if (/[أإآا]/.test(c)) return "AA";
  if (/[إ]/.test(c)) return "EH";
  if (/[يى]/.test(c)) return "IY";
  if (/[و]/.test(c)) return "UW";
  if (/[مبب]/.test(c)) return "MPB";
  if (/[ف]/.test(c)) return "FV";
  if (/[ثذظ]/.test(c)) return "TH";
  if (/[سز]/.test(c)) return "SZ";
  if (/[ر]/.test(c)) return "R";
  if (/[ل]/.test(c)) return "L";
  if (/[ك]/.test(c)) return "K";
  if (/[aɑɒ]/.test(first)) return "AA";
  if (/[eɛæ]/.test(first)) return "EH";
  if (/[iɪ]/.test(first)) return "IY";
  if (/[ɔo]/.test(first)) return "AO";
  if (/[uʊ]/.test(first)) return "UW";
  if (/[mpb]/.test(first)) return "MPB";
  if (/[fv]/.test(first)) return "FV";
  if (/[tθð]/.test(first)) return "TH";
  if (/[sz]/.test(first)) return "SZ";
  if (/[r]/.test(first)) return "R";
  if (/[l]/.test(first)) return "L";
  if (/[w]/.test(first)) return "W";
  if (/[kg]/.test(first)) return "K";
  return "silent";
}
