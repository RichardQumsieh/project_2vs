/** Pure formatting for the Usage screen. Mirrors the shapes returned by GET /usage/me and GET /admin/usage. */

export type UsageTotals = { aiCalls: number; inputTokens: number; outputTokens: number; tokens: number; searches: number; uploads: number; uploadBytes: number; messages: number; mediaGenerations: number; estimatedCalls: number };
export type FeatureUsage = { feature: string; label: string; kind: string; calls: number; tokens: number; bytes: number };
export type DailyUsage = { day: string; tokens: number; calls: number };
export type UsageSummary = { asOf: string; today: UsageTotals; week: UsageTotals; month: UsageTotals; features: FeatureUsage[]; daily: DailyUsage[] };
export type MyUsage = UsageSummary & { userId: string; admin: boolean };
export type RankedUser = { userId: string; username: string | null; today: UsageTotals; month: UsageTotals; lastActiveDay: string | null };

/** 950 -> "950", 12_400 -> "12.4K", 3_200_000 -> "3.2M". */
export function compactNumber(value: number) {
  const n = Number.isFinite(value) && value > 0 ? value : 0;
  if (n < 1000) return String(Math.round(n));
  const units: [number, string][] = [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
  for (const [size, suffix] of units) {
    if (n >= size) {
      const scaled = n / size;
      return (scaled >= 100 ? Math.round(scaled).toString() : scaled.toFixed(1).replace(/\.0$/, "")) + suffix;
    }
  }
  return String(Math.round(n));
}

export function formatDataSize(bytes: number) {
  const n = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (n < 1024) return Math.round(n) + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return (value >= 100 ? Math.round(value).toString() : value.toFixed(1).replace(/\.0$/, "")) + " " + units[unit];
}

/** The amount a feature bar is sized by: tokens for AI, data for uploads, otherwise the count. */
export function featureAmount(feature: FeatureUsage) {
  if (feature.tokens > 0) return { value: feature.tokens, text: compactNumber(feature.tokens) + " tokens · " + compactNumber(feature.calls) + (feature.calls === 1 ? " call" : " calls") };
  if (feature.bytes > 0) return { value: feature.bytes, text: formatDataSize(feature.bytes) + " · " + compactNumber(feature.calls) + (feature.calls === 1 ? " file" : " files") };
  return { value: feature.calls, text: compactNumber(feature.calls) + (feature.kind === "message" ? " sent" : feature.kind === "search" ? (feature.calls === 1 ? " search" : " searches") : "") };
}

/** Bar widths (0..1) per feature, separately normalised per unit so tokens don't dwarf counts. */
export function featureBars(features: FeatureUsage[]) {
  const max: Record<string, number> = {};
  const unit = (f: FeatureUsage) => (f.tokens > 0 ? "tokens" : f.bytes > 0 ? "bytes" : "count");
  for (const f of features) max[unit(f)] = Math.max(max[unit(f)] ?? 0, featureAmount(f).value);
  return features.map((f) => {
    const top = max[unit(f)] ?? 0;
    const value = featureAmount(f).value;
    return { ...f, fraction: top > 0 ? Math.max(0.03, value / top) : 0, text: featureAmount(f).text };
  });
}

/** Heights (0..1) for the 30-day mini chart: tokens when there are any, otherwise calls. */
export function chartBars(daily: DailyUsage[]) {
  const useTokens = daily.some((d) => d.tokens > 0);
  const values = daily.map((d) => (useTokens ? d.tokens : d.calls));
  const top = Math.max(0, ...values);
  return { unit: useTokens ? "tokens" : "actions", bars: daily.map((d, i) => ({ day: d.day, value: values[i]!, height: top > 0 ? values[i]! / top : 0 })) };
}

/** "Dec 11" from 2026-12-11. */
export function shortDay(day: string) {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const [, m, d] = day.split("-").map(Number);
  return m && d ? months[m - 1] + " " + d : day;
}
