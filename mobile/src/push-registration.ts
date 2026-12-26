import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";

/** Sophia's own notification chime (assets/sounds/sophia_chime.wav, copied to res/raw by prebuild). */
export const CHIME_SOUND = "sophia_chime.wav";
/** New channels that play the chime. Android never changes the sound of an existing channel, so they get new ids. */
export const CHIME_CHANNELS = ["messages_v2", "ai_v2"] as const;
/** Channel for local reminders (promise due), which otherwise land on the default channel with the system sound. */
export const REMINDER_CHANNEL = "reminders_v2";

/** Android channel for a local reminder; null elsewhere (iOS plays the sound named in the content). */
export async function reminderTrigger(): Promise<{ channelId: string } | null> {
  if (Platform.OS !== "android") return null;
  try {
    await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL, {
      name: "Reminders",
      importance: Notifications.AndroidImportance.DEFAULT,
      sound: CHIME_SOUND,
    });
    return { channelId: REMINDER_CHANNEL };
  } catch {
    return null;
  }
}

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
  // Chime channels. The originals stay so pushes from an older server still land on a known channel.
  await Notifications.setNotificationChannelAsync("messages_v2", {
    name: "Messages",
    importance: Notifications.AndroidImportance.HIGH,
    sound: CHIME_SOUND,
    vibrationPattern: [0, 250, 180, 250],
  });
  await Notifications.setNotificationChannelAsync("ai_v2", {
    name: "Sophia replies",
    importance: Notifications.AndroidImportance.HIGH,
    sound: CHIME_SOUND,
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
  await registerDeviceWithFallback(Platform.OS === "ios" ? "ios" : "android", token.data, cookie);
  return token.data;
}

/**
 * Tell the server this install has the chime channels. A server that predates the flag rejects the
 * unknown field with 400, so register again without it (that server keeps using the old channels).
 * Only an older server's 400 (unknown `channels` field) is retried; 429, 5xx and network errors are not. */
export function shouldRetryWithoutChannels(error: unknown) {
  const status = typeof error === "object" && error !== null && "status" in error ? (error as { status?: unknown }).status : undefined;
  return status === 400;
}

export async function registerDeviceWithFallback(platform: "ios" | "android", token: string, cookie: string) {
  try {
    await api.registerPushDevice({ platform, token, channels: [...CHIME_CHANNELS] }, cookie);
  } catch (error) {
    if (!shouldRetryWithoutChannels(error)) throw error;
    await api.registerPushDevice({ platform, token }, cookie);
  }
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
