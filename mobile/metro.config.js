const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "..");
const frontendRoot = path.join(workspaceRoot, "frontend");

const config = getDefaultConfig(projectRoot);

// Preserve the existing frontend workspace configuration.
config.watchFolders = [frontendRoot];

config.resolver.nodeModulesPaths = [
  path.join(projectRoot, "node_modules"),
  path.join(frontendRoot, "node_modules"),
];

// Allow Metro to resolve Filament's GLB 3D model assets.
config.resolver.assetExts = [
  ...new Set([...config.resolver.assetExts, "glb"]),
];

module.exports = config;