/**
 * Reactions, edits and polls for E2EE chats.
 *
 * Each one travels as an ordinary end-to-end encrypted chat message whose plaintext starts with a
 * PM1 prefix (the same pattern as PM1RPL:, PM1PRM:, PM1GRP:), so the server only ever sees
 * ciphertext. The thread folds these "overlay" messages onto the message they point at instead of
 * drawing them as bubbles.
 */

import { isBlockedEmoji, isSingleEmoji } from "./emoji-grapheme";
import { activityPreviewText, isActivityPlaintext } from "./chat-activity";

export const reactionPayloadPrefix = "PM1RXN:";
export const editPayloadPrefix = "PM1EDT:";
export const pollPayloadPrefix = "PM1POL:";
export const votePayloadPrefix = "PM1VOT:";

/** The quick bar, in the order WhatsApp, Telegram and iMessage users expect. */
export const quickReactions = ["❤️", "👍", "😂", "😮", "😢", "🙏"] as const;
/** Own text messages can be edited for 15 minutes after sending (WhatsApp's window). */
export const editWindowMs = 15 * 60 * 1000;
/** Small allowance for clock skew between devices when checking a received edit. */
const editSkewMs = 2 * 60 * 1000;
export const maxPollOptions = 10;
export const minPollOptions = 2;
export const maxPollQuestion = 300;
export const maxPollOption = 100;
export const maxEditBody = 4000;

export type ReactionPayload = { target: string; emoji: string };
export type EditPayload = { target: string; body: string };
export type PollPayload = { question: string; options: string[]; multi: boolean };
export type VotePayload = { poll: string; choices: number[] };

