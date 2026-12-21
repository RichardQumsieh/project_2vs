/**
 * Recognizable public-domain melodies for faithful Co-Produce / remix.
 * Note names are scientific pitch; beats are quarter-note lengths.
 */

export type PdNote = { note: string; beats: number; velocity: number; startBeat?: number };

export type PublicDomainMelody = {
  id: string;
  title: string;
  aliases: string[];
  key: string;
  scale: "major" | "minor";
  bpm: number;
  genre: "classical" | "cinematic" | "acoustic" | "modern";
  chords: string[];
  melody: PdNote[];
  bass: PdNote[];
};

function n(note: string, beats: number, velocity = 0.62, startBeat?: number): PdNote {
  return startBeat === undefined ? { note, beats, velocity } : { note, beats, velocity, startBeat };
}

function withStarts(notes: PdNote[]): PdNote[] {
  let t = 0;
  return notes.map((row) => {
    const next = { ...row, startBeat: t };
    t += row.beats;
    return next;
  });
}

const TWINKLE = withStarts([
  n("C4", 1), n("C4", 1), n("G4", 1), n("G4", 1), n("A4", 1), n("A4", 1), n("G4", 2),
  n("F4", 1), n("F4", 1), n("E4", 1), n("E4", 1), n("D4", 1), n("D4", 1), n("C4", 2),
  n("G4", 1), n("G4", 1), n("F4", 1), n("F4", 1), n("E4", 1), n("E4", 1), n("D4", 2),
  n("G4", 1), n("G4", 1), n("F4", 1), n("F4", 1), n("E4", 1), n("E4", 1), n("D4", 2),
  n("C4", 1), n("C4", 1), n("G4", 1), n("G4", 1), n("A4", 1), n("A4", 1), n("G4", 2),
  n("F4", 1), n("F4", 1), n("E4", 1), n("E4", 1), n("D4", 1), n("D4", 1), n("C4", 2),
]);

const FUR_ELISE = withStarts([
  n("E5", 0.5, 0.58), n("D#5", 0.5, 0.56), n("E5", 0.5, 0.6), n("D#5", 0.5, 0.56), n("E5", 0.5, 0.6),
  n("B4", 0.5, 0.54), n("D5", 0.5, 0.56), n("C5", 0.5, 0.55), n("A4", 1.5, 0.62),
  n("C4", 0.5, 0.4), n("E4", 0.5, 0.42), n("A4", 0.5, 0.48), n("B4", 1.5, 0.58),
  n("E4", 0.5, 0.4), n("G#4", 0.5, 0.44), n("B4", 0.5, 0.5), n("C5", 1.5, 0.6),
  n("E4", 0.5, 0.4), n("E5", 0.5, 0.58), n("D#5", 0.5, 0.56), n("E5", 0.5, 0.6),
  n("D#5", 0.5, 0.56), n("E5", 0.5, 0.6), n("B4", 0.5, 0.54), n("D5", 0.5, 0.56),
  n("C5", 0.5, 0.55), n("A4", 1.5, 0.62),
]);

const CANON = withStarts([
  n("F#5", 1, 0.58), n("E5", 1, 0.56), n("D5", 1, 0.58), n("C#5", 1, 0.56),
  n("B4", 1, 0.54), n("A4", 1, 0.54), n("B4", 1, 0.56), n("C#5", 1, 0.58),
  n("D5", 1, 0.58), n("C#5", 1, 0.56), n("B4", 1, 0.54), n("A4", 1, 0.54),
  n("G4", 1, 0.52), n("F#4", 1, 0.52), n("G4", 1, 0.54), n("E4", 1, 0.52),
  n("D4", 2, 0.5), n("F#4", 1, 0.54), n("A4", 1, 0.56), n("G4", 2, 0.54), n("B4", 2, 0.56),
]);

const AMAZING = withStarts([
  n("G4", 1, 0.5), n("C5", 2, 0.6), n("E5", 0.5, 0.58), n("C5", 0.5, 0.54),
  n("E5", 2, 0.62), n("D5", 1, 0.56), n("C5", 2, 0.58), n("A4", 1, 0.52),
  n("G4", 2, 0.54), n("G4", 1, 0.5), n("C5", 2, 0.6), n("E5", 0.5, 0.58),
  n("C5", 0.5, 0.54), n("E5", 2, 0.62), n("D5", 1, 0.56), n("G5", 3, 0.64),
]);

const SILENT = withStarts([
  n("G4", 1.5, 0.52), n("A4", 0.5, 0.5), n("G4", 1, 0.52), n("E4", 3, 0.56),
  n("G4", 1.5, 0.52), n("A4", 0.5, 0.5), n("G4", 1, 0.52), n("E4", 3, 0.56),
  n("D5", 2, 0.58), n("D5", 1, 0.54), n("B4", 3, 0.56),
  n("C5", 2, 0.56), n("C5", 1, 0.54), n("G4", 3, 0.54),
]);

