export type AgentToolCall = { id: string; name: string; arguments: unknown };

export type AgentSseEvent =
  | { kind: "delta"; text: string }
  | { kind: "done"; content: string | null; toolCalls: AgentToolCall[]; mode?: string }
  | { kind: "error"; error: string };

export function consumeAgentSse(buffer: string): { events: AgentSseEvent[]; rest: string } {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  const events: AgentSseEvent[] = [];
  for (const part of parts) {
    const lines = part.split("\n");
    const event = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
    const data = lines.find((line) => line.startsWith("data:"))?.slice(5).trim();
    if (!data) continue;
    let json: {
      text?: string;
      content?: string | null;
      toolCalls?: AgentToolCall[];
      error?: string;
      mode?: string;
    };
    try {
      json = JSON.parse(data) as typeof json;
    } catch {
      events.push({ kind: "error", error: "Sophia sent a reply this app could not read. Try again." });
      continue;
    }
    if (event === "delta" && json.text) events.push({ kind: "delta", text: json.text });
    if (event === "error") events.push({ kind: "error", error: json.error || "Sophia could not answer." });
    if (event === "done") {
      events.push({
        kind: "done",
        content: json.content ?? null,
        toolCalls: json.toolCalls ?? [],
        mode: json.mode,
      });
    }
  }
  return { events, rest };
}

export const AGENT_STREAM_INCOMPLETE = "Sophia’s answer was cut off before it finished. Try again.";
export const AGENT_MOCK_NOTICE = "Sophia has no model key on this server, so answers stay on a small local fallback. Set SOPHIA_MODEL_API_KEY and restart the API. An empty SOPHIA_MODEL_BASE_URL uses https://api.x.ai/v1, and SOPHIA_MODEL_NAME defaults to grok-4.7.";
