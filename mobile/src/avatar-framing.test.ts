import { describe, expect, it } from "vitest";
import { DEFAULT_FILL_FRAME, avatarRoomFrame, fillCameraPose, screenYForHeight } from "./avatar-framing";

describe("avatar framing", () => {
  it.each([9 / 19.5, 9 / 16, 360 / 640, 3 / 4])("keeps crown and waist inside the band at aspect %f", (aspect) => {
    const pose = fillCameraPose(aspect, DEFAULT_FILL_FRAME);
    const crown = screenYForHeight(1.8, pose);
    const waist = screenYForHeight(0.98, pose);
    expect(crown).toBeGreaterThanOrEqual(DEFAULT_FILL_FRAME.top - 0.001);
    expect(waist).toBeLessThanOrEqual(DEFAULT_FILL_FRAME.bottom + 0.001);
    expect(pose.visibleHeight * aspect).toBeGreaterThanOrEqual(1.049);
  });

  it("puts the face above a 46% panel on a 360dp phone", () => {
    const frame = avatarRoomFrame({ screenHeight: 740, topBarBottom: 24 + 56, panelHeight: 740 * 0.46 });
    const pose = fillCameraPose(360 / 740, frame);
    const chin = screenYForHeight(1.55, pose);
    expect(chin).toBeLessThan(1 - 0.46);
    expect(screenYForHeight(1.8, pose)).toBeGreaterThan(80 / 740);
  });
});
