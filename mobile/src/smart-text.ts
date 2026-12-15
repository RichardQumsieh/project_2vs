/**
 * Smart text: finds links and @mentions in plain text so chat bubbles (and Glows) can make them tappable,
 * and helps composers open a mention list when someone types "@". Pure and dependency-free (no URL class,
 * which Hermes only partly implements), so it is unit tested and shared.
 */

export type SmartPart =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; url: string }
  | { kind: "mention"; text: string; username: string };

export type FoundLink = { start: number; end: number; text: string; url: string };

/**
 * Domain endings we turn into links when typed without https:// or www. Endings that are also common file
 * extensions (md, py, sh, rs, zip, mov…) or everyday words (is, in, it, so, live, today…) are left out so "readme.md",
 * "app.py" or "done.So" stay plain text. Those domains still link with https:// or www. in front.
 */
const BARE_TLDS = new Set((
  "com org net edu gov mil int info biz name pro mobi io co ai app dev me tv xyz online site tech store cloud shop blog news link club wiki " +
  "gg fm to ly ws cc vc " +
  "uk de fr es nl ca au nz jp cn br mx ru ch se fi dk ie il sa ae jo eg ps lb sy iq kw qa bh om ye ma dz tn sd tr ir " +
  "pk bd kr tw hk sg ph th vn za ng ke gh ar cl pe ve uy ec bo pt gr pl cz sk hu ro bg hr si ua kz eu asia lu li mt cy ee lt lv"
).split(" "));

const LINK_RE = /(?:https?:\/\/|www\.)[^\s<>"'\x60]+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?::\d{2,5})?(?:[/?#][^\s<>"'\x60]*)?/giu;
const WORDISH = /[\p{L}\p{N}_]/u;
const TRAILING = /[.,;:!?'"»”’…،؛؟]+$/u;

function trimLink(raw: string): string {
  let value = raw;
  for (let guard = 0; guard < 8; guard += 1) {
    const before = value;
    value = value.replace(TRAILING, "");
    for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]] as const) {
      if (value.endsWith(close) && value.split(open).length < value.split(close).length) value = value.slice(0, -1);
    }
    if (value === before) break;
  }
  return value;
}

