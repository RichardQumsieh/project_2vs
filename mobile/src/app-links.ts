/**
 * Registry of apps Sophia can open on the phone, and the links that open them.
 * Pure (no React Native) so the URL building is unit-tested.
 *
 * Each request becomes an ordered list of candidate URLs: the app's own deep
 * link first, then a web URL that Android hands to the app when installed
 * (or the browser when not), then the Play Store page as a last resort.
 */

export type AppId =
  | "whatsapp" | "youtube" | "maps" | "phone" | "sms" | "email" | "calendar"
  | "camera" | "settings" | "spotify" | "x" | "instagram" | "browser" | "playstore";

export type AppRequest = {
  app: AppId;
  action?: string;
  query?: string;
  phone?: string;
  text?: string;
  to?: string;
  subject?: string;
  url?: string;
  mode?: "driving" | "walking" | "transit" | "bicycling";
};

export type AppEntry = {
  id: AppId;
  label: string;
  /** Android package, for Play Store fallback and package visibility. */
  androidPackage?: string;
  /** Opening this hands off a call: confirm first. */
  confirm?: (request: AppRequest) => boolean;
};

/** A composer prefilled with a recipient and text is one tap from sending: confirm first. */
function prefilledMessage(request: AppRequest) {
  return Boolean((request.phone || request.to) && (request.text || request.subject));
}

export const APP_REGISTRY: Record<AppId, AppEntry> = {
  whatsapp: { id: "whatsapp", label: "WhatsApp", androidPackage: "com.whatsapp", confirm: prefilledMessage },
  youtube: { id: "youtube", label: "YouTube", androidPackage: "com.google.android.youtube" },
  maps: { id: "maps", label: "Google Maps", androidPackage: "com.google.android.apps.maps" },
  phone: { id: "phone", label: "Phone", confirm: () => true },
  sms: { id: "sms", label: "Messages", confirm: prefilledMessage },
  email: { id: "email", label: "Email", confirm: prefilledMessage },
  calendar: { id: "calendar", label: "Calendar", androidPackage: "com.google.android.calendar" },
  camera: { id: "camera", label: "Camera" },
  settings: { id: "settings", label: "Settings" },
  spotify: { id: "spotify", label: "Spotify", androidPackage: "com.spotify.music" },
  x: { id: "x", label: "X", androidPackage: "com.twitter.android" },
  instagram: { id: "instagram", label: "Instagram", androidPackage: "com.instagram.android" },
  browser: { id: "browser", label: "Browser" },
  playstore: { id: "playstore", label: "Play Store", androidPackage: "com.android.vending" },
};

/** Packages the manifest must declare under <queries> (Android 11+ visibility). */
export const ANDROID_QUERY_PACKAGES = Object.values(APP_REGISTRY).map((entry) => entry.androidPackage).filter((value): value is string => Boolean(value));

/** Schemes the manifest must declare as VIEW intents under <queries>. */
export const ANDROID_QUERY_SCHEMES = ["https", "http", "tel", "sms", "smsto", "mailto", "geo", "google.navigation", "whatsapp", "vnd.youtube", "spotify", "twitter", "instagram", "market", "content"];

const enc = encodeURIComponent;

export function digitsOnly(phone: string | undefined) {
  return (phone ?? "").replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
}

export function safeWebUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

function handleOf(value: string | undefined) {
  const match = /^@?([A-Za-z0-9_.]{1,30})$/.exec((value ?? "").trim());
  return match ? match[1]! : null;
}

function youtubeId(value: string | undefined) {
  const text = (value ?? "").trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;
  const match = /(?:v=|youtu\.be\/|shorts\/)([A-Za-z0-9_-]{11})/.exec(text);
  return match ? match[1]! : null;
}

