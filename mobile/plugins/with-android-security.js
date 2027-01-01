/**
 * Expo config plugin: Android production security hardening.
 *
 * - Disables ADB / Auto Backup (`android:allowBackup="false"`) and configures
 *   data_extraction_rules.xml + backup_rules.xml so local SQLCipher databases,
 *   shared preferences, and cached files are never backed up or transferred.
 * - Disables cleartext HTTP traffic (`android:usesCleartextTraffic="false"`)
 *   and attaches network_security_config.xml enforcing HTTPS-only connections.
 */
const fs = require("node:fs");
const path = require("node:path");
const { AndroidConfig, createRunOncePlugin, withAndroidManifest, withDangerousMod } = require("@expo/config-plugins");

const DATA_EXTRACTION_RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
    <exclude domain="root" />
    <exclude domain="file" />
    <exclude domain="database" />
    <exclude domain="sharedpref" />
    <exclude domain="external" />
  </cloud-backup>
  <device-transfer>
    <exclude domain="root" />
    <exclude domain="file" />
    <exclude domain="database" />
    <exclude domain="sharedpref" />
    <exclude domain="external" />
  </device-transfer>
</data-extraction-rules>
`;

const BACKUP_RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
  <exclude domain="root" path="." />
  <exclude domain="file" path="." />
  <exclude domain="database" path="." />
  <exclude domain="sharedpref" path="." />
  <exclude domain="external" path="." />
</full-backup-content>
`;

const NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;

function applyManifestSecurity(manifest) {
  manifest.manifest.$ = manifest.manifest.$ || {};
  manifest.manifest.$["xmlns:tools"] = manifest.manifest.$["xmlns:tools"] || "http://schemas.android.com/tools";
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  app.$["android:allowBackup"] = "false";
  const existingReplace = String(app.$["tools:replace"] || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!existingReplace.includes("android:allowBackup")) existingReplace.push("android:allowBackup");
  app.$["tools:replace"] = existingReplace.join(",");
  app.$["android:usesCleartextTraffic"] = "false";
  app.$["android:dataExtractionRules"] = "@xml/data_extraction_rules";
  app.$["android:fullBackupContent"] = "@xml/backup_rules";
  app.$["android:networkSecurityConfig"] = "@xml/network_security_config";
  return manifest;
}

function withAndroidSecurity(config) {
  config = withAndroidManifest(config, (next) => {
    next.modResults = applyManifestSecurity(next.modResults);
    return next;
  });

  config = withDangerousMod(config, [
    "android",
    async (next) => {
      const xmlDir = path.join(next.modRequest.platformProjectRoot, "app/src/main/res/xml");
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(path.join(xmlDir, "data_extraction_rules.xml"), DATA_EXTRACTION_RULES_XML, "utf8");
      fs.writeFileSync(path.join(xmlDir, "backup_rules.xml"), BACKUP_RULES_XML, "utf8");
      fs.writeFileSync(path.join(xmlDir, "network_security_config.xml"), NETWORK_SECURITY_CONFIG_XML, "utf8");
      return next;
    },
  ]);

  return config;
}

module.exports = createRunOncePlugin(withAndroidSecurity, "with-android-security", "1.0.0");
module.exports.applyManifestSecurity = applyManifestSecurity;
