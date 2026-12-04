export type AvatarAction =
  | "idle"
  | "walking"
  | "listening"
  | "talking"
  | "dance"
  | "hop"
  | "wave"
  | "thinking"
  | "calm"
  | "running";

export type AvatarTextureFilename =
  | "companion-normal.png"
  | "companion-albedo.jpg"
  | "companion-metallic-roughness.png";

const AVATAR_TEXTURE_FILENAMES: AvatarTextureFilename[] = [
  "companion-normal.png",
  "companion-albedo.jpg",
  "companion-metallic-roughness.png",
];

const ACTION_CLIPS: Record<AvatarAction, string> = {
  idle: "Idle_9",
  walking: "Walking",
  listening: "Listening_Gesture",
  talking: "Talk_with_Hands_Open",
  dance: "Shake_It_Off_Dance",
  hop: "happy_jump_m",
  wave: "Wave_One_Hand",
  thinking: "Confused_Scratch",
  calm: "Long_Breathe_and_Look_Around",
  running: "Running",
};

export function avatarClipForAction(action: AvatarAction): string {
  return ACTION_CLIPS[action];
}

export function avatarTextureFilename(uri: string): AvatarTextureFilename | undefined {
  return AVATAR_TEXTURE_FILENAMES.find((candidate) => uri.endsWith(candidate));
}

export function avatarActionForPage(page: string): AvatarAction {
  if (page === "chat") return "listening";
  if (page === "assistant") return "talking";
  if (page === "avatar") return "wave";
  return "idle";
}