export type AppPlan = {
  entry: AppEntry;
  /** Try in order; first one the phone can open wins. */
  candidates: string[];
  /** Android intent action for apps without a URL (camera, settings). */
  intent?: string;
  /** Opened when nothing else works (the app isn't installed). */
  storeUrl?: string;
  /** Human description for the confirm card and the tool result. */
  describe: string;
  needsConfirm: boolean;
  error?: string;
};

/** Build the link plan for one open_app request. */
export function planAppLink(request: AppRequest): AppPlan {
  const entry = APP_REGISTRY[request.app];
  const store = entry.androidPackage ? `market://details?id=${entry.androidPackage}` : undefined;
  const base = { entry, storeUrl: store, needsConfirm: Boolean(entry.confirm?.(request)) };
  const query = request.query?.trim() ?? "";
  switch (request.app) {
    case "whatsapp": {
      const phone = digitsOnly(request.phone).replace(/^\+/, "");
      const text = request.text?.trim();
      const params = [phone ? `phone=${phone}` : "", text ? `text=${enc(text)}` : ""].filter(Boolean).join("&");
      return { ...base, candidates: [`whatsapp://send${params ? `?${params}` : ""}`, `https://wa.me/${phone}${text ? `?text=${enc(text)}` : ""}`], describe: phone ? `WhatsApp chat with +${phone}${text ? " with your message prefilled" : ""}` : "WhatsApp" };
    }
    case "youtube": {
      const id = youtubeId(request.url ?? query);
      if (id && request.action !== "search") return { ...base, candidates: [`vnd.youtube:${id}`, `https://www.youtube.com/watch?v=${id}`], describe: "the video on YouTube" };
      return { ...base, candidates: query ? [`https://www.youtube.com/results?search_query=${enc(query)}`] : ["vnd.youtube:", "https://www.youtube.com/"], describe: query ? `YouTube search for "${query}"` : "YouTube" };
    }
    case "maps": {
      if (!query) return { ...base, candidates: ["geo:0,0", "https://www.google.com/maps"], describe: "Google Maps" };
      if (request.action === "directions" || request.mode) {
        const mode = request.mode ?? "driving";
        const letter = { driving: "d", walking: "w", transit: "r", bicycling: "b" }[mode];
        return { ...base, candidates: [`google.navigation:q=${enc(query)}&mode=${letter}`, `https://www.google.com/maps/dir/?api=1&destination=${enc(query)}&travelmode=${mode}`], describe: `${mode} directions to ${query}` };
      }
      return { ...base, candidates: [`geo:0,0?q=${enc(query)}`, `https://www.google.com/maps/search/?api=1&query=${enc(query)}`], describe: `"${query}" on Google Maps` };
    }
    case "phone": {
      const phone = digitsOnly(request.phone ?? query);
      if (!phone) return { ...base, candidates: ["tel:"], describe: "the dialer", needsConfirm: false };
      return { ...base, candidates: [`tel:${phone}`], describe: `a call to ${phone}`, needsConfirm: true };
    }
    case "sms": {
      const phone = digitsOnly(request.phone ?? "");
      const body = request.text?.trim();
      return { ...base, candidates: [`sms:${phone}${body ? `?body=${enc(body)}` : ""}`], describe: phone ? `a text to ${phone}${body ? " with your message prefilled" : ""}` : "Messages" };
    }
    case "email": {
      const to = (request.to ?? "").replace(/[\s,;]+/g, ",").replace(/^,|,$/g, "");
      const params = [request.subject ? `subject=${enc(request.subject)}` : "", request.text ? `body=${enc(request.text)}` : ""].filter(Boolean).join("&");
      return { ...base, candidates: [`mailto:${enc(to).replace(/%2C/g, ",").replace(/%40/g, "@")}${params ? `?${params}` : ""}`], describe: to ? `an email to ${to} in your mail app` : "your mail app" };
    }
    case "calendar":
      return { ...base, candidates: [`content://com.android.calendar/time/${Date.now()}`, "https://calendar.google.com/"], describe: "your calendar" };
    case "camera":
      return { ...base, candidates: [], intent: "android.media.action.STILL_IMAGE_CAMERA", describe: "the camera" };
    case "settings":
      return { ...base, candidates: [], intent: "android.settings.SETTINGS", describe: "Settings" };
    case "spotify":
      return { ...base, candidates: query ? [`spotify:search:${enc(query)}`, `https://open.spotify.com/search/${enc(query)}`] : ["spotify:", "https://open.spotify.com/"], describe: query ? `"${query}" on Spotify` : "Spotify" };
    case "x": {
      const handle = request.action === "search" ? null : handleOf(query);
      if (handle) return { ...base, candidates: [`twitter://user?screen_name=${handle}`, `https://x.com/${handle}`], describe: `@${handle} on X` };
      return { ...base, candidates: query ? [`https://x.com/search?q=${enc(query)}&f=live`] : ["twitter://timeline", "https://x.com/home"], describe: query ? `X search for "${query}"` : "X" };
    }
    case "instagram": {
      const handle = handleOf(query);
      return { ...base, candidates: handle ? [`instagram://user?username=${handle}`, `https://www.instagram.com/${handle}/`] : ["instagram://app", "https://www.instagram.com/"], describe: handle ? `@${handle} on Instagram` : "Instagram" };
    }
    case "browser": {
      const url = safeWebUrl(request.url ?? query);
      if (!url) return { ...base, candidates: [], describe: "the browser", error: "That isn't a web link." };
      return { ...base, candidates: [url], describe: new URL(url).hostname };
    }
    case "playstore": {
      const id = /^[A-Za-z][\w]*(\.[\w]+)+$/.test(query) ? query : null;
      return {
        ...base,
        candidates: id ? [`market://details?id=${id}`, `https://play.google.com/store/apps/details?id=${id}`] : [`market://search?q=${enc(query)}`, `https://play.google.com/store/search?q=${enc(query)}&c=apps`],
        storeUrl: undefined,
        describe: id ? `${id} on the Play Store` : `"${query}" on the Play Store`,
      };
    }
  }
}

