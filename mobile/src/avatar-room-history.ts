/** Most recent lines kept in the studio chat. */
export const MAX_LINES = 40;
import { figuresOf } from "./sophia-figures";
import type { SophiaFigure } from "./sophia-figures";
import type { CharacterId } from "./avatar-characters";
import { connectionOf, type ConnectionPromptData } from "./connection-card-model";
import { crisisOf, type CrisisCardData } from "./crisis-card-model";

export type HistoryLine = { id: string; role: "user" | "sophia" | "event"; text: string; character?: CharacterId; ok?: boolean; figures?: SophiaFigure[]; crisis?: CrisisCardData; connection?: ConnectionPromptData };

export function historyToLines(messages: Array<{ seq: number; role: "user" | "sophia" | "tool"; text: string; ok?: boolean; figures?: unknown; character?: CharacterId; crisis?: unknown; connection?: unknown }>, conversationId?: string): HistoryLine[] {
  // Figures are stored on the plot_figure tool result, which sits just before the reply
  // that uses them. Carry them forward onto that reply so reopened chats show the figure.
  let pending: SophiaFigure[] = [];
  const out: HistoryLine[] = [];
  let lastSeq = 0;
  for (const message of messages) {
    lastSeq = message.seq;
    if (message.role === "tool") {
      for (const figure of figuresOf(message)) if (!pending.some((f) => f.id === figure.id)) pending.push(figure);
    }
    const own = message.role === "sophia" ? figuresOf(message) : [];
    const figures = message.role === "sophia" ? [...own, ...pending.filter((f) => !own.some((o) => o.id === f.id))] : [];
    if (message.role === "sophia") pending = [];
    const connection = message.role === "sophia" ? connectionOf(message.connection, conversationId) : null;
    if (!(message.text.trim() || figures.length > 0)) continue;
    out.push({
      id: "h-" + message.seq,
      role: message.role === "tool" ? "event" as const : message.role,
      text: message.text,
      ...(message.role === "sophia" ? { character: message.character === "oscar" ? "oscar" as const : "sophia" as const } : {}),
      ...(figures.length > 0 ? { figures } : {}),
      ...(message.role === "sophia" && crisisOf(message.crisis) ? { crisis: crisisOf(message.crisis)! } : {}),
      ...(connection ? { connection } : {}),
      ...(message.role === "tool" ? { ok: message.ok !== false } : {}),
    });
  }
  if (pending.length > 0) {
    out.push({ id: "h-" + lastSeq + "-figures", role: "sophia", text: "", figures: pending });
  }
  return out.slice(-MAX_LINES);
}
