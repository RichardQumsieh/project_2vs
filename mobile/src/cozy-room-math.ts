/** Camera, quality, and room helpers for the live cozy rooms. No React Native. */

import type { RoomId } from "./music-model";

export const ROOM_PIXEL_RATIO_CAP = 1.5;

export function capPixelRatio(devicePixelRatio: number | undefined): number {
  const raw = typeof devicePixelRatio === "number" && Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1;
  return Math.min(Math.max(raw, 1), ROOM_PIXEL_RATIO_CAP);
}

export type OrbitState = {
  yaw: number;
  pitch: number;
  radius: number;
  targetYaw: number;
  targetPitch: number;
  targetRadius: number;
};

export function createOrbit(): OrbitState {
  return { yaw: 0.18, pitch: 0.18, radius: 4.4, targetYaw: 0.18, targetPitch: 0.18, targetRadius: 4.4 };
}

export function applyOrbitDrag(orbit: OrbitState, dx: number, dy: number, width: number, height: number) {
  orbit.targetYaw -= (dx / Math.max(1, width)) * 2.4;
  orbit.targetPitch = clamp(orbit.targetPitch + (dy / Math.max(1, height)) * 1.4, -0.12, 0.62);
}

export function applyOrbitZoom(orbit: OrbitState, scale: number) {
  orbit.targetRadius = clamp(orbit.targetRadius / Math.max(0.2, scale), 2.8, 6.4);
}

export function stepOrbit(orbit: OrbitState, dt: number, idleSeconds: number, reduceMotion: boolean) {
  const ease = 1 - Math.exp(-Math.max(0, dt) * 7.5);
  if (!reduceMotion) {
    const breath = Math.sin(idleSeconds * 0.55) * 0.012;
    orbit.targetYaw += Math.sin(idleSeconds * 0.11) * 0.0008;
    orbit.yaw += (orbit.targetYaw - orbit.yaw) * ease;
    orbit.pitch += (orbit.targetPitch + breath - orbit.pitch) * ease;
    orbit.radius += (orbit.targetRadius - orbit.radius) * ease;
  } else {
    orbit.yaw = orbit.targetYaw;
    orbit.pitch = orbit.targetPitch;
    orbit.radius = orbit.targetRadius;
  }
  return orbit;
}

export function orbitCamera(orbit: OrbitState, lookY = 1.12) {
  const cy = Math.cos(orbit.pitch);
  return {
    x: Math.sin(orbit.yaw) * orbit.radius * cy,
    y: lookY + Math.sin(orbit.pitch) * orbit.radius,
    z: Math.cos(orbit.yaw) * orbit.radius * cy,
    lookY,
  };
}

export function roomAmbience(room: RoomId): "rain" | "cafe" | "fireplace" | "wind" {
  if (room === "fireplace") return "fireplace";
  if (room === "lounge") return "cafe";
  if (room === "observatory") return "wind";
  return "rain";
}

export function shouldDrawFrame(now: number, last: number, paused: boolean, minDelta = 1000 / 40) {
  if (paused) return false;
  return now - last >= minDelta;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