function hostOf(rest: string): string {
  return rest.split(/[/?#]/)[0]!.replace(/:\d+$/, "");
}

/** An http(s) URL safe to open: no credentials, a real-looking host. Returns the URL or null. */
export function safeLinkUrl(value: string): string | null {
  const match = /^(https?):\/\/([^/?#\s]+)([^\s]*)$/i.exec(value.trim());
  if (!match) return null;
  const authority = match[2]!;
  if (authority.includes("@")) return null;
  const host = authority.replace(/:\d{1,5}$/, "");
  if (!/^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u.test(host) && host.toLowerCase() !== "localhost") return null;
  return match[1]!.toLowerCase() + "://" + authority + match[3]!;
}

/** Every link in the text: https://…, http://…, www.… and bare domains like example.com/path. */
export function findLinks(text: string): FoundLink[] {
  const links: FoundLink[] = [];
  for (const match of text.matchAll(LINK_RE)) {
    const start = match.index ?? 0;
    const previous = start > 0 ? text[start - 1]! : "";
    const raw = trimLink(match[0]);
    if (!raw) continue;
    const lower = raw.toLowerCase();
    let url: string | null = null;
    if (lower.startsWith("http://") || lower.startsWith("https://")) {
      if (previous && WORDISH.test(previous)) continue;
      url = safeLinkUrl(raw);
    } else {
      // Bare and www. links must start a word: not part of an email, a path or a longer token.
      if (previous && (WORDISH.test(previous) || /[@./\\:-]/.test(previous))) continue;
      const host = hostOf(raw);
      const labels = host.split(".");
      const tld = labels[labels.length - 1]!.toLowerCase();
      const isWww = lower.startsWith("www.");
      const typedTld = labels[labels.length - 1]!;
      if (!isWww && typedTld !== typedTld.toLowerCase()) continue; // "done.Com" is a missing space, not a site
      if (!BARE_TLDS.has(tld) && !(isWww && labels.length >= 3 && /^[a-z]{2,24}$/.test(tld))) continue;
      if (!/[a-z]/i.test(labels.slice(0, -1).join(""))) continue;
      const after = text[start + match[0].length] ?? "";
      if (raw === match[0] && after && WORDISH.test(after)) continue;
      url = safeLinkUrl("https://" + raw);
    }
    if (!url) continue;
    links.push({ start, end: start + raw.length, text: raw, url });
  }
  return links;
}

const MENTION_RE = /@([A-Za-z0-9_]{1,32})(?![A-Za-z0-9_])/g;

/** Splits text into plain runs, links and @mentions. With usernames, only those people count as mentions. */
export function smartParts(text: string, options: { usernames?: readonly string[] } = {}): SmartPart[] {
  if (!text) return [];
  const known = options.usernames ? new Set(options.usernames.map((name) => name.toLowerCase())) : null;
  const parts: SmartPart[] = [];
  const pushText = (value: string) => {
    if (!value) return;
    const last = parts[parts.length - 1];
    if (last?.kind === "text") last.text += value;
    else parts.push({ kind: "text", text: value });
  };
  const pushMentions = (value: string) => {
    let cursor = 0;
    if (value.includes("@")) {
      for (const match of value.matchAll(MENTION_RE)) {
        const index = match.index ?? 0;
        const previous = index > 0 ? value[index - 1]! : "";
        if (previous && (WORDISH.test(previous) || previous === "." || previous === "@")) continue;
        const username = match[1]!;
        if (known && !known.has(username.toLowerCase())) continue;
        pushText(value.slice(cursor, index));
        parts.push({ kind: "mention", text: match[0], username });
        cursor = index + match[0].length;
      }
    }
    pushText(value.slice(cursor));
  };
  let cursor = 0;
  for (const link of findLinks(text)) {
    pushMentions(text.slice(cursor, link.start));
    parts.push({ kind: "link", text: link.text, url: link.url });
    cursor = link.end;
  }
  pushMentions(text.slice(cursor));
  return parts;
}

export function hasSmartParts(text: string, options: { usernames?: readonly string[] } = {}): boolean {
  return smartParts(text, options).some((part) => part.kind !== "text");
}

/** The "@query" being typed just before the caret, if any. Letters in any script count, so Arabic names filter too. */
export function activeMention(text: string, caret: number): { start: number; query: string } | null {
  const end = Math.max(0, Math.min(text.length, caret));
  const before = text.slice(0, end);
  const match = /(?:^|[\s(\[{"'«])@([\p{L}\p{N}_.]{0,32})$/u.exec(before);
  if (!match) return null;
  const query = match[1] ?? "";
  return { start: end - query.length - 1, query };
}

export type MentionCandidate = { userId?: string; username: string; displayName?: string | null };

function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .trim();
}

/** Members to suggest for a mention query, best matches first (username prefix, then name word prefix, then contains). */
export function mentionCandidates<T extends MentionCandidate>(members: readonly T[], query: string, options: { selfUserId?: string | null; limit?: number } = {}): T[] {
  const needle = fold(query.replace(/^@/, ""));
  const seen = new Set<string>();
  const ranked: { member: T; score: number; order: number }[] = [];
  members.forEach((member, order) => {
    if (!member.username || (options.selfUserId && member.userId === options.selfUserId)) return;
    const key = member.username.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const username = fold(member.username);
    const name = fold(member.displayName ?? "");
    let score = -1;
    if (!needle) score = 3;
    else if (username.startsWith(needle)) score = 0;
    else if (name.startsWith(needle) || name.split(/\s+/).some((word) => word.startsWith(needle))) score = 1;
    else if (username.includes(needle) || name.includes(needle)) score = 2;
    if (score >= 0) ranked.push({ member, score, order });
  });
  ranked.sort((a, b) => a.score - b.score || a.order - b.order);
  return ranked.slice(0, options.limit ?? 6).map((item) => item.member);
}

/** Replaces the "@query" before the caret with "@username " and returns the new text and caret. */
export function insertMention(text: string, mention: { start: number }, caret: number, username: string): { text: string; caret: number } {
  const end = Math.max(mention.start, Math.min(text.length, caret));
  const after = text.slice(end).replace(/^[\p{L}\p{N}_.]+/u, "");
  const insert = "@" + username + " ";
  const rest = after.startsWith(" ") ? after.slice(1) : after;
  return { text: text.slice(0, mention.start) + insert + rest, caret: mention.start + insert.length };
}

/** Inserts text at a selection (replacing any selected range) and returns the new text and caret. */
export function insertAtSelection(text: string, selection: { start: number; end?: number }, insert: string): { text: string; caret: number } {
  const start = Math.max(0, Math.min(text.length, selection.start));
  const end = Math.max(start, Math.min(text.length, selection.end ?? start));
  return { text: text.slice(0, start) + insert + text.slice(end), caret: start + insert.length };
}

function isExtender(cp: number) {
  return cp === 0xfe0f || cp === 0xfe0e || cp === 0x200d || cp === 0x20e3 || (cp >= 0x1f3fb && cp <= 0x1f3ff) || (cp >= 0xe0020 && cp <= 0xe007f) || (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x064b && cp <= 0x065f);
}

/**
 * Where the character before the caret starts, treating a whole emoji sequence (ZWJ family, flag,
 * skin tone, keycap) as one character, so a delete key never leaves half an emoji behind.
 */
export function previousCharStart(text: string, caret: number): number {
  let index = Math.max(0, Math.min(text.length, caret));
  const back = () => {
    const low = text.charCodeAt(index - 1);
    const high = index >= 2 ? text.charCodeAt(index - 2) : 0;
    const width = low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff ? 2 : 1;
    return { cp: text.codePointAt(index - width) ?? 0, width };
  };
  if (index === 0) return 0;
  let step = back();
  // Trailing modifiers belong to the character before them.
  while (index > 0 && isExtender(step.cp) && step.cp !== 0x200d) {
    index -= step.width;
    if (index === 0) return 0;
    step = back();
  }
  index -= step.width;
  const isRegional = (cp: number) => cp >= 0x1f1e6 && cp <= 0x1f1ff;
  if (isRegional(step.cp)) {
    // Flags are pairs: count the run of regional indicators before this one.
    let run = 0;
    let probe = index;
    while (probe >= 2 && isRegional(text.codePointAt(probe - 2) ?? 0)) { run += 1; probe -= 2; }
    if (run % 2 === 1) index -= 2;
    return index;
  }
  // Joined by a ZWJ? Keep walking back through the sequence.
  while (index > 0) {
    const save = index;
    let prev = back();
    if (prev.cp !== 0x200d) break;
    index -= prev.width;
    if (index === 0) return 0;
    prev = back();
    while (index > 0 && isExtender(prev.cp) && prev.cp !== 0x200d) {
      index -= prev.width;
      if (index === 0) return 0;
      prev = back();
    }
    index -= prev.width;
    if (index < 0) { index = save; break; }
  }
  return index;
}

/** Deletes the character (or whole emoji) before the caret. */
export function deleteBeforeCaret(text: string, selection: { start: number; end?: number }): { text: string; caret: number } {
  const start = Math.max(0, Math.min(text.length, selection.start));
  const end = Math.max(start, Math.min(text.length, selection.end ?? start));
  if (end > start) return { text: text.slice(0, start) + text.slice(end), caret: start };
  const from = previousCharStart(text, start);
  return { text: text.slice(0, from) + text.slice(start), caret: from };
}
