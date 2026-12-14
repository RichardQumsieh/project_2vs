/**
 * Status line shared by web and mobile: presets, "clear after" choices and display helpers.
 * The server is the source of truth for expiry and privacy; these helpers only format
 * what it sends and hide a status that expired after it was fetched.
 */

export const STATUS_TEXT_MAX = 80;
export const BIO_MAX = 160;

export type ProfileStatus = { text: string; emoji: string | null; expiresAt: string | null };
export type StatusPrivacy = "everyone" | "contacts" | "nobody";
export type ClearAfter = "never" | "1h" | "4h" | "today" | "week";

export const CLEAR_AFTER: { id: ClearAfter; label: string }[] = [
  { id: "1h", label: "1 hour" },
  { id: "4h", label: "4 hours" },
  { id: "today", label: "Today" },
  { id: "week", label: "This week" },
  { id: "never", label: "Never" },
];

export const STATUS_PRIVACY_OPTIONS: { id: StatusPrivacy; label: string; detail: string }[] = [
  { id: "everyone", label: "Everyone", detail: "Anyone who finds you" },
  { id: "contacts", label: "Contacts", detail: "People you chat with" },
  { id: "nobody", label: "Nobody", detail: "Only you" },
];

export type StatusPreset = { emoji: string; text: string; clearAfter: ClearAfter };

export const STATUS_PRESETS: StatusPreset[] = [
  { emoji: "📅", text: "In a meeting", clearAfter: "1h" },
  { emoji: "🎧", text: "Focusing", clearAfter: "4h" },
  { emoji: "🚗", text: "Commuting", clearAfter: "1h" },
  { emoji: "🏡", text: "Working from home", clearAfter: "today" },
  { emoji: "🤒", text: "Out sick", clearAfter: "today" },
  { emoji: "🌴", text: "On vacation", clearAfter: "week" },
  { emoji: "🌙", text: "Do not disturb", clearAfter: "4h" },
  { emoji: "✨", text: "Available", clearAfter: "never" },
];

export const STATUS_EMOJI = [
  "😊", "💬", "📅", "🎧", "💻", "🚗", "✈️", "🏡", "🤒", "🌴", "🌙", "☕",
  "🍽️", "🏋️", "📚", "🎉", "🙏", "❤️", "🔥", "✨", "🎯", "🧠", "🎵", "🕌",
];

/** When a "clear after" choice ends, in the device's local time. Null = never. */
export function expiryFor(choice: ClearAfter, now: Date): Date | null {
  const at = new Date(now.getTime());
  switch (choice) {
    case "never":
      return null;
    case "1h":
      return new Date(now.getTime() + 60 * 60 * 1000);
    case "4h":
      return new Date(now.getTime() + 4 * 60 * 60 * 1000);
    case "today":
      at.setHours(23, 59, 59, 0);
      // Just before midnight "today" would be gone in seconds; give it the hour instead.
      return at.getTime() - now.getTime() < 15 * 60 * 1000 ? new Date(now.getTime() + 60 * 60 * 1000) : at;
    case "week": {
      // The end of Sunday. On a Sunday, the end of next Sunday.
      const day = at.getDay();
      const daysToSunday = day === 0 ? 7 : 7 - day;
      at.setDate(at.getDate() + daysToSunday);
      at.setHours(23, 59, 59, 0);
      return at;
    }
  }
}

/** A status the viewer should still see (hides one that expired since it was fetched). */
export function visibleStatus(status: ProfileStatus | null | undefined, now: Date = new Date()): ProfileStatus | null {
  if (!status) return null;
  const text = (status.text || "").trim();
  const emoji = status.emoji?.trim() || null;
  if (!text && !emoji) return null;
  if (status.expiresAt) {
    const at = new Date(status.expiresAt).getTime();
    if (!Number.isFinite(at) || at <= now.getTime()) return null;
  }
  return { text, emoji, expiresAt: status.expiresAt ?? null };
}

/** Cuts on whole characters (never through an emoji) and adds an ellipsis. */
export function truncateStatus(text: string, max: number): string {
  const chars = Array.from(text.trim());
  if (chars.length <= max) return chars.join("");
  return chars.slice(0, Math.max(1, max - 1)).join("").trimEnd() + "…";
}

/** "🌴 On vacation", "🌴" or "On vacation". Empty when there is nothing to show. */
export function statusLabel(status: ProfileStatus | null | undefined, options: { max?: number; now?: Date } = {}): string {
  const visible = visibleStatus(status, options.now);
  if (!visible) return "";
  const text = options.max ? truncateStatus(visible.text, options.max) : visible.text;
  return [visible.emoji, text].filter(Boolean).join(" ");
}

/** "Clears in 45 min", "Clears at 6:00 PM", "Clears Sunday". Empty for a status that never clears. */
export function expiryLabel(expiresAt: string | null | undefined, now: Date = new Date(), locale?: string): string {
  if (!expiresAt) return "";
  const at = new Date(expiresAt);
  const ms = at.getTime() - now.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return "";
  if (ms < 60 * 60 * 1000) return "Clears in " + Math.max(1, Math.round(ms / 60000)) + " min";
  const sameDay = at.toDateString() === now.toDateString();
  if (sameDay) return "Clears at " + new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(at);
  if (ms < 7 * 24 * 60 * 60 * 1000) return "Clears " + new Intl.DateTimeFormat(locale, { weekday: "long" }).format(at);
  return "Clears " + new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(at);
}

/** The "clear after" choice that best matches an existing expiry, for editing. */
export function clearAfterFor(expiresAt: string | null | undefined, now: Date = new Date()): ClearAfter {
  if (!expiresAt) return "never";
  const ms = new Date(expiresAt).getTime() - now.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return "never";
  if (ms <= 61 * 60 * 1000) return "1h";
  if (ms <= 4 * 60 * 60 * 1000 + 60 * 1000) return "4h";
  const at = new Date(expiresAt);
  if (at.toDateString() === now.toDateString()) return "today";
  return "week";
}
