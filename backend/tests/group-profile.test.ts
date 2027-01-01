import assert from "node:assert/strict";
import test from "node:test";
import {
  blockGroupSchema,
  groupImageIdFromUrl,
  groupImageUrl,
  normalizeDescription,
  planGroupProfileEdit,
  reportGroupSchema,
  updateGroupDetailsSchema,
  uploadGroupPhotoSchema,
} from "../src/group-profile.js";
import { createGroupSchema } from "../src/schemas.js";

const admin = "11111111-1111-4111-8111-111111111111";
const member = "22222222-2222-4222-8222-222222222222";
const stranger = "33333333-3333-4333-8333-333333333333";
const members = [
  { userId: admin, role: "ADMIN" as const },
  { userId: member, role: "MEMBER" as const },
];

test("only admins can change the group photo or description", () => {
  assert.deepEqual(planGroupProfileEdit(members, admin), { ok: true });
  const denied = planGroupProfileEdit(members, member);
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.equal(denied.status, 403);
  const missing = planGroupProfileEdit(members, stranger);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.status, 404);
});

test("descriptions are trimmed and blank ones become null", () => {
  assert.equal(normalizeDescription("  Family plans  "), "Family plans");
  assert.equal(normalizeDescription("   "), null);
  assert.equal(normalizeDescription(null), null);
  assert.equal(normalizeDescription(undefined), null);
});

test("group details updates accept a title, a description, or both", () => {
  assert.equal(updateGroupDetailsSchema.safeParse({ title: "Family" }).success, true);
  assert.equal(updateGroupDetailsSchema.safeParse({ description: "Weekend plans" }).success, true);
  assert.equal(updateGroupDetailsSchema.safeParse({ description: null }).success, true);
  assert.equal(updateGroupDetailsSchema.safeParse({ title: "Family", description: "" }).success, true);
  assert.equal(updateGroupDetailsSchema.safeParse({}).success, false);
  assert.equal(updateGroupDetailsSchema.safeParse({ title: "" }).success, false);
  assert.equal(updateGroupDetailsSchema.safeParse({ description: "x".repeat(501) }).success, false);
  assert.equal(updateGroupDetailsSchema.safeParse({ description: "ok", photoUrl: "x" }).success, false);
});

test("creating a group accepts an optional description", () => {
  assert.equal(createGroupSchema.safeParse({ memberUserIds: [member], title: "Family", description: "Us" }).success, true);
  assert.equal(createGroupSchema.safeParse({ memberUserIds: [member], title: "Family" }).success, true);
  assert.equal(createGroupSchema.safeParse({ memberUserIds: [member], description: "x".repeat(501) }).success, false);
});

test("group photo uploads only accept image types as base64", () => {
  const data = Buffer.from("hello world, this is an image").toString("base64");
  assert.equal(uploadGroupPhotoSchema.safeParse({ mime: "image/jpeg", data }).success, true);
  assert.equal(uploadGroupPhotoSchema.safeParse({ mime: "image/gif", data }).success, false);
  assert.equal(uploadGroupPhotoSchema.safeParse({ mime: "image/png", data: "not base64!" }).success, false);
});

test("group reports require a known reason", () => {
  assert.equal(reportGroupSchema.safeParse({ reason: "spam" }).success, true);
  assert.equal(reportGroupSchema.safeParse({ reason: "harassment", details: "Repeated insults" }).success, true);
  assert.equal(reportGroupSchema.safeParse({ reason: "inaccurate" }).success, false);
  assert.equal(reportGroupSchema.safeParse({}).success, false);
  assert.equal(blockGroupSchema.safeParse({ blocked: true }).success, true);
  assert.equal(blockGroupSchema.safeParse({ blocked: "yes" }).success, false);
});

test("group photo URLs round-trip to the image id", () => {
  const id = "44444444-4444-4444-8444-444444444444";
  const url = groupImageUrl("https://api.example.com/", id);
  assert.equal(url, "https://api.example.com/group-images/" + id);
  assert.equal(groupImageIdFromUrl(url), id);
  assert.equal(groupImageIdFromUrl("https://api.example.com/profile-images/" + id), null);
  assert.equal(groupImageIdFromUrl(null), null);
});
