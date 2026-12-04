import { describe, expect, it } from "vitest";
import { AGENT_STREAM_INCOMPLETE, consumeAgentSse } from "./agent-stream";

describe("agent SSE", () => {
  it("keeps a partial frame and ignores unreadable JSON", () => {
    const first = consumeAgentSse('event: delta\ndata: {"text":"Hello"}\n\nevent: delta\ndata: {"text":');
    expect(first.events).toEqual([{ kind: "delta", text: "Hello" }]);
    expect(first.rest.startsWith("event: delta")).toBe(true);
    const broken = consumeAgentSse("event: delta\ndata: not-json\n\n");
    expect(broken.events[0]).toMatchObject({ kind: "error" });
  });

  it("reads a finished answer and names a cut-off stream", () => {
    const done = consumeAgentSse('event: done\ndata: {"content":"All set.","toolCalls":[]}\n\n');
    expect(done.events).toEqual([{ kind: "done", content: "All set.", toolCalls: [], mode: undefined }]);
    expect(AGENT_STREAM_INCOMPLETE.length).toBeGreaterThan(20);
  });
});
