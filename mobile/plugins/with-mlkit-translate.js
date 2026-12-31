const { createRunOncePlugin, withAppBuildGradle, withDangerousMod, withMainApplication } = require("@expo/config-plugins");
const fs = require("fs");
const path = require("path");

const MLKIT_TRANSLATE = "com.google.mlkit:translate:17.0.3";
const MLKIT_LANG_ID = "com.google.mlkit:language-id:17.0.6";

function copyNative(config) {
  return withDangerousMod(config, [
    "android",
    (next) => {
      const destination = path.join(
        next.modRequest.platformProjectRoot,
        "app/src/main/java/com/sophia/messenger/translate",
      );
      fs.mkdirSync(destination, { recursive: true });
      const source = path.join(next.modRequest.projectRoot, "native/translate");
      for (const file of fs.readdirSync(source)) {
        if (!file.endsWith(".kt")) continue;
        fs.copyFileSync(path.join(source, file), path.join(destination, file));
      }
      return next;
    },
  ]);
}

function addMlKitDependencies(contents) {
  if (!/dependencies\s*\{/.test(contents)) {
    throw new Error("Sophia ML Kit plugin could not find the app dependencies block.");
  }
  const toAdd = [];
  if (!contents.includes("com.google.mlkit:translate")) {
    toAdd.push(`    implementation "${MLKIT_TRANSLATE}"`);
  }
  if (!contents.includes("com.google.mlkit:language-id")) {
    toAdd.push(`    implementation "${MLKIT_LANG_ID}"`);
  }
  if (toAdd.length === 0) return contents;
  return contents.replace(/dependencies\s*\{/, `dependencies {\n${toAdd.join("\n")}`);
}

function registerPackageInMainApplication(contents) {
  if (contents.includes("SophiaMlKitTranslatePackage")) return contents;
  const anchors = [
    "// add(MyReactNativePackage())",
    "// packages.add(MyReactNativePackage())",
  ];
  const anchor = anchors.find((item) => contents.includes(item));
  if (!anchor) {
    throw new Error("Sophia ML Kit plugin could not find the MainApplication package list.");
  }
  return contents.replace(
    anchor,
    "add(com.sophia.messenger.translate.SophiaMlKitTranslatePackage())\n              " + anchor,
  );
}

function withMlKitDependencies(config) {
  return withAppBuildGradle(config, (next) => {
    if (next.modResults.language !== "groovy") {
      throw new Error("Sophia ML Kit plugin expects a Groovy app/build.gradle.");
    }
    next.modResults.contents = addMlKitDependencies(next.modResults.contents);
    return next;
  });
}

function withMlKitPackage(config) {
  return withMainApplication(config, (next) => {
    next.modResults.contents = registerPackageInMainApplication(next.modResults.contents);
    return next;
  });
}

function withMlKitTranslate(config) {
  config = copyNative(config);
  config = withMlKitDependencies(config);
  config = withMlKitPackage(config);
  return config;
}

const plugin = createRunOncePlugin(withMlKitTranslate, "sophia-mlkit-translate");
plugin.addMlKitDependencies = addMlKitDependencies;
plugin.registerPackageInMainApplication = registerPackageInMainApplication;
module.exports = plugin;
