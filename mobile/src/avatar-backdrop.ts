/**
 * Pure theme-matched backdrop palette for the 3D studio.
 * Kept separate from avatar-stage.tsx so screens that never show 3D
 * (like Chat-only mode) never pull in Three.js or expo-gl at startup.
 */
export type AvatarBackdrop = {
  /** Top of the room gradient. */
  top: string;
  /** Bottom of the room gradient. */
  bottom: string;
  /** Soft light behind the character's shoulders. */
  glow: string;
  /** Accent for the loader ring and retry button. */
  accent: string;
  /** Text colour on the backdrop. */
  ink: string;
  /** Secondary text colour on the backdrop. */
  muted: string;
};

/** Room colours from the active palette (theme tokens, floating neon, light or dark). */
export function avatarBackdropFor(colors: {
  scheme: "light" | "dark";
  bg: string;
  lilac: string;
  purple: string;
  ink: string;
  muted: string;
}): AvatarBackdrop {
  return {
    top: colors.bg,
    bottom: colors.lilac,
    glow: colors.scheme === "dark" ? colors.purple : "#FFFFFF",
    accent: colors.purple,
    ink: colors.ink,
    muted: colors.muted,
  };
}

export const DEFAULT_BACKDROP: AvatarBackdrop = {
  top: "#ECE8F8",
  bottom: "#D9E4F3",
  glow: "#FFFFFF",
  accent: "#6D55A5",
  ink: "#272433",
  muted: "#5F5A6B",
};