export type LinkingLike = {
  canOpenURL: (url: string) => Promise<boolean>;
  openURL: (url: string) => Promise<unknown>;
  sendIntent?: (action: string) => Promise<unknown>;
};

export type OpenOutcome = { ok: boolean; opened: string | null; via: "app" | "web" | "store" | "intent" | null; summary: string };

/** Try each candidate; fall back to the Play Store page; describe honestly what happened. */
export async function openPlan(plan: AppPlan, linking: LinkingLike): Promise<OpenOutcome> {
  if (plan.error) return { ok: false, opened: null, via: null, summary: plan.error };
  if (plan.intent && linking.sendIntent) {
    try {
      await linking.sendIntent(plan.intent);
      return { ok: true, opened: plan.intent, via: "intent", summary: `Opened ${plan.describe}` };
    } catch { /* fall through */ }
  }
  for (const [index, url] of plan.candidates.entries()) {
    const web = /^https?:/i.test(url);
    let can = false;
    try { can = await linking.canOpenURL(url); } catch { can = false; }
    // Web links can always be opened (browser), even when canOpenURL is unsure.
    if (!can && !web) continue;
    try {
      await linking.openURL(url);
      const via = web && index > 0 ? "web" : "app";
      return { ok: true, opened: url, via, summary: via === "web" && plan.entry.androidPackage ? `Opened ${plan.describe} (on the web: ${plan.entry.label} may not be installed)` : `Opened ${plan.describe}` };
    } catch { /* try next */ }
  }
  if (plan.storeUrl) {
    try {
      await linking.openURL(plan.storeUrl);
      return { ok: true, opened: plan.storeUrl, via: "store", summary: `${plan.entry.label} isn't installed, so I opened it in the Play Store` };
    } catch { /* nothing */ }
  }
  return { ok: false, opened: null, via: null, summary: `Couldn't open ${plan.entry.label} on this phone` };
}
