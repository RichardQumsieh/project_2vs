/**
 * Draggable floating music player position math and persistence.
 * Snaps horizontally to the nearest screen edge (left or right) and saves the
 * normalized vertical ratio so the button stays where the user placed it.
 */
import { File, Paths } from "expo-file-system";

export type FloatingEdge = "left" | "right";

export type FloatingPlayerPosition = {
  side: FloatingEdge;
  /** Vertical position as a 0..1 ratio within the safe vertical band. */
  yRatio: number;
};

export const DEFAULT_FLOATING_POSITION: FloatingPlayerPosition = {
  side: "right",
  yRatio: 0.78,
};

export const FLOATING_BUTTON_SIZE = 54;
export const FLOATING_EDGE_MARGIN = 12;

export type FloatingBounds = {
  screenWidth: number;
  screenHeight: number;
  topInset: number;
  bottomInset: number;
  buttonSize?: number;
  margin?: number;
};

export function clampFloatingY(y: number, bounds: FloatingBounds): number {
  const size = bounds.buttonSize ?? FLOATING_BUTTON_SIZE;
  const margin = bounds.margin ?? FLOATING_EDGE_MARGIN;
  const minY = bounds.topInset + margin;
  const maxY = Math.max(minY, bounds.screenHeight - bounds.bottomInset - size - margin);
  if (!Number.isFinite(y)) return maxY;
  return Math.max(minY, Math.min(maxY, y));
}

export function computeFloatingCoords(
  pos: FloatingPlayerPosition,
  bounds: FloatingBounds,
): { x: number; y: number } {
  const size = bounds.buttonSize ?? FLOATING_BUTTON_SIZE;
  const margin = bounds.margin ?? FLOATING_EDGE_MARGIN;
  const minY = bounds.topInset + margin;
  const maxY = Math.max(minY, bounds.screenHeight - bounds.bottomInset - size - margin);
  const ratio = Number.isFinite(pos.yRatio) ? Math.max(0, Math.min(1, pos.yRatio)) : DEFAULT_FLOATING_POSITION.yRatio;
  const x = pos.side === "left" ? margin : Math.max(margin, bounds.screenWidth - size - margin);
  const y = minY + (maxY - minY) * ratio;
  return { x, y };
}

export function snapFloatingPosition(
  rawX: number,
  rawY: number,
  bounds: FloatingBounds,
): { position: FloatingPlayerPosition; x: number; y: number } {
  const size = bounds.buttonSize ?? FLOATING_BUTTON_SIZE;
  const margin = bounds.margin ?? FLOATING_EDGE_MARGIN;
  const centerX = rawX + size / 2;
  const side: FloatingEdge = centerX < bounds.screenWidth / 2 ? "left" : "right";
  const minY = bounds.topInset + margin;
  const maxY = Math.max(minY, bounds.screenHeight - bounds.bottomInset - size - margin);
  const clampedY = clampFloatingY(rawY, bounds);
  const span = maxY - minY;
  const yRatio = span > 0 ? Math.max(0, Math.min(1, (clampedY - minY) / span)) : DEFAULT_FLOATING_POSITION.yRatio;
  const position: FloatingPlayerPosition = { side, yRatio };
  const coords = computeFloatingCoords(position, bounds);
  return { position, ...coords };
}

let cached: FloatingPlayerPosition | null = null;

function storeFile(): File {
  return new File(Paths.document, "floating-player-pos.json");
}

export async function loadFloatingPlayerPosition(): Promise<FloatingPlayerPosition> {
  if (cached) return cached;
  try {
    const file = storeFile();
    if (!file.exists) {
      cached = DEFAULT_FLOATING_POSITION;
      return cached;
    }
    const parsed = JSON.parse(await file.text()) as Partial<FloatingPlayerPosition>;
    const side: FloatingEdge = parsed.side === "left" ? "left" : "right";
    const yRatio =
      typeof parsed.yRatio === "number" && Number.isFinite(parsed.yRatio)
        ? Math.max(0, Math.min(1, parsed.yRatio))
        : DEFAULT_FLOATING_POSITION.yRatio;
    cached = { side, yRatio };
    return cached;
  } catch {
    cached = DEFAULT_FLOATING_POSITION;
    return cached;
  }
}

export async function saveFloatingPlayerPosition(pos: FloatingPlayerPosition): Promise<void> {
  const safe: FloatingPlayerPosition = {
    side: pos.side === "left" ? "left" : "right",
    yRatio: Number.isFinite(pos.yRatio) ? Math.max(0, Math.min(1, pos.yRatio)) : DEFAULT_FLOATING_POSITION.yRatio,
  };
  cached = safe;
  try {
    const file = storeFile();
    if (!file.exists) file.create({ overwrite: true });
    file.write(JSON.stringify(safe));
  } catch {
    // Best-effort persistence
  }
}
