/** Most recent lines kept in the studio chat. */
export const MAX_LINES = 40;
import { figuresOf } from "./sophia-figures";
import type { SophiaFigure } from "./sophia-figures";

export type HistoryLine = { id: string; role: "user" | "sophia" | "event"; text: string; ok?: boolean; figures?: SophiaFigure[] };

export function historyToLines(messages: Array<{ seq: number; role: "user" | "sophia" | "tool"; text: string; ok?: boolean; figures?: unknown }>): HistoryLine[] {
  return messages
    .map((message) => ({ message, figures: message.role === "sophia" ? figuresOf(message) : [] }))
    .filter(({ message, figures }) => message.text.trim() || figures.length > 0)
    .map(({ message, figures }) => ({
      id: `h-${message.seq}`,
      role: message.role === "tool" ? "event" as const : message.role,
      text: message.text,
      ...(figures.length > 0 ? { figures } : {}),
      ...(message.role === "tool" ? { ok: message.ok !== false } : {}),
    }))
    .slice(-MAX_LINES);
}
