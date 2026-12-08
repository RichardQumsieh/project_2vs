import { describe, expect, it } from "vitest";
import { Box3, PerspectiveCamera, Vector3 } from "three";
import { avatarRoomFrame, fillCameraPose, FRAME_MARGIN } from "./avatar-framing";
import { loadAvatar } from "./avatar-test-harness";

// Real screens in dp: small phone, typical, tall 20:9, tablet portrait, tablet landscape.
const SCREENS = [
  { name: "small", w: 320, h: 568 },
  { name: "typical", w: 412, h: 915 },
  { name: "tall-20x9", w: 393, h: 873 },
  { name: "tablet", w: 800, h: 1280 },
  { name: "tablet-landscape", w: 1280, h: 800 },
];

describe("avatar fits every screen", () => {
  it("keeps her whole body (shipped GLB, skinned bounds) inside the frame with margins", async () => {
    const { model } = await loadAvatar();
    model.updateMatrixWorld(true);
    const box = new Box3().setFromObject(model, true);
    for (const screen of SCREENS) {
      const aspect = screen.w / screen.h;
      const frame = avatarRoomFrame({ screenHeight: screen.h, topBarBottom: 96, panelHeight: screen.h * 0.4 });
      const pose = fillCameraPose(aspect, frame);
      const camera = new PerspectiveCamera(pose.fov, aspect, 0.05, 50);
      camera.position.set(0, pose.cameraY, pose.distance);
      camera.lookAt(0, pose.cameraY, 0);
      camera.updateMatrixWorld(true);
      camera.updateProjectionMatrix();
      const corners = [box.min.x, box.max.x].flatMap((x) => [box.min.y, box.max.y].flatMap((y) => [box.min.z, box.max.z].map((z) => new Vector3(x, y, z).project(camera))));
      const top = Math.min(...corners.map((c) => (1 - c.y) / 2));
      const bottom = Math.max(...corners.map((c) => (1 - c.y) / 2));
      const left = Math.min(...corners.map((c) => (c.x + 1) / 2));
      const right = Math.max(...corners.map((c) => (c.x + 1) / 2));
      const slack = (frame.bottom - frame.top) * FRAME_MARGIN * 0.5;
      expect(top, `${screen.name} head`).toBeGreaterThanOrEqual(frame.top + slack * 0.2);
      expect(bottom, `${screen.name} feet`).toBeLessThanOrEqual(frame.bottom - slack * 0.2);
      expect(left, `${screen.name} left`).toBeGreaterThan(0);
      expect(right, `${screen.name} right`).toBeLessThan(1);
      // And she is not a speck: at least ~70% of the frame band.
      expect(bottom - top, `${screen.name} size`).toBeGreaterThan((frame.bottom - frame.top) * 0.7);
    }
  }, 120000);
});
