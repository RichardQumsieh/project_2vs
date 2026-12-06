/**
 * Android 11+ package visibility for the apps Sophia can open (open_app),
 * mirrored in android/app/src/main/AndroidManifest.xml for the committed
 * native project. Keep in sync with src/app-links.ts.
 */
const { withAndroidManifest } = require("@expo/config-plugins");

const PACKAGES = ["com.whatsapp", "com.google.android.youtube", "com.google.android.apps.maps", "com.google.android.calendar", "com.spotify.music", "com.twitter.android", "com.instagram.android", "com.android.vending"];
const SCHEMES = ["https", "http", "tel", "sms", "smsto", "mailto", "geo", "google.navigation", "whatsapp", "vnd.youtube", "spotify", "twitter", "instagram", "market", "content"];
const ACTIONS = ["android.intent.action.DIAL", "android.media.action.IMAGE_CAPTURE", "android.media.action.STILL_IMAGE_CAMERA", "android.support.customtabs.action.CustomTabsService"];

module.exports = function withAppQueries(config) {
  return withAndroidManifest(config, (next) => {
    const manifest = next.modResults.manifest;
    const queries = { package: PACKAGES.map((name) => ({ $: { "android:name": name } })), intent: [] };
    for (const scheme of SCHEMES) {
      queries.intent.push({ action: [{ $: { "android:name": scheme === "smsto" ? "android.intent.action.SENDTO" : "android.intent.action.VIEW" } }], data: [{ $: { "android:scheme": scheme } }] });
    }
    for (const action of ACTIONS) queries.intent.push({ action: [{ $: { "android:name": action } }] });
    manifest.queries = [queries];
    return next;
  });
};
