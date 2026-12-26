/** Pure queue progression helper for Blend Listen Together. */
export function nextBlendQueueIndex(
  currentIndex: number,
  queueLength: number,
  isHost: boolean,
): number | null {
  if (!isHost || queueLength <= 0) return null;
  const next = currentIndex + 1;
  return next < queueLength ? next : null;
}
