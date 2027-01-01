import { parseChatPayload, systemMessageText, type SystemChatPayload } from "../../frontend/lib/chat-payload";

type SystemFields = Omit<SystemChatPayload, "type">;

/** Localized text for group system messages (English / Arabic). */
export function localizedSystemText(payload: SystemFields, locale: "en" | "ar"): string {
  if (locale !== "ar") return systemMessageText(payload);
  const actor = payload.actor?.trim() || "أحد الأعضاء";
  const target = payload.target?.trim() || "عضوًا";
  switch (payload.event) {
    case "created": return actor + " أنشأ هذه المجموعة";
    case "added": return actor + " أضاف " + target;
    case "removed": return actor + " أزال " + target;
    case "left": return "غادر " + actor + " المجموعة";
    case "photo_changed": return actor + " غيّر صورة المجموعة";
    case "photo_removed": return actor + " أزال صورة المجموعة";
    case "description_changed": return actor + " غيّر وصف المجموعة";
    case "promoted": return actor + " جعل " + target + " مشرفًا";
    case "demoted": return actor + " أزال " + target + " من المشرفين";
    default: {
      const title = payload.title?.trim();
      return title ? actor + " سمّى المجموعة «" + title + "»" : actor + " غيّر اسم المجموعة";
    }
  }
}

/** Text for a system message plaintext, localized. */
export function systemTextFromPlaintext(plaintext: string, locale: "en" | "ar"): string | null {
  const payload = parseChatPayload(plaintext);
  return payload.type === "system" ? localizedSystemText(payload, locale) : null;
}
