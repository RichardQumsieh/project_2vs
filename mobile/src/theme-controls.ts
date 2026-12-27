/**
 * Theme-aware colours for the shared form controls in ui.tsx (Card, Input, Notice,
 * secondary ActionButton) and the screens built from them: Notifications, Email & recovery,
 * forgot password, recovery codes and authenticator setup.
 *
 * The light theme returns the original fixed colours (the same values as C in ui.tsx),
 * so light screens look exactly as before. Dark and floating themes use the active palette.
 * Pure module (no React Native import) so the contrast tests can run in node.
 */
import { contrastRatio, flatten } from "./screen-colors-tokens";

export type ControlPalette = {
  scheme: "light" | "dark";
  bg: string;
  paper: string;
  ink: string;
  muted: string;
  faint: string;
  line: string;
  purple: string;
  lilac: string;
  lilac2: string;
  green: string;
  greenWash: string;
  red: string;
  redWash: string;
};

/** Original light-only colours used by the shared controls. */
export const LIGHT_CONTROLS = {
  card: "#FFFFFF",
  cardBorder: "#ECE9EF",
  input: "#FFFFFF",
  inputBorder: "#ECE9EF",
  ink: "#272433",
  muted: "#898592",
  faint: "#ABA7B1",
  purple: "#6D55A5",
  lilac: "#F0ECF7",
  lilac2: "#E6DFF0",
  green: "#4E806B",
  greenWash: "#E9F2EC",
  red: "#A65058",
  redWash: "#F8EAEB",
} as const;

/** Near-black label for bright accent fills on dark/floating themes. */
export const ACCENT_INK_DARK = "#071018";

export function isDarkPalette(p: Pick<ControlPalette, "scheme">): boolean {
  return p.scheme === "dark";
}

export type CardSurface = { backgroundColor: string; borderColor: string; glass: boolean };

/**
 * Card surface. On floating, cards used to be near-white glass (rgba(255,255,255,0.9)),
 * which hid the light theme text drawn on them; they are now the dark glass of the
 * floating palette's paper, still translucent so the backdrop blur shows through.
 */
export function cardSurface(p: ControlPalette, floating: boolean): CardSurface {
  if (!isDarkPalette(p)) return { backgroundColor: LIGHT_CONTROLS.card, borderColor: LIGHT_CONTROLS.cardBorder, glass: false };
  return { backgroundColor: p.paper, borderColor: p.line, glass: floating };
}

export type InputSurface = { backgroundColor: string; borderColor: string; color: string; placeholder: string; selection: string; label: string };

export function inputSurface(p: ControlPalette): InputSurface {
  if (!isDarkPalette(p)) return {
    backgroundColor: LIGHT_CONTROLS.input, borderColor: LIGHT_CONTROLS.inputBorder, color: LIGHT_CONTROLS.ink,
    placeholder: LIGHT_CONTROLS.faint, selection: LIGHT_CONTROLS.purple, label: LIGHT_CONTROLS.muted,
  };
  return { backgroundColor: p.paper, borderColor: p.line, color: p.ink, placeholder: p.faint, selection: p.purple, label: p.muted };
}

export type NoticeTone = "error" | "info" | "success";

export function noticeSurface(p: ControlPalette, tone: NoticeTone): { color: string; backgroundColor: string } {
  const light = !isDarkPalette(p);
  if (tone === "error") return light ? { color: LIGHT_CONTROLS.red, backgroundColor: LIGHT_CONTROLS.redWash } : { color: p.red, backgroundColor: p.redWash };
  if (tone === "success") return light ? { color: LIGHT_CONTROLS.green, backgroundColor: LIGHT_CONTROLS.greenWash } : { color: p.green, backgroundColor: p.greenWash };
  return light ? { color: LIGHT_CONTROLS.purple, backgroundColor: LIGHT_CONTROLS.lilac } : { color: p.purple, backgroundColor: p.lilac };
}

export function secondaryButtonSurface(p: ControlPalette): { fill: string; ink: string } {
  if (!isDarkPalette(p)) return { fill: LIGHT_CONTROLS.lilac, ink: LIGHT_CONTROLS.purple };
  return { fill: p.lilac, ink: p.purple };
}

/** Link / accent text colour (e.g. "Use a different email"). */
export function linkColor(p: ControlPalette): string {
  return isDarkPalette(p) ? p.purple : LIGHT_CONTROLS.purple;
}

/**
 * Label colour for a filled accent (Connect pill, checked box): white when white reads
 * better, otherwise near-black. Light accents keep white.
 */
export function accentLabelColor(fill: string, under = "#FFFFFF"): string {
  if (contrastRatio("#FFFFFF", fill, under) >= contrastRatio(ACCENT_INK_DARK, fill, under)) return "#FFFFFF";
  return ACCENT_INK_DARK;
}

/** Opaque colour a translucent surface becomes over the page background. */
export function surfaceOver(surface: string, bg: string): string {
  return flatten(surface, bg);
}
