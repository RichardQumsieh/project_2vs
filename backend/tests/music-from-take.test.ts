import test from "node:test";
import assert from "node:assert/strict";
import { composeFromTake, ELEVENLABS_MUSIC_UPLOAD_URL } from "../src/music-from-take.js";
import { ELEVENLABS_MUSIC_URL } from "../src/music-neural.js";

test("compose from take uploads a reference then posts a music_v2_5 plan", async () => {
  const calls: string[] = [];
  const audio = Uint8Array.from({ length: 80 }, (_, index) => index + 1);
  const result = await composeFromTake({
    bytes: Buffer.from(audio),
    filename: "take.m4a",
    mimeType: "audio/mp4",
    prompt: "Follow the hummed contour",
    key: "A minor",
    bpm: 84,
    notes: "keep it intimate",
    durationMs: 30000,
    apiKey: "el-key",
    fetchImpl: async (url, init) => {
      calls.push(String(url));
      if (String(url) === ELEVENLABS_MUSIC_UPLOAD_URL) {
        assert.equal(init.method, "POST");
        assert.equal(init.headers["xi-api-key"], "el-key");
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => new ArrayBuffer(0),
          json: async () => ({ song_id: "song-ref-1" }),
          text: async () => "",
        };
      }
      assert.equal(url, ELEVENLABS_MUSIC_URL);
      const body = JSON.parse(String(init.body)) as { model_id?: string; composition_plan?: { chunks?: Array<{ conditioning_ref?: { song_id?: string } }> } };
      assert.equal(body.model_id, "music_v2_5");
      assert.equal(body.composition_plan?.chunks?.[0]?.conditioning_ref?.song_id, "song-ref-1");
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => Uint8Array.from([1, 2, 3, 4]).buffer,
        json: async () => ({}),
        text: async () => "",
      };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.usedAudioReference, true);
  assert.equal(result.modelId, "music_v2_5");
  assert.deepEqual(calls, [ELEVENLABS_MUSIC_UPLOAD_URL, ELEVENLABS_MUSIC_URL]);
});