/** The minimal message shape the fold needs (LocalMessage satisfies it). */
export type FoldableMessage = {
  id: string;
  logicalMessageId?: string;
  senderUserId?: string;
  senderDeviceId: string;
  fromMe: boolean;
  plaintext: string;
  createdAt: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseJson(plaintext: string, prefix: string): Record<string, unknown> | null {
  if (!plaintext.startsWith(prefix)) return null;
  try {
    const value = JSON.parse(plaintext.slice(prefix.length)) as unknown;
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function validTarget(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 120;
}

/** Exactly one emoji (any sequence: a flag, a keycap, a skin-toned hand, a family); "" removes. */
export function cleanEmoji(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return "";
  return isSingleEmoji(trimmed) && !isBlockedEmoji(trimmed) ? trimmed : null;
}

export function encodeReaction(payload: ReactionPayload): string {
  const emoji = cleanEmoji(payload.emoji);
  if (!validTarget(payload.target) || emoji === null) throw new Error("Invalid reaction.");
  return reactionPayloadPrefix + JSON.stringify({ target: payload.target, emoji });
}

export function parseReaction(plaintext: string): ReactionPayload | null {
  const value = parseJson(plaintext, reactionPayloadPrefix);
  if (!value || !validTarget(value.target)) return null;
  const emoji = cleanEmoji(value.emoji);
  if (emoji === null) return null;
  return { target: value.target, emoji };
}

export function encodeEdit(payload: EditPayload): string {
  const body = payload.body.trim();
  if (!validTarget(payload.target) || !body || body.length > maxEditBody) throw new Error("Invalid edit.");
  return editPayloadPrefix + JSON.stringify({ target: payload.target, body });
}

export function parseEdit(plaintext: string): EditPayload | null {
  const value = parseJson(plaintext, editPayloadPrefix);
  if (!value || !validTarget(value.target) || typeof value.body !== "string") return null;
  const body = value.body.trim();
  if (!body || body.length > maxEditBody) return null;
  return { target: value.target, body };
}

/** Trims, drops blanks and duplicates (case-insensitively) and checks the limits. */
export function cleanPoll(input: { question: string; options: string[]; multi?: boolean }): PollPayload | null {
  const question = input.question.trim().slice(0, maxPollQuestion);
  const seen = new Set<string>();
  const options: string[] = [];
  for (const raw of input.options) {
    const option = raw.trim().slice(0, maxPollOption);
    const key = option.toLocaleLowerCase();
    if (!option || seen.has(key)) continue;
    seen.add(key);
    options.push(option);
  }
  if (!question || options.length < minPollOptions || options.length > maxPollOptions) return null;
  return { question, options, multi: Boolean(input.multi) };
}

export function encodePoll(input: { question: string; options: string[]; multi?: boolean }): string {
  const poll = cleanPoll(input);
  if (!poll) throw new Error("A poll needs a question and 2 to 10 different options.");
  return pollPayloadPrefix + JSON.stringify(poll);
}

export function parsePoll(plaintext: string): PollPayload | null {
  const value = parseJson(plaintext, pollPayloadPrefix);
  if (!value || typeof value.question !== "string" || !Array.isArray(value.options)) return null;
  if (!value.options.every((option) => typeof option === "string")) return null;
  return cleanPoll({ question: value.question, options: value.options as string[], multi: value.multi === true });
}

export function encodeVote(payload: VotePayload): string {
  if (!validTarget(payload.poll)) throw new Error("Invalid vote.");
  const choices = [...new Set(payload.choices)].filter((choice) => Number.isInteger(choice) && choice >= 0 && choice < maxPollOptions).sort((a, b) => a - b);
  return votePayloadPrefix + JSON.stringify({ poll: payload.poll, choices });
}

export function parseVote(plaintext: string): VotePayload | null {
  const value = parseJson(plaintext, votePayloadPrefix);
  if (!value || !validTarget(value.poll) || !Array.isArray(value.choices)) return null;
  const choices = value.choices.filter((choice): choice is number => typeof choice === "number" && Number.isInteger(choice) && choice >= 0 && choice < maxPollOptions);
  return { poll: value.poll, choices: [...new Set(choices)].sort((a, b) => a - b) };
}

export function isPollPlaintext(plaintext: string) {
  return plaintext.startsWith(pollPayloadPrefix);
}

/** Overlay messages change another message and are never drawn as their own bubble. */
export function isOverlayPlaintext(plaintext: string) {
  return plaintext.startsWith(reactionPayloadPrefix) || plaintext.startsWith(editPayloadPrefix) || plaintext.startsWith(votePayloadPrefix);
}

export function isExtrasPlaintext(plaintext: string) {
  return isOverlayPlaintext(plaintext) || isPollPlaintext(plaintext) || isActivityPlaintext(plaintext);
}

/** Inbox / notification preview for the new payloads; null for anything else. */
export function extrasPreviewText(plaintext: string): string | null {
  if (plaintext.startsWith(reactionPayloadPrefix)) {
    const reaction = parseReaction(plaintext);
    return reaction?.emoji ? "Reacted " + reaction.emoji : "Removed a reaction";
  }
  if (plaintext.startsWith(editPayloadPrefix)) {
    const edit = parseEdit(plaintext);
    return edit ? edit.body.slice(0, 280) : "Edited a message";
  }
  if (plaintext.startsWith(pollPayloadPrefix)) {
    const poll = parsePoll(plaintext);
    return poll ? "📊 " + poll.question.slice(0, 200) : "📊 Poll";
  }
  if (plaintext.startsWith(votePayloadPrefix)) return "Voted in a poll";
  const activity = activityPreviewText(plaintext);
  if (activity) return activity;
  return null;
}

/** What Sophia may read of these payloads (votes and reactions carry no words). */
export function extrasAssistantText(plaintext: string): string | null {
  if (plaintext.startsWith(reactionPayloadPrefix) || plaintext.startsWith(votePayloadPrefix)) return "";
  if (plaintext.startsWith(editPayloadPrefix)) return parseEdit(plaintext)?.body ?? "";
  if (plaintext.startsWith(pollPayloadPrefix)) {
    const poll = parsePoll(plaintext);
    return poll ? "Poll: " + poll.question + " (" + poll.options.join(" / ") + ")" : "";
  }
  const activity = activityPreviewText(plaintext);
  if (activity) return activity;
  return null;
}

/** The id other members know this message by: the shared logical id when there is one. */
export function messageKey(message: { id: string; logicalMessageId?: string }) {
  return message.logicalMessageId ?? message.id;
}

/** Who sent it, stable across that person's devices when the user id is known. */
export function actorKey(message: Pick<FoldableMessage, "fromMe" | "senderUserId" | "senderDeviceId">) {
  if (message.fromMe) return "me";
  return message.senderUserId ? "u:" + message.senderUserId : "d:" + message.senderDeviceId;
}

export type ReactionSummary = { emoji: string; count: number; mine: boolean; actors: string[] };
export type PollTally = { counts: number[]; mine: number[]; voters: number; voterChoices: Record<string, number[]> };
export type FoldedThread<T extends FoldableMessage> = {
  /** Messages to draw, with edits applied, in the original order. */
  visible: T[];
  reactions: Record<string, ReactionSummary[]>;
  /** Message key → when it was last edited. */
  edited: Record<string, string>;
  polls: Record<string, PollTally>;
  /** Message key → the emoji I currently have on it, if any. */
  myReaction: Record<string, string>;
};

/** Replace the words of a text (or reply) message, keeping any reply quotes. */
export function applyEditedBody(plaintext: string, body: string, replyPrefix = "PM1RPL:"): string | null {
  if (plaintext.startsWith(replyPrefix)) {
    try {
      const value = JSON.parse(plaintext.slice(replyPrefix.length)) as unknown;
      if (!isRecord(value)) return null;
      return replyPrefix + JSON.stringify({ ...value, body });
    } catch {
      return null;
    }
  }
  if (/^PM1[A-Z]+:/.test(plaintext)) return null;
  return body;
}

/** Text and text replies can be edited; media, polls, calls and system lines cannot. */
export function isEditablePlaintext(plaintext: string, replyPrefix = "PM1RPL:") {
  return plaintext.startsWith(replyPrefix) || !/^PM1[A-Z]+:/.test(plaintext);
}

export function canEdit(message: Pick<FoldableMessage, "fromMe" | "plaintext" | "createdAt">, now: Date, pending = false) {
  if (!message.fromMe || pending) return false;
  if (!isEditablePlaintext(message.plaintext)) return false;
  const age = now.getTime() - new Date(message.createdAt).getTime();
  return Number.isFinite(age) && age <= editWindowMs;
}

/**
 * Fold overlay messages (reactions, edits, votes) onto their targets.
 * Messages must be in chronological order; later events win.
 */
export function foldThread<T extends FoldableMessage>(messages: readonly T[]): FoldedThread<T> {
  const byKey = new Map<string, T>();
  for (const message of messages) {
    if (!isOverlayPlaintext(message.plaintext)) byKey.set(messageKey(message), message);
  }
  const reactionByActor = new Map<string, Map<string, string>>();
  const editByKey = new Map<string, { body: string; at: string }>();
  const votesByPoll = new Map<string, Map<string, number[]>>();

  for (const message of messages) {
    const text = message.plaintext;
    if (text.startsWith(reactionPayloadPrefix)) {
      const reaction = parseReaction(text);
      if (!reaction || !byKey.has(reaction.target)) continue;
      const actors = reactionByActor.get(reaction.target) ?? new Map<string, string>();
      if (reaction.emoji) actors.set(actorKey(message), reaction.emoji);
      else actors.delete(actorKey(message));
      reactionByActor.set(reaction.target, actors);
    } else if (text.startsWith(editPayloadPrefix)) {
      const edit = parseEdit(text);
      const original = edit ? byKey.get(edit.target) : undefined;
      if (!edit || !original) continue;
      if (actorKey(original) !== actorKey(message)) continue;
      if (!isEditablePlaintext(original.plaintext)) continue;
      const age = new Date(message.createdAt).getTime() - new Date(original.createdAt).getTime();
      if (!Number.isFinite(age) || age > editWindowMs + editSkewMs) continue;
      editByKey.set(edit.target, { body: edit.body, at: message.createdAt });
    } else if (text.startsWith(votePayloadPrefix)) {
      const vote = parseVote(text);
      const poll = vote ? byKey.get(vote.poll) : undefined;
      const parsedPoll = poll ? parsePoll(poll.plaintext) : null;
      if (!vote || !parsedPoll) continue;
      const choices = vote.choices.filter((choice) => choice < parsedPoll.options.length);
      const voters = votesByPoll.get(vote.poll) ?? new Map<string, number[]>();
      const kept = parsedPoll.multi ? choices : choices.slice(0, 1);
      if (kept.length) voters.set(actorKey(message), kept);
      else voters.delete(actorKey(message));
      votesByPoll.set(vote.poll, voters);
    }
  }

  const visible: T[] = [];
  const edited: Record<string, string> = {};
  for (const message of messages) {
    if (isOverlayPlaintext(message.plaintext)) continue;
    const edit = editByKey.get(messageKey(message));
    const body = edit ? applyEditedBody(message.plaintext, edit.body) : null;
    if (edit && body !== null) {
      edited[messageKey(message)] = edit.at;
      visible.push({ ...message, plaintext: body });
    } else {
      visible.push(message);
    }
  }

  const reactions: Record<string, ReactionSummary[]> = {};
  const myReaction: Record<string, string> = {};
  for (const [target, actors] of reactionByActor) {
    const grouped = new Map<string, ReactionSummary>();
    for (const [actor, emoji] of actors) {
      const entry = grouped.get(emoji) ?? { emoji, count: 0, mine: false, actors: [] };
      entry.count += 1;
      entry.actors.push(actor);
      if (actor === "me") {
        entry.mine = true;
        myReaction[target] = emoji;
      }
      grouped.set(emoji, entry);
    }
    const list = [...grouped.values()].sort((a, b) => b.count - a.count);
    if (list.length) reactions[target] = list;
  }

  const polls: Record<string, PollTally> = {};
  for (const message of visible) {
    const poll = parsePoll(message.plaintext);
    if (!poll) continue;
    const key = messageKey(message);
    const voters = votesByPoll.get(key) ?? new Map<string, number[]>();
    const counts = poll.options.map(() => 0);
    const voterChoices: Record<string, number[]> = {};
    for (const [actor, choices] of voters) {
      voterChoices[actor] = choices;
      for (const choice of choices) counts[choice] = (counts[choice] ?? 0) + 1;
    }
    polls[key] = { counts, mine: voters.get("me") ?? [], voters: voters.size, voterChoices };
  }

  return { visible, reactions, edited, polls, myReaction };
}

/** The emoji to send when tapping a reaction: tapping your current one removes it. */
export function nextReaction(current: string | undefined, tapped: string) {
  return current === tapped ? "" : tapped;
}

/** Choices after tapping an option: single-choice polls switch, multi-choice polls toggle. */
export function nextVote(poll: Pick<PollPayload, "multi" | "options">, mine: readonly number[], tapped: number): number[] {
  if (tapped < 0 || tapped >= poll.options.length) return [...mine];
  if (!poll.multi) return mine.length === 1 && mine[0] === tapped ? [] : [tapped];
  return mine.includes(tapped) ? mine.filter((choice) => choice !== tapped) : [...mine, tapped].sort((a, b) => a - b);
}
