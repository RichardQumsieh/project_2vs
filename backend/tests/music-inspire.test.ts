import test from "node:test";
import assert from "node:assert/strict";
import { inferInspiredDraft, inspireFromReference } from "../src/music-inspire.js";

test("inspired drafts stay style-only and never copy a title as lyrics", async () => {
  const local = inferInspiredDraft("Oppenheimer Soundtrack", "MovieScore");
  assert.equal(local.genre, "cinematic");
  assert.match(local.idea, /style-inspired only/i);
  assert.doesNotMatch(local.idea, /\[Verse\]|\[Chorus\]/);
  const modeled = await inspireFromReference({ title: "Night piano ballad", channel: "Room" }, async () => JSON.stringify({
    idea: "Original warm piano nocturne with brushed drums",
    genre: "classical",
    mood: "Intimate",
    era: "Timeless",
    instrumental: true,
    bpm: "70",
  }));
  assert.equal(modeled.source, "model");
  assert.equal(modeled.genre, "classical");
});