const ODE = withStarts([
  n("E4", 1), n("E4", 1), n("F4", 1), n("G4", 1), n("G4", 1), n("F4", 1), n("E4", 1), n("D4", 1),
  n("C4", 1), n("C4", 1), n("D4", 1), n("E4", 1), n("E4", 1.5), n("D4", 0.5), n("D4", 2),
  n("E4", 1), n("E4", 1), n("F4", 1), n("G4", 1), n("G4", 1), n("F4", 1), n("E4", 1), n("D4", 1),
  n("C4", 1), n("C4", 1), n("D4", 1), n("E4", 1), n("D4", 1.5), n("C4", 0.5), n("C4", 2),
]);

export const PUBLIC_DOMAIN_MELODIES: PublicDomainMelody[] = [
  {
    id: "twinkle",
    title: "Twinkle Twinkle Little Star",
    aliases: ["twinkle", "twinkle twinkle", "little star", "twinkle twinkle little star", "ah vous dirai-je maman"],
    key: "C major",
    scale: "major",
    bpm: 96,
    genre: "classical",
    chords: ["C", "F", "C", "G", "C", "F", "C", "G"],
    melody: TWINKLE,
    bass: withStarts([n("C2", 2, 0.5), n("F2", 2, 0.48), n("C2", 2, 0.5), n("G2", 2, 0.48), n("C2", 2, 0.5), n("F2", 2, 0.48), n("C2", 2, 0.5), n("G2", 2, 0.46), n("C2", 4, 0.5)]),
  },
  {
    id: "fur-elise",
    title: "Für Elise",
    aliases: ["fur elise", "für elise", "fuer elise", "elise"],
    key: "A minor",
    scale: "minor",
    bpm: 72,
    genre: "classical",
    chords: ["Am", "E", "Am", "E", "Am", "Dm", "E", "Am"],
    melody: FUR_ELISE,
    bass: withStarts([n("A2", 2, 0.5), n("E2", 2, 0.48), n("A2", 2, 0.5), n("E2", 2, 0.48), n("A2", 2, 0.5), n("D2", 2, 0.46), n("E2", 2, 0.48), n("A2", 2, 0.5)]),
  },
  {
    id: "canon-d",
    title: "Canon in D",
    aliases: ["canon in d", "pachelbel", "pachelbel canon", "canon"],
    key: "D major",
    scale: "major",
    bpm: 64,
    genre: "classical",
    chords: ["D", "A", "Bm", "F#m", "G", "D", "G", "A"],
    melody: CANON,
    bass: withStarts([n("D2", 2, 0.52), n("A2", 2, 0.5), n("B2", 2, 0.5), n("F#2", 2, 0.48), n("G2", 2, 0.5), n("D2", 2, 0.5), n("G2", 2, 0.48), n("A2", 2, 0.5)]),
  },
  {
    id: "amazing-grace",
    title: "Amazing Grace",
    aliases: ["amazing grace"],
    key: "C major",
    scale: "major",
    bpm: 72,
    genre: "acoustic",
    chords: ["C", "C", "F", "C", "G", "C", "F", "C"],
    melody: AMAZING,
    bass: withStarts([n("C2", 3, 0.48), n("F2", 3, 0.46), n("C2", 3, 0.48), n("G2", 3, 0.46), n("C2", 4, 0.5)]),
  },
  {
    id: "silent-night",
    title: "Silent Night",
    aliases: ["silent night", "stille nacht"],
    key: "C major",
    scale: "major",
    bpm: 60,
    genre: "classical",
    chords: ["C", "G", "C", "F", "C", "G", "C"],
    melody: SILENT,
    bass: withStarts([n("C2", 3, 0.46), n("G2", 3, 0.44), n("C2", 3, 0.46), n("F2", 3, 0.44), n("C2", 4, 0.48)]),
  },
  {
    id: "ode-to-joy",
    title: "Ode to Joy",
    aliases: ["ode to joy", "ode an die freude", "beethoven ode"],
    key: "C major",
    scale: "major",
    bpm: 108,
    genre: "classical",
    chords: ["C", "G", "C", "G", "C", "G", "C", "G"],
    melody: ODE,
    bass: withStarts([n("C2", 2, 0.52), n("G2", 2, 0.5), n("C2", 2, 0.52), n("G2", 2, 0.5), n("C2", 2, 0.52), n("G2", 2, 0.5), n("C2", 2, 0.52), n("C2", 2, 0.5)]),
  },
];

export function matchPublicDomainMelody(prompt: string): PublicDomainMelody | null {
  const text = prompt.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  if (!text.trim()) return null;
  let best: PublicDomainMelody | null = null;
  let bestLen = 0;
  for (const row of PUBLIC_DOMAIN_MELODIES) {
    for (const alias of row.aliases) {
      const needle = alias.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
      if (needle.length >= 4 && text.includes(needle) && needle.length > bestLen) {
        best = row;
        bestLen = needle.length;
      }
    }
  }
  return best;
}

export function twinkleLeadNotes(): string[] {
  return TWINKLE.map((row) => row.note);
}
