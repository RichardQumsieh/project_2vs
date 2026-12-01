import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { api, type NotificationPlatform } from "./api";

const PROJECT_ID =
  Constants.easConfig?.projectId ??
  Constants.expoConfig?.extra?.eas?.projectId;

const TOKEN_KEY = "sophia_expo_push_token";
const ANDROID_CHANNEL_ID = "messages";

// SDK 58 displays foreground notifications by default.
// We explicitly preserve banner, list, sound and badge behavior.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

function getSupportedPlatform(): NotificationPlatform | null {
  if (Platform.OS === "ios" || Platform.OS === "android") {
    return Platform.OS;
  }
  return null;
}

export async function registerPushNotifications(cookie: string) {
  const platform = getSupportedPlatform();
  if (!platform) return null;

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: "Messages and calls",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      sound: "default",
    });
  }

  const permissions = await Notifications.getPermissionsAsync();
  let status = permissions.status;

  if (status !== "granted") {
    const requested = await Notifications.requestPermissionsAsync();
    status = requested.status;
  }

  if (status !== "granted") return null;

  await Notifications.setNotificationChannelAsync("calls", {
    name: "Incoming calls",
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    sound: "default",
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });

  if (!PROJECT_ID) {
    throw new Error("Sophia's Expo project ID is missing.");
  }

  const token = (
    await Notifications.getExpoPushTokenAsync({ projectId: PROJECT_ID })
  ).data;

  await api.registerNotificationDevice(cookie, platform, token);
  await SecureStore.setItemAsync(TOKEN_KEY, token);

  return token;
}

export async function unregisterPushNotifications(cookie: string) {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!token) return;

  await api.unregisterNotificationDevice(cookie, token);
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export async function clearPushBadge(cookie: string) {
  await Promise.allSettled([
    Notifications.setBadgeCountAsync(0),
    api.clearNotificationBadge(cookie),
  ]);
}

export function getConversationIdFromNotification(
  response: Notifications.NotificationResponse,
): string | null {
  const data = response.notification.request.content.data;

  if (!data || typeof data !== "object") return null;

  const kind = data.kind;
  const conversationId = data.conversationId;

  if (
    (kind !== "message" && kind !== "call") ||
    typeof conversationId !== "string" ||
    !conversationId
  ) {
    return null;
  }

  return conversationId;
}