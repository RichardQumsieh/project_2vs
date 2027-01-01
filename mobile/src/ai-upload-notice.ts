import { Alert } from "react-native";
import * as SecureStore from "expo-secure-store";
import { appLocale } from "./i18n";

/**
 * Just-in-time privacy notices shown once, before the first time voice or a photo/file
 * is sent from this phone to Sophia's cloud AI processors.
 */
export type AiUploadKind = "voice" | "files";

const KEYS: Record<AiUploadKind, string> = {
  voice: "sophia.aiNotice.voice.v1",
  files: "sophia.aiNotice.files.v1",
};

const COPY = {
  en: {
    voiceTitle: "Voice and cloud AI",
    voiceBody:
      "When you talk to Sophia, your recording is sent securely to Sophia's servers and then to a speech-to-text provider (ElevenLabs or OpenAI) to turn it into text. It is not stored on our servers. Voice needs Cloud AI to be on in Settings -> Privacy & data.",
    filesTitle: "Photos and files with Sophia",
    filesBody:
      "Photos and documents you give Sophia are sent securely to Sophia's servers and processed by cloud AI (xAI) to answer you. Only share files you are comfortable sending.",
    continue: "Continue",
    cancel: "Not now",
  },
  ar: {
    voiceTitle: "الصوت والذكاء الاصطناعي السحابي",
    voiceBody:
      "عندما تتحدث مع صوفيا، يُرسل تسجيلك بأمان إلى خوادم صوفيا ثم إلى مزوّد تحويل الصوت إلى نص (ElevenLabs أو OpenAI). لا يُحفظ التسجيل على خوادمنا. يتطلب الصوت تفعيل الذكاء الاصطناعي السحابي من الإعدادات ← الخصوصية والبيانات.",
    filesTitle: "الصور والملفات مع صوفيا",
    filesBody:
      "تُرسل الصور والمستندات التي تعطيها لصوفيا بأمان إلى خوادم صوفيا ويعالجها الذكاء الاصطناعي السحابي (xAI) للرد عليك. شارك فقط الملفات التي ترتاح لإرسالها.",
    continue: "متابعة",
    cancel: "ليس الآن",
  },
} as const;

export async function confirmAiUploadNotice(kind: AiUploadKind): Promise<boolean> {
  try {
    if ((await SecureStore.getItemAsync(KEYS[kind])) === "1") return true;
  } catch {
    // If storage is unavailable, show the notice again rather than skip it.
  }
  const t = appLocale().startsWith("ar") ? COPY.ar : COPY.en;
  const accepted = await new Promise<boolean>((resolve) => {
    Alert.alert(
      kind === "voice" ? t.voiceTitle : t.filesTitle,
      kind === "voice" ? t.voiceBody : t.filesBody,
      [
        { text: t.cancel, style: "cancel", onPress: () => resolve(false) },
        { text: t.continue, onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
  if (accepted) {
    try {
      await SecureStore.setItemAsync(KEYS[kind], "1");
    } catch {
      // Non-fatal.
    }
  }
  return accepted;
}
