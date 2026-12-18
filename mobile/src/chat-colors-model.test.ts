import { describe, expect, it } from "vitest";
import {
  CHAT_COLOR_PRESETS,
  bubbleStyleRadius,
  parseChatColorConfig,
  readableTextOn,
} from "./chat-colors-model";

describe("chat-colors-model", () => {
  it("has 8 valid presets that round-trip through parseChatColorConfig", () => {
    expect(CHAT_COLOR_PRESETS).toHaveLength(8);
    for (const preset of CHAT_COLOR_PRESETS) {
      expect(parseChatColorConfig(JSON.stringify(preset.config))).toEqual(preset.config);
    }
  });

  it("computes legible foreground text on light and dark fills", () => {
    expect(readableTextOn("#FFFFFF")).toBe("#0E1117");
    expect(readableTextOn("#070914")).toBe("#FFFFFF");
    expect(readableTextOn("#6D55A5")).toBe("#FFFFFF");
  });

  it("maps bubble styles to distinct corner radii", () => {
    expect(bubbleStyleRadius("square")).toBe(10);
    expect(bubbleStyleRadius("rounded")).toBe(18);
    expect(bubbleStyleRadius("soft")).toBe(22);
    expect(bubbleStyleRadius("cloud")).toBe(26);
  });
});
