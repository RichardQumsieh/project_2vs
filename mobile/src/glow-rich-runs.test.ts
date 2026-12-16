import { describe, expect, it } from "vitest";
import { richSegments, safeRichRuns } from "./glow-layout";

describe("captions starting with @", () => {
  it("keeps the text and never starts with a styled span", () => {
    const runs = safeRichRuns(richSegments("@sara happy birthday"));
    expect(runs[0]).toEqual({ kind: "text", text: "\u200B" });
    expect(runs.map((run) => run.text).join("").replace("\u200B", "")).toBe("@sara happy birthday");
    expect(runs.find((run) => run.kind === "mention")).toMatchObject({ username: "sara" });
  });
  it("leaves plain and mid-text mentions alone", () => {
    expect(safeRichRuns(richSegments("hi @sara"))[0]).toEqual({ kind: "text", text: "hi " });
    expect(safeRichRuns(richSegments("@ hello"))).toEqual([{ kind: "text", text: "@ hello" }]);
    expect(safeRichRuns(richSegments("@x"))).toEqual([{ kind: "text", text: "@x" }]);
    expect(safeRichRuns([])).toEqual([]);
  });
  it("handles a caption that starts with a link", () => {
    const runs = safeRichRuns(richSegments("youtube.com is fun"));
    expect(runs[0]!.kind).toBe("text");
    expect(runs[1]!.kind).toBe("link");
  });
});
