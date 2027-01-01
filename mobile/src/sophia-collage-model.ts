/**
 * Pure, React-Native-free helpers for the Sophia photo & video collage card
 * and the "Send to a chat…" picker modal.
 */

export type CollageRowSpec = {
  /** Indices into `collage.images` rendered in this row. */
  indices: number[];
  /** Relative flex weights for each tile in the row (same length as `indices`). */
  weights: number[];
  /** Row height in logical pixels. */
  height: number;
};

/**
 * Pure masonry / 3-up row planner for 0..9 images.
 * Produces balanced rows covering every index 0..n-1 with no single-tile orphans.
 */
export function collageRowsFor(count: number): CollageRowSpec[] {
  const n = Math.max(0, Math.min(9, Math.floor(count)));
  if (n === 0) return [];
  if (n === 1) return [{ indices: [0], weights: [1], height: 210 }];
  if (n === 2) return [{ indices: [0, 1], weights: [1, 1], height: 158 }];
  if (n === 3) return [{ indices: [0, 1, 2], weights: [1, 1, 1], height: 120 }];
  if (n === 4) {
    return [
      { indices: [0, 1], weights: [1.25, 1], height: 142 },
      { indices: [2, 3], weights: [1, 1.25], height: 142 },
    ];
  }
  if (n === 5) {
    return [
      { indices: [0, 1], weights: [1.3, 1], height: 146 },
      { indices: [2, 3, 4], weights: [1, 1, 1], height: 108 },
    ];
  }
  if (n === 6) {
    return [
      { indices: [0, 1, 2], weights: [1, 1, 1], height: 118 },
      { indices: [3, 4, 5], weights: [1, 1, 1], height: 118 },
    ];
  }
  if (n === 7) {
    return [
      { indices: [0, 1], weights: [1.35, 1], height: 146 },
      { indices: [2, 3, 4], weights: [1, 1, 1], height: 106 },
      { indices: [5, 6], weights: [1, 1], height: 116 },
    ];
  }
  if (n === 8) {
    return [
      { indices: [0, 1], weights: [1.35, 1], height: 146 },
      { indices: [2, 3, 4], weights: [1, 1, 1], height: 104 },
      { indices: [5, 6, 7], weights: [1, 1, 1], height: 104 },
    ];
  }
  return [
    { indices: [0, 1, 2], weights: [1, 1, 1], height: 110 },
    { indices: [3, 4, 5], weights: [1, 1, 1], height: 110 },
    { indices: [6, 7, 8], weights: [1, 1, 1], height: 110 },
  ];
}

export function filterPickerChats<T extends { id: string }>(
  chats: readonly T[],
  query: string,
  labelOf: (item: T) => string,
  prioritizedId?: string | null,
): T[] {
  const q = query.trim().toLowerCase();
  const filtered = q ? chats.filter((c) => labelOf(c).toLowerCase().includes(q)) : [...chats];
  if (!prioritizedId) return filtered;
  return filtered.sort((a, b) => {
    if (a.id === prioritizedId && b.id !== prioritizedId) return -1;
    if (b.id === prioritizedId && a.id !== prioritizedId) return 1;
    return 0;
  });
}
