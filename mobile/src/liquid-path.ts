/**
 * Path for liquid filling a box from left to right: everything left of a vertical wavy edge.
 * `level` 0..1 is how far the liquid has risen across; `phase` animates the wave.
 */
export function liquidEdgePath(width: number, height: number, level: number, phase: number) {
  "worklet";
  const clamped = level < 0 ? 0 : level > 1 ? 1 : level;
  // Overshoot past the right edge at full so the last letter fills completely.
  const edge = clamped * (width + 24) - 12;
  // The wave calms as the word fills, like liquid settling.
  const amp = 4 + 7 * (1 - clamped);
  const steps = 18;
  let d = `M -2 -2 L ${(edge + amp * Math.sin(phase)).toFixed(2)} -2`;
  for (let i = 0; i <= steps; i += 1) {
    const y = (height * i) / steps;
    const x = edge + amp * Math.sin(phase + (i / steps) * Math.PI * 2.4) + amp * 0.35 * Math.sin(phase * 2 + i);
    d += ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  d += ` L ${(edge + amp * Math.sin(phase + Math.PI * 2.4)).toFixed(2)} ${(height + 2).toFixed(2)} L -2 ${(height + 2).toFixed(2)} Z`;
  return d;
}
