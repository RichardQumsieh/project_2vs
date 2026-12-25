/**
 * Bundled default companion GLB (Sophia — Girl Performance Rig v7).
 * Oscar (Cream Knit Ultra-v14) is also bundled and resolved lazily through
 * `src/avatar-characters.ts`.
 * Full-detail sources live in `mobile/avatar-source/` and are not bundled.
 * Textures bind from `.bin` sidecars (src/avatar-skins.generated.ts).
 */
export const COMPANION_GLB_FILENAME = "sophia.glb";
export const COMPANION_GLB_MODULE = require("../assets/avatars/sophia.glb") as number;
