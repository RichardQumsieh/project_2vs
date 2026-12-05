/** Small colour helpers for React Native styles. Theme tokens are #RRGGBB. */

export function withAlpha(color: string, alpha: number): string {
  const amount = Math.max(0, Math.min(1, alpha));
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  const hex = short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : color;
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i.exec(hex);
  if (match) {
    const [r, g, b] = [match[1], match[2], match[3]].map((part) => Number.parseInt(part ?? "0", 16));
    return `rgba(${r}, ${g}, ${b}, ${Number(amount.toFixed(3))})`;
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(color);
  if (rgb) return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${Number(amount.toFixed(3))})`;
  return color;
}

/** True when the colour reads as dark (relative luminance under ~0.4). */
export function isDarkColor(color: string): boolean {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color);
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(color);
  const parts = match
    ? [match[1], match[2], match[3]].map((part) => Number.parseInt(part ?? "0", 16))
    : rgb
      ? [rgb[1], rgb[2], rgb[3]].map((part) => Number(part))
      : null;
  if (!parts) return false;
  const [r, g, b] = parts.map((value) => {
    const channel = (value ?? 0) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0) < 0.18;
}
