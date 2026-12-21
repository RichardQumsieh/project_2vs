/** Continuous rotary knob math. Vertical drag and circular touch, no springs. */

export function clampKnob(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function knobFromVerticalDrag(startValue: number, dy: number, min: number, max: number, pixelsForFull = 140): number {
  const span = max - min;
  return clampKnob(startValue - (dy / Math.max(40, pixelsForFull)) * span, min, max);
}

export function knobFromAngle(angleRad: number, min: number, max: number): number {
  const start = Math.PI * 0.75;
  const sweep = Math.PI * 1.5;
  let turned = angleRad - start;
  while (turned < 0) turned += Math.PI * 2;
  while (turned > Math.PI * 2) turned -= Math.PI * 2;
  const t = clampKnob(turned / sweep, 0, 1);
  return min + t * (max - min);
}

export function knobAngle(value: number, min: number, max: number): number {
  const t = (clampKnob(value, min, max) - min) / Math.max(0.0001, max - min);
  return Math.PI * 0.75 + t * Math.PI * 1.5;
}

export function knobArcPath(cx: number, cy: number, radius: number, value: number, min: number, max: number): string {
  const start = knobAngle(min, min, max);
  const end = knobAngle(value, min, max);
  const x1 = cx + Math.cos(start) * radius;
  const y1 = cy + Math.sin(start) * radius;
  const x2 = cx + Math.cos(end) * radius;
  const y2 = cy + Math.sin(end) * radius;
  const large = end - start > Math.PI ? 1 : 0;
  return `M ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2}`;
}
