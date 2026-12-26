/**
 * Pure data & helper logic for the "Create from your voice" studio flow.
 */

export type VoiceStyleId = "pop" | "cinematic" | "rnb" | "acoustic" | "electronic" | "indie" | "lofi" | "worship" | "arabic_pop";

export type VoiceMoodId = "Uplifting" | "Intimate" | "Dramatic" | "Warm" | "Energetic" | "Dreamy";

export type AutotunePreset = {
  id: "natural" | "smooth" | "studio" | "hard";
  strength: number;
  labelEn: string;
  labelAr: string;
  percent: string;
};

export type VocalVoicePreset = {
  id: string;
  labelEn: string;
  labelAr: string;
  tagEn: string;
  tagAr: string;
};

export const VOICE_STYLES: ReadonlyArray<{ id: VoiceStyleId; labelEn: string; labelAr: string }> = [
  { id: "pop", labelEn: "Pop", labelAr: "بوب" },
  { id: "cinematic", labelEn: "Cinematic", labelAr: "سينمائي" },
  { id: "rnb", labelEn: "R&B", labelAr: "آر أند بي" },
  { id: "acoustic", labelEn: "Acoustic", labelAr: "أكوستيك" },
  { id: "electronic", labelEn: "Electronic", labelAr: "إلكتروني" },
  { id: "indie", labelEn: "Indie", labelAr: "إندي" },
  { id: "lofi", labelEn: "Lo-Fi", labelAr: "لو-فاي" },
  { id: "worship", labelEn: "Worship", labelAr: "ترانيم" },
  { id: "arabic_pop", labelEn: "Arabic Pop", labelAr: "بوب عربي" },
];

export const VOICE_MOODS: ReadonlyArray<{ id: VoiceMoodId; labelEn: string; labelAr: string }> = [
  { id: "Warm", labelEn: "Warm", labelAr: "دافئ" },
  { id: "Uplifting", labelEn: "Uplifting", labelAr: "مبهج" },
  { id: "Intimate", labelEn: "Intimate", labelAr: "حميم" },
  { id: "Dramatic", labelEn: "Dramatic", labelAr: "درامي" },
  { id: "Energetic", labelEn: "Energetic", labelAr: "حيوي" },
  { id: "Dreamy", labelEn: "Dreamy", labelAr: "حالم" },
];

export const VOCAL_VOICES: ReadonlyArray<VocalVoicePreset> = [
  { id: "keep", labelEn: "My Voice", labelAr: "صوتي", tagEn: "Autotuned", tagAr: "مضبوط الطبقة" },
  { id: "EXAVITQu4vr4xnSDxMaL", labelEn: "Aria", labelAr: "آريا", tagEn: "Warm Female", tagAr: "صوت نسائي دافئ" },
  { id: "XB0fDUnXU5powFXDhCwa", labelEn: "Celeste", labelAr: "سيليست", tagEn: "Soulful Alto", tagAr: "ألتو عميق" },
  { id: "JBFqnCBsd6RMkjVDRZzb", labelEn: "Julian", labelAr: "جوليان", tagEn: "Velvet Male", tagAr: "صوت رجالي ناعم" },
  { id: "TX3LPaxmHKxFdv7VOQHJ", labelEn: "Liam", labelAr: "ليام", tagEn: "Modern Tenor", tagAr: "تينور حديث" },
  { id: "onwK4e9ZLuTAKqWW03F9", labelEn: "Marcus", labelAr: "ماركوس", tagEn: "Deep Baritone", tagAr: "باريتون عميق" },
  { id: "instrumental", labelEn: "Instrumental", labelAr: "موسيقى فقط", tagEn: "No Vocals", tagAr: "بدون غناء" },
];

export const AUTOTUNE_PRESETS: ReadonlyArray<AutotunePreset> = [
  { id: "natural", strength: 0, labelEn: "Off", labelAr: "بدون", percent: "0%" },
  { id: "smooth", strength: 0.5, labelEn: "Smooth", labelAr: "ناعم", percent: "50%" },
  { id: "studio", strength: 0.85, labelEn: "Studio", labelAr: "استوديو", percent: "85%" },
  { id: "hard", strength: 1, labelEn: "Pop Lock", labelAr: "قوي", percent: "100%" },
];

export const VOICE_DURATIONS: ReadonlyArray<15000 | 30000 | 60000 | 90000> = [15000, 30000, 60000, 90000];

export const MIN_RECORD_MS = 2000;
export const MAX_RECORD_MS = 90000;

export function formatRecordTimer(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function validateTakeDuration(durationMs: number): "ok" | "too_short" | "too_long" {
  if (!Number.isFinite(durationMs) || durationMs < MIN_RECORD_MS) return "too_short";
  if (durationMs > MAX_RECORD_MS) return "too_long";
  return "ok";
}

/**
 * Maps live mic level (0..1) + recent history into a calm visual pitch-stability meter
 * (0..1 stability, register label) for real-time feedback while humming/singing.
 */
export function livePitchMeterReading(level: number, history: readonly number[]): {
  active: boolean;
  stability: number;
  register: "low" | "mid" | "high" | "quiet";
} {
  const clamped = Math.max(0, Math.min(1, level));
  if (clamped < 0.08) {
    return { active: false, stability: 0, register: "quiet" };
  }
  const recent = history.slice(-8);
  const mean = recent.length ? recent.reduce((sum, v) => sum + v, 0) / recent.length : clamped;
  const variance = recent.length
    ? recent.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / recent.length
    : 0;
  const stability = Math.max(0.15, Math.min(1, 1 - Math.sqrt(variance) * 2.4));
  const register = clamped > 0.65 ? "high" : clamped > 0.3 ? "mid" : "low";
  return { active: true, stability, register };
}

export function friendlyVoiceError(raw: unknown, lang: "en" | "ar"): string {
  const message = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : "";
  if (/mic/i.test(message)) {
    return lang === "ar"
      ? "اسمح بالوصول إلى الميكروفون من إعدادات الهاتف للتسجيل."
      : "Allow microphone access in your device settings to record your voice.";
  }
  if (/short|2 seconds/i.test(message)) {
    return lang === "ar"
      ? "التسجيل قصير جداً. دندن أو غنِّ لمدة ثانيتين على الأقل."
      : "Your take is too short. Hum or sing for at least 2 seconds.";
  }
  if (/silent|couldn't hear/i.test(message)) {
    return lang === "ar"
      ? "لم نسمع صوتاً واضحاً في التسجيل. اقترب من الميكروفون وجرّب مجدداً."
      : "We couldn't hear your voice clearly. Move closer to the mic and try again.";
  }
  if (/quota|credit|rate limit|429/i.test(message)) {
    return lang === "ar"
      ? "تم الوصول إلى حد خدمة الصوت السحابية حالياً. جرّب مرة أخرى بعد قليل."
      : "Studio AI credits or rate limit reached right now. Please try again shortly.";
  }
  if (/network|fetch|timeout|abort/i.test(message)) {
    return lang === "ar"
      ? "تعذّر الاتصال بالاستوديو السحابي. تحقّق من الإنترنت وجرّب مجدداً."
      : "Couldn't reach the studio server. Check your connection and try again.";
  }
  if (message.trim()) return message.trim().slice(0, 200);
  return lang === "ar"
    ? "تعذّر إنشاء الأغنية من صوتك الآن. حاول مرة أخرى."
    : "Couldn't generate the song right now. Please try again.";
}
