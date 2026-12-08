const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "..");
const frontendRoot = path.join(workspaceRoot, "frontend");
const config = getDefaultConfig(projectRoot);
const sourceModels = path.join(
  projectRoot,
  "Meshy_AI_RiggedGameCharacter_20261203_animated_mixamo",
).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Full-detail avatar sources are build inputs only (scripts/reduce-avatar.mjs), never bundled.
const avatarSource = path.join(projectRoot, "avatar-source").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

config.watchFolders = [frontendRoot];
config.resolver.blockList = [
  ...(config.resolver.blockList || []),
  new RegExp(`^${sourceModels}[\\\\/].*`),
  new RegExp(`^${avatarSource}[\\\\/].*`),
];
// The avatar ships as a GLB plus raw `.bin` texture sidecars. Both must be assets so
// Android release builds keep them byte-for-byte in res/raw (see avatar-textures.ts).
for (const extension of ["glb", "bin"]) {
  if (!config.resolver.assetExts.includes(extension)) config.resolver.assetExts.push(extension);
}
config.resolver.nodeModulesPaths = [
  path.join(projectRoot, "node_modules"),
  path.join(frontendRoot, "node_modules"),
];

module.exports = config;
