/**
 * What the 3D studio characters (Sophia, Oscar) can actually do, for the
 * "What I can do" showcase, the first-run intro and the empty-chat suggestions.
 *
 * Every entry maps to tools the agent really has (backend/src/sophia-tools.ts):
 * email (list/read/draft/send_email), calendar (list_events, find_free_time,
 * create_event), live search (search_web, search_x, fetch_url), music
 * (control_music), media (generate_image, generate_video), chats and calls
 * (send_message, draft_message, start_call), studio and themes (set_studio_scene,
 * apply_theme) and other apps (open_app). Nothing here promises more than that.
 */
import * as SecureStore from "expo-secure-store";
import type { ComponentProps } from "react";
import type { Ionicons } from "@expo/vector-icons";
import type { CopyKey } from "./i18n-en";

type IconName = ComponentProps<typeof Ionicons>["name"];

export type CapabilityId = "email" | "day" | "research" | "music" | "docs" | "media" | "messages" | "look" | "apps" | "booking" | "payments" | "money" | "documents" | "routines";

export type Capability = {
  id: CapabilityId;
  icon: IconName;
  title: CopyKey;
  body: CopyKey;
  prompt: CopyKey;
  /** Shown as a suggestion chip in the empty chat. */
  chip: boolean;
};

export const CAPABILITIES: readonly Capability[] = [
  { id: "email", icon: "mail-outline", title: "capabilities.email.title", body: "capabilities.email.body", prompt: "capabilities.email.prompt", chip: true },
  { id: "day", icon: "calendar-outline", title: "capabilities.day.title", body: "capabilities.day.body", prompt: "capabilities.day.prompt", chip: true },
  { id: "research", icon: "globe-outline", title: "capabilities.research.title", body: "capabilities.research.body", prompt: "capabilities.research.prompt", chip: true },
  { id: "music", icon: "musical-notes-outline", title: "capabilities.music.title", body: "capabilities.music.body", prompt: "capabilities.music.prompt", chip: true },
  { id: "docs", icon: "easel-outline", title: "capabilities.docs.title", body: "capabilities.docs.body", prompt: "capabilities.docs.prompt", chip: true },
  { id: "media", icon: "image-outline", title: "capabilities.media.title", body: "capabilities.media.body", prompt: "capabilities.media.prompt", chip: false },
  { id: "messages", icon: "chatbubble-ellipses-outline", title: "capabilities.messages.title", body: "capabilities.messages.body", prompt: "capabilities.messages.prompt", chip: false },
  { id: "look", icon: "color-palette-outline", title: "capabilities.look.title", body: "capabilities.look.body", prompt: "capabilities.look.prompt", chip: false },
  { id: "apps", icon: "apps-outline", title: "capabilities.apps.title", body: "capabilities.apps.body", prompt: "capabilities.apps.prompt", chip: false },
  { id: "booking", icon: "airplane-outline", title: "capabilities.booking.title", body: "capabilities.booking.body", prompt: "capabilities.booking.prompt", chip: false },
  { id: "payments", icon: "shield-checkmark-outline", title: "capabilities.payments.title", body: "capabilities.payments.body", prompt: "capabilities.payments.prompt", chip: false },
  { id: "money", icon: "wallet-outline", title: "capabilities.money.title", body: "capabilities.money.body", prompt: "capabilities.money.prompt", chip: false },
  { id: "documents", icon: "document-text-outline", title: "capabilities.documents.title", body: "capabilities.documents.body", prompt: "capabilities.documents.prompt", chip: false },
  { id: "routines", icon: "repeat-outline", title: "capabilities.routines.title", body: "capabilities.routines.body", prompt: "capabilities.routines.prompt", chip: false },
];

export const CHIP_CAPABILITIES: readonly Capability[] = CAPABILITIES.filter((item) => item.chip);

/** Tool names each capability relies on; a test checks they all exist on the server. */
export const CAPABILITY_TOOLS: Record<CapabilityId, readonly string[]> = {
  email: ["list_emails", "read_email", "draft_email", "send_email"],
  day: ["list_events", "find_free_time", "create_event"],
  research: ["search_web", "search_x", "fetch_url"],
  music: ["control_music"],
  docs: ["create_presentation", "create_document"],
  media: ["generate_image", "generate_video"],
  messages: ["list_chats", "draft_message", "send_message", "start_call"],
  look: ["set_studio_scene", "apply_theme"],
  apps: ["open_app"],
  booking: ["search_booking_options"],
  payments: ["propose_payment"],
  money: ["money_overview", "check_bill_reminders"],
  documents: ["analyze_document", "ask_document", "fill_pdf_form"],
  routines: ["remember", "create_routine", "list_routines", "manage_routine"],
};

const INTRO_KEY = "sophia_character_capabilities_intro_v1";

/** True when the first-run intro has not been dismissed on this phone yet. */
export async function shouldShowCapabilityIntro(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(INTRO_KEY)) !== "seen";
  } catch {
    return false;
  }
}

export async function markCapabilityIntroSeen(): Promise<void> {
  try {
    await SecureStore.setItemAsync(INTRO_KEY, "seen");
  } catch {
    // Not saved: the intro may show again next time, which is harmless.
  }
}

/**
 * Puts an example prompt in the composer. An empty composer just takes the
 * example; if the person was already typing, the example is added after their
 * text so nothing they wrote is lost.
 */
export function composePromptDraft(current: string, prompt: string): string {
  const typed = current.trim();
  const example = prompt.trim();
  if (!typed) return example;
  if (typed.includes(example)) return current;
  return typed + "\n" + example;
}
