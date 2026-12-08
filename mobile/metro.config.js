const fs = require("node:fs");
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
const creamKnitGlb = path.join(projectRoot, "assets/avatars/01 - Cream Knit - Ultra-v14.glb");
const companionFallbackGlb = path.join(projectRoot, "assets/avatars/companion.glb");

config.watchFolders = [frontendRoot];
config.resolver.blockList = [
  ...(config.resolver.blockList || []),
  new RegExp(`^${sourceModels}[\\\\/].*`),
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

// Prefer Cream Knit Ultra-v14; fall back to companion.glb only when that file is absent.
const previousResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.includes("01 - Cream Knit - Ultra-v14.glb") && !fs.existsSync(creamKnitGlb) && fs.existsSync(companionFallbackGlb)) {
    return { type: "sourceFile", filePath: companionFallbackGlb };
  }
  if (previousResolveRequest) return previousResolveRequest(context, moduleName, platform);
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
