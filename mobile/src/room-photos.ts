import type { RoomId } from "./music-model";

/** Bundled 9:16 room plates. Static requires so Metro packs them with zero network delay. */
export const ROOM_PHOTOS: Record<RoomId, number> = {
  fireplace: require("../assets/rooms/hearth.jpg"),
  loft: require("../assets/rooms/loft.jpg"),
  lounge: require("../assets/rooms/lounge.jpg"),
  observatory: require("../assets/rooms/observatory.jpg"),
};

export const ROOM_PHOTO_FILES = ["hearth.jpg", "loft.jpg", "lounge.jpg", "observatory.jpg"] as const;
