/** Pure roll-ups for the usage screens: today / 7 days / 30 days, per feature, a daily series and a user ranking. */

export type UsageRow = {
  userId: string;
  day: string;
  feature: string;
  kind: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCalls: number;
  bytes: number;
};

export type UsageTotals = {
  aiCalls: number;
  inputTokens: number;
  outputTokens: number;
  tokens: number;
  searches: number;
  uploads: number;
  uploadBytes: number;
  messages: number;
  mediaGenerations: number;
  estimatedCalls: number;
};

export type FeatureUsage = { feature: string; label: string; kind: string; calls: number; tokens: number; bytes: number };
export type DailyUsage = { day: string; tokens: number; calls: number };
export type UsageSummary = { today: UsageTotals; week: UsageTotals; month: UsageTotals; features: FeatureUsage[]; daily: DailyUsage[] };

const LABELS: Record<string, string> = {
  "ai:agent": "Sophia chat",
  "ai:studio": "Studio apps",
  "ai:studio-sketch": "Sketch to 3D",
  "ai:avatar": "Avatar",
  "ai:interview": "Getting to know you",
  "ai:theme": "Themes",
  "ai:living": "Living screens",
  "ai:deal-room": "Deal rooms",
  "ai:image": "Image generation",
  "ai:video": "Video generation",
  "search:web": "Web search",
  "search:news": "News search",
  "search:x": "X search",
  "upload:media": "Uploads",
  "message:sent": "Messages sent",
};

export function featureLabel(feature: string) {
  if (LABELS[feature]) return LABELS[feature]!;
  const tail = feature.split(":").pop() ?? feature;
  return tail.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export function emptyTotals(): UsageTotals {
  return { aiCalls: 0, inputTokens: 0, outputTokens: 0, tokens: 0, searches: 0, uploads: 0, uploadBytes: 0, messages: 0, mediaGenerations: 0, estimatedCalls: 0 };
}

export function addRow(totals: UsageTotals, row: UsageRow) {
  totals.inputTokens += row.inputTokens;
  totals.outputTokens += row.outputTokens;
  totals.tokens += row.inputTokens + row.outputTokens;
  totals.estimatedCalls += row.estimatedCalls;
  if (row.kind === "ai") totals.aiCalls += row.calls;
  else if (row.kind === "search") totals.searches += row.calls;
  else if (row.kind === "upload") { totals.uploads += row.calls; totals.uploadBytes += row.bytes; }
  else if (row.kind === "message") totals.messages += row.calls;
  else if (row.kind === "media") totals.mediaGenerations += row.calls;
  return totals;
}

/** The UTC day (YYYY-MM-DD) that is the given number of days before today. */
export function shiftDay(today: string, days: number) {
  const date = new Date(today + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

export function summarizeUsage(rows: UsageRow[], today: string, days = 30): UsageSummary {
  const weekStart = shiftDay(today, 6);
  const monthStart = shiftDay(today, days - 1);
  const summary: UsageSummary = { today: emptyTotals(), week: emptyTotals(), month: emptyTotals(), features: [], daily: [] };
  const features = new Map<string, FeatureUsage>();
  const daily = new Map<string, DailyUsage>();
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = shiftDay(today, i);
    daily.set(day, { day, tokens: 0, calls: 0 });
  }
  for (const row of rows) {
    if (row.day < monthStart || row.day > today) continue;
    addRow(summary.month, row);
    if (row.day >= weekStart) addRow(summary.week, row);
    if (row.day === today) addRow(summary.today, row);
    const feature = features.get(row.feature) ?? { feature: row.feature, label: featureLabel(row.feature), kind: row.kind, calls: 0, tokens: 0, bytes: 0 };
    feature.calls += row.calls;
    feature.tokens += row.inputTokens + row.outputTokens;
    feature.bytes += row.bytes;
    features.set(row.feature, feature);
    const bucket = daily.get(row.day);
    if (bucket) { bucket.tokens += row.inputTokens + row.outputTokens; bucket.calls += row.calls; }
  }
  summary.features = [...features.values()].sort((a, b) => b.tokens - a.tokens || b.calls - a.calls || b.bytes - a.bytes || a.feature.localeCompare(b.feature));
  summary.daily = [...daily.values()];
  return summary;
}

export type RankedUser = { userId: string; username: string | null; today: UsageTotals; month: UsageTotals; lastActiveDay: string | null };

/** Everyone with usage in the window, heaviest first (tokens, then AI calls, then uploads, then messages). */
export function rankUsers(rows: UsageRow[], usernames: Map<string, string>, today: string, days = 30): RankedUser[] {
  const monthStart = shiftDay(today, days - 1);
  const users = new Map<string, RankedUser>();
  for (const row of rows) {
    if (row.day < monthStart || row.day > today) continue;
    const user = users.get(row.userId) ?? { userId: row.userId, username: usernames.get(row.userId) ?? null, today: emptyTotals(), month: emptyTotals(), lastActiveDay: null };
    addRow(user.month, row);
    if (row.day === today) addRow(user.today, row);
    if (!user.lastActiveDay || row.day > user.lastActiveDay) user.lastActiveDay = row.day;
    users.set(row.userId, user);
  }
  return [...users.values()].sort((a, b) =>
    b.month.tokens - a.month.tokens || b.month.aiCalls - a.month.aiCalls || b.month.uploadBytes - a.month.uploadBytes || b.month.messages - a.month.messages || a.userId.localeCompare(b.userId));
}

/** SOPHIA_ADMIN_USER_IDS: comma or space separated user ids allowed to see everyone's usage. */
export function parseAdminIds(value: string | undefined | null) {
  return new Set(String(value ?? "").split(/[\s,]+/).map((id) => id.trim()).filter((id) => /^[A-Za-z0-9_-]{6,64}$/.test(id)));
}
