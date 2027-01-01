/**
 * Which studio controls sit on the left rail and which live in the "More options" sheet.
 *
 * Rail (always visible): past chats, voice on/off, More options.
 * More sheet: the library destinations (Saved, Daily You, My files), the Auto motion switch
 * and Money overview. Search moved here from the top bar so the status line has room.
 * Every control that used to be on the rail or top bar is in exactly one of the two lists.
 */
export type StudioControlId =
  | "pastChats"
  | "voice"
  | "more"
  | "search"
  | "saved"
  | "dailyYou"
  | "myFiles"
  | "auto"
  | "money";

export const STUDIO_RAIL_CONTROLS: readonly StudioControlId[] = ["pastChats", "voice", "more"];

export const STUDIO_MORE_CONTROLS: readonly StudioControlId[] = ["search", "saved", "dailyYou", "myFiles", "auto", "money"];

/** The controls the studio offered before the cleanup (rail + top-bar search). */
export const STUDIO_LEGACY_CONTROLS: readonly StudioControlId[] = [
  "pastChats",
  "voice",
  "saved",
  "dailyYou",
  "myFiles",
  "auto",
  "money",
  "search",
];

export type StudioMoreAvailability = {
  saved: boolean;
  dailyYou: boolean;
  myFiles: boolean;
};

/** More-sheet rows, in display order, dropping destinations the host did not wire up. */
export function studioMoreControls(available: StudioMoreAvailability): StudioControlId[] {
  return STUDIO_MORE_CONTROLS.filter((id) => {
    if (id === "saved") return available.saved;
    if (id === "dailyYou") return available.dailyYou;
    if (id === "myFiles") return available.myFiles;
    return true;
  });
}

export type StudioStatusKind = "thinking" | "speaking" | "waiting" | "idle";

/** Maps the room's live flags to the status pill's visual kind. */
export function studioStatusKind(input: { busy: boolean; speaking: boolean; waiting: boolean }): StudioStatusKind {
  if (input.busy) return "thinking";
  if (input.speaking) return "speaking";
  if (input.waiting) return "waiting";
  return "idle";
}
