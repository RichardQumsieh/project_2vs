const { AndroidConfig, createRunOncePlugin, withAndroidManifest, withDangerousMod, withMainApplication } = require("@expo/config-plugins");
const fs = require("fs");
const path = require("path");

const ALTERNATE_ICONS = [
  { id: "obsidian", alias: ".MainActivityObsidian", resource: "ic_launcher_alt_obsidian", asset: "icon-obsidian.png" },
  { id: "aurora", alias: ".MainActivityAurora", resource: "ic_launcher_alt_aurora", asset: "icon-aurora.png" },
  { id: "rose", alias: ".MainActivityRose", resource: "ic_launcher_alt_rose", asset: "icon-rose.png" },
  { id: "emerald", alias: ".MainActivityEmerald", resource: "ic_launcher_alt_emerald", asset: "icon-emerald.png" },
  { id: "gold", alias: ".MainActivityGold", resource: "ic_launcher_alt_gold", asset: "icon-gold.png" },
];

function addIconAliases(manifest) {
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const existing = Array.isArray(app["activity-alias"]) ? app["activity-alias"] : [];
  const next = existing.filter(
    (entry) => !ALTERNATE_ICONS.some((item) => entry?.$?.["android:name"] === item.alias),
  );
  for (const item of ALTERNATE_ICONS) {
    next.push({
      $: {
        "android:name": item.alias,
        "android:enabled": "false",
        "android:exported": "true",
        "android:icon": "@mipmap/" + item.resource,
        "android:roundIcon": "@mipmap/" + item.resource,
        "android:targetActivity": ".MainActivity",
      },
      "intent-filter": [
        {
          action: [{ $: { "android:name": "android.intent.action.MAIN" } }],
          category: [{ $: { "android:name": "android.intent.category.LAUNCHER" } }],
        },
      ],
    });
  }
  app["activity-alias"] = next;
  return manifest;
}

function copyNativeAndResources(config) {
  return withDangerousMod(config, [
    "android",
    (next) => {
      const destCode = path.join(
        next.modRequest.platformProjectRoot,
        "app/src/main/java/com/sophia/messenger/icons",
      );
      fs.mkdirSync(destCode, { recursive: true });
      const srcCode = path.join(next.modRequest.projectRoot, "native/icons");
      for (const file of fs.readdirSync(srcCode)) {
        if (!file.endsWith(".kt")) continue;
        fs.copyFileSync(path.join(srcCode, file), path.join(destCode, file));
      }

      const mipmapDir = path.join(next.modRequest.platformProjectRoot, "app/src/main/res/mipmap-xxxhdpi");
      fs.mkdirSync(mipmapDir, { recursive: true });
      const assetDir = path.join(next.modRequest.projectRoot, "assets/app-icons");
      for (const item of ALTERNATE_ICONS) {
        const src = path.join(assetDir, item.asset);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(mipmapDir, item.resource + ".png"));
        }
      }
      return next;
    },
  ]);
}

function registerPackage(config) {
  return withMainApplication(config, (next) => {
    const contents = next.modResults.contents;
    if (contents.includes("SophiaAppIconPackage")) return next;
    const callAnchor = "add(com.sophia.messenger.call.SophiaCallPackage())";
    if (contents.includes(callAnchor)) {
      next.modResults.contents = contents.replace(
        callAnchor,
        callAnchor + "\n              add(com.sophia.messenger.icons.SophiaAppIconPackage())",
      );
      return next;
    }
    const anchors = [
      "// add(MyReactNativePackage())",
      "// packages.add(MyReactNativePackage())",
    ];
    const anchor = anchors.find((item) => contents.includes(item));
    if (!anchor) {
      throw new Error("Sophia alternate app icons plugin could not find the MainApplication package list.");
    }
    next.modResults.contents = contents.replace(
      anchor,
      "add(com.sophia.messenger.icons.SophiaAppIconPackage())\n              " + anchor,
    );
    return next;
  });
}

function withAlternateAppIcons(config) {
  config = withAndroidManifest(config, (next) => {
    next.modResults = addIconAliases(next.modResults);
    return next;
  });
  config = copyNativeAndResources(config);
  config = registerPackage(config);
  return config;
}

module.exports = createRunOncePlugin(withAlternateAppIcons, "sophia-alternate-app-icons", "1.0.0");
module.exports.ALTERNATE_ICONS = ALTERNATE_ICONS;
module.exports.addIconAliases = addIconAliases;
