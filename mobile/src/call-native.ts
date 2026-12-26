import * as Notifications from "expo-notifications";
import { DeviceEventEmitter, NativeModules, Platform } from "react-native";

type PendingCallAction = {
  action: string;
  callId: string;
  conversationId: string;
  reply?: string | null;
};

type SophiaCallNative = {
  showIncoming: (callId: string, conversationId: string, mode: string, scope: string) => void;
  showOngoing: (callId: string, conversationId: string) => void;
  showMessage: (conversationId: string, title: string, body: string) => void;
  dismiss: () => void;
  consumePendingAction: () => Promise<PendingCallAction | null>;
  canUseFullScreenIntent: () => Promise<boolean>;
  openFullScreenSettings: () => void;
  enterPictureInPicture: () => void;
  enterPictureInPictureAsync?: () => Promise<boolean>;
  configurePictureInPicture?: (enabled: boolean, width: number, height: number, callId: string, conversationId: string, muted: boolean) => void;
  configureMediaPictureInPicture?: (enabled: boolean, width: number, height: number) => void;
};

export type SophiaCallEvent =
  | { type: "pip"; active: boolean; dismissed: boolean; callId?: string; mode?: "call" | "media" }
  | { type: "action"; action: string; callId?: string };

/** Native call events: PiP entered/left, PiP or notification buttons pressed, app swiped away mid-call. */
export function subscribeCallEvents(listener: (event: SophiaCallEvent) => void) {
  if (Platform.OS !== "android") return () => undefined;
  const sub = DeviceEventEmitter.addListener("SophiaCallEvent", (event: SophiaCallEvent) => listener(event));
  return () => sub.remove();
}

/** Lets Android pull the call into picture-in-picture by itself when the user leaves the app. */
/** Lets Android pull YouTube playback into a square (1:1) PiP window on leave; yields to calls. */
export function configureMediaPictureInPicture(enabled: boolean, width = 1, height = 1) {
  try {
    sophiaCall()?.configureMediaPictureInPicture?.(enabled, width, height);
  } catch {
    // PiP is optional.
  }
}

export function configureCallPictureInPicture(input: { enabled: boolean; video: boolean; callId: string; conversationId: string; muted: boolean }) {
  try {
    sophiaCall()?.configurePictureInPicture?.(input.enabled, input.video ? 9 : 1, input.video ? 16 : 1, input.callId, input.conversationId, input.muted);
  } catch {
    // PiP is optional; the in-app mini call stays available.
  }
}

/** Ask Android to detach the call into a PiP window. Resolves false when PiP is unavailable. */
export async function requestCallPictureInPicture(): Promise<boolean> {
  const native = sophiaCall();
  if (!native) return false;
  try {
    if (native.enterPictureInPictureAsync) return await native.enterPictureInPictureAsync();
    native.enterPictureInPicture();
    return true;
  } catch {
    return false;
  }
}

export function sophiaCall(): SophiaCallNative | null {
  if (Platform.OS !== "android") return null;
  const native = NativeModules.SophiaCall as SophiaCallNative | undefined;
  return native?.showIncoming ? native : null;
}

/** Android: native full-screen intent + ringtone. iOS: high-priority CallKit-style alert via expo-notifications (true CallKit needs a custom native module beyond Expo managed). */
async function presentIosIncomingCall(input: {
  callId: string;
  conversationId: string;
  mode: string;
  scope: string;
}) {
  await Notifications.scheduleNotificationAsync({
    content: {
      title: "Incoming call",
      body: input.mode === "video" ? "Video call" : "Voice call",
      sound: "default",
      categoryIdentifier: "incoming-call",
      interruptionLevel: "timeSensitive",
      data: {
        kind: "call",
        callId: input.callId,
        conversationId: input.conversationId,
        mode: input.mode,
        scope: input.scope,
      },
    },
    trigger: null,
  });
}

export async function presentIncomingCall(input: {
  callId: string;
  conversationId: string;
  mode: string;
  scope: string;
  appState: string;
}) {
  if (input.appState === "active") return;
  if (Platform.OS === "android") {
    sophiaCall()?.showIncoming(input.callId, input.conversationId, input.mode, input.scope);
    return;
  }
  if (Platform.OS === "ios") {
    await presentIosIncomingCall(input).catch(() => undefined);
  }
}

export function presentOngoingCall(callId: string, conversationId: string) {
  sophiaCall()?.showOngoing(callId, conversationId);
}

export function dismissCallAlert() {
  try {
    sophiaCall()?.dismiss();
  } catch {
    // The call UI still ends if the native service is unavailable.
  }
}

export function enterCallPictureInPicture() {
  try {
    sophiaCall()?.enterPictureInPicture();
  } catch {
    // Picture-in-picture is optional when the activity cannot enter it.
  }
}
