/** Imported audio / voice stem mixer state. */

export type ImportStem = {
  uri: string;
  name: string;
  loop: boolean;
  trimStart: number;
  trimEnd: number;
  pitch: number;
  speed: number;
  warmth: number;
  reverb: number;
};

export const DEFAULT_IMPORT_STEM: Omit<ImportStem, "uri" | "name"> = {
  loop: true,
  trimStart: 0,
  trimEnd: 1,
  pitch: 0,
  speed: 1,
  warmth: 0.35,
  reverb: 0.22,
};

const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;

export function isImportableAudio(name: string, mime?: string | null) {
  if (mime && /^audio\//i.test(mime)) return true;
  return AUDIO_EXT.test(name);
}

export function createImportStem(uri: string, name: string): ImportStem {
  return { uri, name: name.slice(0, 80) || "Imported audio", ...DEFAULT_IMPORT_STEM };
}

export function clampImportStem(stem: ImportStem): ImportStem {
  return {
    ...stem,
    trimStart: Math.min(0.95, Math.max(0, stem.trimStart)),
    trimEnd: Math.min(1, Math.max(stem.trimStart + 0.05, stem.trimEnd)),
    pitch: Math.min(12, Math.max(-12, stem.pitch)),
    speed: Math.min(1.5, Math.max(0.5, stem.speed)),
    warmth: Math.min(1, Math.max(0, stem.warmth)),
    reverb: Math.min(1, Math.max(0, stem.reverb)),
  };
}

export function remixPromptForImport(stem: ImportStem, extra = "") {
  const bit = extra.trim();
  return `Remix and co-produce accompaniment around my imported recording “${stem.name}”: matching chords, ensemble, bass, drums, and SATB vocal harmonies.${bit ? ` ${bit}` : ""}`;
}
