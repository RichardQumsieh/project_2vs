/** Text and state helpers for the inline Google / Outlook connection card. */
export type ConnectionProviderId = "google" | "microsoft";

export type ConnectionPromptData = {
  id: string;
  capability: "mail" | "calendar";
  reason: "not_connected" | "reconnect" | "unavailable";
  providers: Array<{ id: ConnectionProviderId; action: "connect" | "reconnect" }>;
  unavailable: ConnectionProviderId[];
  lang: "en" | "ar";
  state?: "active" | "continued" | "superseded";
  conversationId?: string;
};

export function connectionOf(value: unknown, conversationId?: string): ConnectionPromptData | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<ConnectionPromptData>;
  if (typeof v.id !== "string" || !v.id || (v.capability !== "mail" && v.capability !== "calendar") || !Array.isArray(v.providers)) return null;
  const providers = v.providers.filter((p) => p && (p.id === "google" || p.id === "microsoft") && (p.action === "connect" || p.action === "reconnect"));
  return {
    ...v,
    id: v.id,
    capability: v.capability,
    reason: v.reason === "reconnect" || v.reason === "unavailable" ? v.reason : "not_connected",
    providers,
    unavailable: Array.isArray(v.unavailable) ? v.unavailable.filter((p) => p === "google" || p === "microsoft") : [],
    lang: v.lang === "ar" ? "ar" : "en",
    ...(conversationId ? { conversationId } : {}),
  };
}

export const providerName = (id: ConnectionProviderId) => id === "google" ? "Google" : "Outlook";

export function connectionButtonLabel(option: ConnectionPromptData["providers"][number], lang: "en" | "ar"): string {
  const name = providerName(option.id);
  if (lang === "ar") return (option.action === "reconnect" ? "إعادة ربط " : "ربط ") + name;
  return (option.action === "reconnect" ? "Reconnect " : "Connect ") + name;
}

export function connectionCopy(lang: "en" | "ar") {
  return lang === "ar" ? {
    mailTitle: "ربط البريد الإلكتروني",
    calendarTitle: "ربط التقويم",
    reconnectTitle: "إعادة ربط الحساب",
    noCharge: "لم تُخصم أرصدة عن هذا الطلب.",
    connecting: "جارٍ فتح تسجيل الدخول…",
    continuing: "جارٍ متابعة طلبك…",
    continued: "تمت المتابعة بعد ربط الحساب.",
    superseded: "لم تتم متابعة هذا الطلب لأنك بدأت رسالة أحدث.",
    retry: "متابعة الطلب",
    unavailable: (id: ConnectionProviderId) => providerName(id) + " غير متاح على هذا الخادم حاليًا.",
    cancelled: (id: ConnectionProviderId) => "لم يكتمل ربط " + providerName(id) + ". لم تتم متابعة طلبك.",
    denied: (id: ConnectionProviderId) => "تم إلغاء تسجيل الدخول إلى " + providerName(id) + " أو رفضه. لم تتم متابعة طلبك.",
    expired: "انتهت جلسة تسجيل الدخول. حاول مرة أخرى.",
    failed: (id: ConnectionProviderId) => "تعذّر ربط " + providerName(id) + ". حاول مرة أخرى.",
    offline: "أنت غير متصل بالإنترنت. اتصل بالإنترنت ثم حاول مرة أخرى.",
    consent: "تم ربط الحساب، لكن الذكاء السحابي متوقف. فعّله ثم تابع طلبك.",
    closed: "تمت متابعة هذا الطلب من قبل أو حلّت رسالة أحدث محلّه.",
    resumeFailed: "تعذّرت متابعة الطلب الآن. حسابك متصل؛ حاول متابعة الطلب مرة أخرى.",
  } : {
    mailTitle: "Connect your email",
    calendarTitle: "Connect your calendar",
    reconnectTitle: "Reconnect your account",
    noCharge: "No credits were charged for this request.",
    connecting: "Opening sign-in…",
    continuing: "Continuing your request…",
    continued: "Continued after connecting your account.",
    superseded: "This request wasn't continued because you sent a newer message.",
    retry: "Continue request",
    unavailable: (id: ConnectionProviderId) => providerName(id) + " isn't available on this server right now.",
    cancelled: (id: ConnectionProviderId) => providerName(id) + " wasn't connected. Your request hasn't continued.",
    denied: (id: ConnectionProviderId) => providerName(id) + " sign-in was cancelled or denied. Your request hasn't continued.",
    expired: "The sign-in session expired. Try again.",
    failed: (id: ConnectionProviderId) => providerName(id) + " couldn't be connected. Try again.",
    offline: "You're offline. Connect to the internet and try again.",
    consent: "Your account is connected, but Cloud Sophia is off. Turn it on, then continue your request.",
    closed: "This request was already continued or replaced by a newer message.",
    resumeFailed: "Your request couldn't continue right now. Try continuing it again.",
  };
}

export type AuthResult =
  | { type: "success"; outcome: { provider: string | null; ok: boolean; reason: string | null } | null }
  | { type: "closed" };

/** Runs the same OAuth session as Settings > Connected apps. */
export async function connectAndResume(deps: {
  provider: ConnectionProviderId;
  lang: "en" | "ar";
  authorize: () => Promise<AuthResult>;
  resume: () => Promise<unknown>;
  alreadyConnected?: boolean;
}): Promise<{ ok: true } | { ok: false; message: string; retryResume?: boolean; closed?: boolean }> {
  const copy = connectionCopy(deps.lang);
  let authMessage = copy.cancelled(deps.provider);
  if (!deps.alreadyConnected) {
    let auth: AuthResult;
    try {
      auth = await deps.authorize();
    } catch {
      return { ok: false, message: copy.failed(deps.provider) };
    }
    if (auth.type === "success" && auth.outcome && (!auth.outcome.ok || (auth.outcome.provider && auth.outcome.provider !== deps.provider))) {
      const reason = auth.outcome.reason;
      const message = reason === "denied" ? copy.denied(deps.provider)
        : reason === "expired" ? copy.expired : copy.failed(deps.provider);
      return { ok: false, message };
    }
    if (auth.type === "success" && auth.outcome?.ok) authMessage = copy.failed(deps.provider);
  }
  try {
    // The server verifies the stored connection before rerunning anything.
    await deps.resume();
    return { ok: true };
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "connection_incomplete") return { ok: false, message: authMessage };
    if (code === "prompt_closed") return { ok: false, message: copy.closed, closed: true };
    if (code === "consent_required") return { ok: false, message: copy.consent, retryResume: true };
    if (code === "offline") return { ok: false, message: copy.offline, retryResume: true };
    if (code === "changed_chat") return { ok: false, message: "", retryResume: true };
    return { ok: false, message: copy.resumeFailed, retryResume: true };
  }
}
