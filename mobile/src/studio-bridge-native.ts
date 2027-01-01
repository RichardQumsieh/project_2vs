import { checkLibraryPickPermission, checkGallerySavePermission } from "./gallery-permissions";
import * as Clipboard from "expo-clipboard";
import { EncodingType, cacheDirectory, deleteAsync, writeAsStringAsync } from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import { Alert, Vibration } from "react-native";
import type { StudioCapability } from "../../frontend/lib/studio/spec";
import { API_URL } from "./api";
import { withExternalActivity } from "./app-lock";
import { t, type CopyKey } from "./i18n";
import { encodeCacheBytes } from "./media-bytes";
import { studioNetAllowed, type StudioBridgeDeps, type StudioNetRequest, type StudioNetResponse, type StudioPhoto } from "./studio-bridge";

const WHY_KEY: Record<StudioCapability, CopyKey> = {
  camera: "studioPerm.why.camera",
  microphone: "studioPerm.why.microphone",
  photos: "studioPerm.why.photos",
  storage: "studioPerm.why.storage",
  files: "studioPerm.why.files",
  haptics: "studioPerm.why.haptics",
  clipboard: "studioPerm.why.clipboard",
  sensors: "studioPerm.why.sensors",
  network: "studioPerm.why.network",
};

/** The first-use prompt for one capability of one app. */
export function askStudioPermission(appName: string, capability: StudioCapability): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      t("studioPerm.allowTitle", { app: appName, why: t(WHY_KEY[capability]) }),
      capability === "network" ? t("studioPerm.networkBody") : t("studioPerm.defaultBody"),
      [
        { text: t("studioPerm.dontAllow"), style: "cancel", onPress: () => resolve(false) },
        { text: t("studioPerm.allow"), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export function apiHost() {
  try { return new URL(API_URL).hostname.toLowerCase(); } catch { return "api.sophia-build.com"; }
}

async function saveToGallery(base64: string, mime: string, name: string) {
  const permission = await checkGallerySavePermission(() => withExternalActivity(() => requestPermissionsAsync(true)));
  if (!permission.granted) throw Object.assign(new Error("Sophia isn't allowed to save to your photos."), { code: "PermissionDenied" });
  if (!cacheDirectory) throw new Error("No space to prepare the photo.");
  const extension = mime === "image/jpeg" ? "jpg" : mime.slice(6);
  const uri = cacheDirectory + "studio-save-" + Date.now() + "-" + name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) + "." + extension;
  await writeAsStringAsync(uri, base64, { encoding: EncodingType.Base64 });
  try {
    await Asset.create(uri);
  } finally {
    await deleteAsync(uri, { idempotent: true }).catch(() => undefined);
  }
}

async function pickPhotos(multiple: boolean): Promise<StudioPhoto[]> {
  const permission = await checkLibraryPickPermission(() => withExternalActivity(() => ImagePicker.requestMediaLibraryPermissionsAsync()));
  if (!permission.granted) return [];
  const result = await withExternalActivity(() => ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"], allowsMultipleSelection: multiple, selectionLimit: multiple ? 10 : 1, quality: 0.85, base64: true,
  }));
  if (result.canceled) return [];
  return result.assets.filter((asset) => asset.base64).map((asset, index) => ({
    base64: asset.base64!, mime: asset.mimeType || "image/jpeg", width: asset.width, height: asset.height, name: asset.fileName ?? "photo-" + (index + 1) + ".jpg",
  }));
}

const NET_MAX_BYTES = 10_000_000;

async function netFetch(request: StudioNetRequest): Promise<StudioNetResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    // credentials "omit": React Native then sends no cookies at all (no Sophia session).
    const response = await fetch(request.url, { method: request.method, headers: request.headers, body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body ?? undefined, credentials: "omit", signal: controller.signal });
    // Defense-in-depth: if the server redirected, verify the final URL is still allowed (never Sophia's API, localhost or private IPs).
    if (response.url && response.url !== request.url) {
      const blocked = studioNetAllowed(response.url, [apiHost()]);
      if (blocked) throw new Error(blocked);
    }
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      if (!/^(set-cookie|authorization)$/i.test(key)) headers[key] = value;
    });
    const length = Number(response.headers.get("content-length") ?? "0");
    if (length > NET_MAX_BYTES) throw new Error("The response is larger than 10 MB.");
    let body: string;
    if (request.as === "base64") {
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > NET_MAX_BYTES) throw new Error("The response is larger than 10 MB.");
      body = encodeCacheBytes(bytes);
    } else {
      body = await response.text();
      if (body.length > NET_MAX_BYTES) throw new Error("The response is larger than 10 MB.");
    }
    return { ok: response.ok, status: response.status, headers, body };
  } catch (error) {
    throw new Error(controller.signal.aborted ? "The request timed out." : error instanceof Error ? error.message : "The request failed.");
  } finally {
    clearTimeout(timer);
  }
}

/** Phone-side capabilities shared by every Studio app; per-app parts (permissions, storage) are added by the runner. */
export const nativeStudioCapabilities: Pick<StudioBridgeDeps, "haptics" | "vibrate" | "clipboardCopy" | "clipboardPaste" | "photosSave" | "photosPick" | "netFetch" | "blockedHosts"> = {
  haptics: async (kind) => {
    if (kind === "tap") await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    else await Haptics.notificationAsync(kind === "success" ? Haptics.NotificationFeedbackType.Success : kind === "warning" ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Error);
  },
  vibrate: (ms) => Vibration.vibrate(ms),
  clipboardCopy: async (text) => { await Clipboard.setStringAsync(text); },
  clipboardPaste: () => Clipboard.getStringAsync(),
  photosSave: saveToGallery,
  photosPick: pickPhotos,
  netFetch,
  blockedHosts: [apiHost()],
};
