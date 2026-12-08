import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";

const projectId = "447dd9a5-8bfd-4026-aeef-6c5fbee8dba6";
let currentToken: string | null = null;

export function currentPushToken() {
  return currentToken;
}

async function ensureAndroidChannels() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("messages", {
    name: "Messages",
    importance: Notifications.AndroidImportance.HIGH,
    sound: "default",
    vibrationPattern: [0, 250, 180, 250],
  });
  // AI replies share the messages channel so they surface like a normal chat alert.
  await Notifications.setNotificationChannelAsync("ai", {
    name: "Sophia replies",
    importance: Notifications.AndroidImportance.HIGH,
    sound: "default",
  });
  await Notifications.setNotificationChannelAsync("calls", {
    name: "Calls",
    importance: Notifications.AndroidImportance.MAX,
    bypassDnd: true,
    sound: "default",
    vibrationPattern: [0, 700, 500, 700],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  await Notifications.setNotificationCategoryAsync("message", [
    {
      identifier: "reply",
      buttonTitle: "Reply",
      textInput: { submitButtonTitle: "Send", placeholder: "Message" },
      options: { opensAppToForeground: true },
    },
  ]);
  await Notifications.setNotificationCategoryAsync("incoming-call", [
    {
      identifier: "accept",
      buttonTitle: "Accept",
      options: { opensAppToForeground: true },
    },
    {
      identifier: "decline",
      buttonTitle: "Decline",
      options: { opensAppToForeground: false },
    },
  ]);
}

export async function registerPushToken(cookie: string) {
  const existing = await Notifications.getPermissionsAsync();
  if (!existing.granted) {
    const asked = await Notifications.requestPermissionsAsync({
      ios: {
        allowAlert: true,
        allowBadge: true,
        allowSound: true,
        allowCriticalAlerts: false,
      },
    });
    if (!asked.granted) return null;
  }
  await ensureAndroidChannels();
  const token = await Notifications.getExpoPushTokenAsync({ projectId });
  currentToken = token.data;
  await api.registerPushDevice({ platform: Platform.OS === "ios" ? "ios" : "android", token: token.data }, cookie);
  return token.data;
}

/** Prompt for permission once after sign-in so messages, AI replies, and calls can alert. */
export async function registerPushOnSignIn(cookie: string) {
  try {
    return await registerPushToken(cookie);
  } catch {
    return null;
  }
}

export async function registerPushIfGranted(cookie: string) {
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (!existing.granted) return null;
    return await registerPushToken(cookie);
  } catch {
    return null;
  }
}
