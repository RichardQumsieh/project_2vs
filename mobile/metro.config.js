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

config.watchFolders = [frontendRoot];
config.resolver.blockList = [
  ...(config.resolver.blockList || []),
  new RegExp(`^${sourceModels}[\\\\/].*`),
];
if (!config.resolver.assetExts.includes("glb")) {
  config.resolver.assetExts.push("glb");
}
config.resolver.nodeModulesPaths = [
  path.join(projectRoot, "node_modules"),
  path.join(frontendRoot, "node_modules"),
];

module.exports = config;
