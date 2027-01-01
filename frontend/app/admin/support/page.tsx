"use client";

/**
 * /admin/support: private support inbox for admins (ADMIN_USER_IDS / SOPHIA_ADMIN_USER_IDS on the API).
 * Tickets are sorted by time left of the 72-hour reply window; overdue ones are red.
 * "AI draft reply" only fills the editor. Nothing is sent until the admin presses Send.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, api } from "@/lib/api";
import { resolveApiUrl } from "@/lib/api-url";
import { useI18n } from "@/lib/i18n/locale";

type Sla = { dueAt: string | null; remainingMs: number | null; overdue: boolean };
type Person = { id: string; username: string; displayName: string | null };
type TicketRow = {
  id: string;
  reference: string;
  type: string;
  category: string;
  status: "open" | "awaiting_user" | "resolved";
  language: string;
  user: Person;
  preview: string;
  createdAt: string;
  updatedAt: string;
  sla: Sla;
};
type Message = { id: string; authorRole: "user" | "admin"; body: string; hasScreenshot: boolean; createdAt: string };
type Detail = Omit<TicketRow, "user" | "preview"> & {
  sourceReportId: string | null;
  resolvedAt: string | null;
  context: { appVersion: string | null; appBuild: string | null; device: string | null; platform: string | null };
  user: Person & { email: string; joinedAt: string; lastActiveAt: string | null; ticketCount: number; tier: string | null; balanceCredits: number | null };
  messages: Message[];
};
type Faq = { version: number; categories: { id: string; title: string }[]; entries: { id: string; category: string; question: string; answer: string }[] };

const CATEGORIES = ["account", "billing", "creation", "voice", "translation", "routines", "daily_you", "privacy", "safety", "updates", "other"];

const copy = {
  en: {
    title: "Support inbox",
    subtitle: "Tickets from the app. Reply within 72 hours. Nothing is sent until you press Send.",
    signIn: "Sign in to open the support inbox.",
    notAdmin: "This page isn't available for your account.",
    loadFailed: "Couldn't load the inbox.",
    retry: "Try again",
    all: "All",
    open: "Waiting for reply",
    awaiting: "Waiting for user",
    resolved: "Resolved",
    overdueOnly: "Overdue only",
    allCategories: "All categories",
    allTypes: "All types",
    search: "Search reference, user or message",
    overdue: "Overdue",
    left: "{h} h left",
    leftMin: "{m} min left",
    overBy: "Overdue by {h} h",
    empty: "No tickets match these filters.",
    pick: "Choose a ticket to read it and reply.",
    reply: "Reply",
    placeholder: "Write your reply…",
    send: "Send",
    sendResolve: "Send & resolve",
    sending: "Sending…",
    draft: "AI draft reply",
    drafting: "Drafting…",
    draftNote: "Draft only. Review and edit it before you press Send.",
    canned: "Insert from FAQ",
    resolve: "Mark resolved",
    reopen: "Reopen",
    user: "User",
    email: "Email",
    joined: "Joined",
    lastActive: "Last active",
    tickets: "Tickets",
    plan: "Plan",
    credits: "Credits",
    app: "App",
    device: "Device",
    language: "Language",
    type: "Type",
    category: "Category",
    you: "Support",
    refresh: "Refresh",
    back: "Back to list",
    sent: "Reply sent.",
    overdueCount: "{n} overdue",
    faqFailed: "Couldn't load the FAQ.",
    screenshot: "Screenshot",
    linkedReport: "Linked report",
    types: { support: "Support", ai_report: "AI content report", user_report: "User report" } as Record<string, string>,
  },
  ar: {
    title: "صندوق الدعم",
    subtitle: "تذاكر من التطبيق. الرد خلال 72 ساعة. لا يُرسل شيء حتى تضغط «إرسال».",
    signIn: "سجّل الدخول لفتح صندوق الدعم.",
    notAdmin: "هذه الصفحة غير متاحة لحسابك.",
    loadFailed: "تعذّر تحميل الصندوق.",
    retry: "حاول مرة أخرى",
    all: "الكل",
    open: "بانتظار الرد",
    awaiting: "بانتظار المستخدم",
    resolved: "تم الحل",
    overdueOnly: "المتأخرة فقط",
    allCategories: "كل الفئات",
    allTypes: "كل الأنواع",
    search: "ابحث بالمرجع أو المستخدم أو الرسالة",
    overdue: "متأخرة",
    left: "متبقٍ {h} س",
    leftMin: "متبقٍ {m} د",
    overBy: "متأخرة منذ {h} س",
    empty: "لا توجد تذاكر مطابقة لهذه المرشحات.",
    pick: "اختر تذكرة لقراءتها والرد عليها.",
    reply: "الرد",
    placeholder: "اكتب ردك…",
    send: "إرسال",
    sendResolve: "إرسال وتحديد كمحلولة",
    sending: "جارٍ الإرسال…",
    draft: "مسودة رد بالذكاء الاصطناعي",
    drafting: "جارٍ إعداد المسودة…",
    draftNote: "مسودة فقط. راجعها وعدّلها قبل الضغط على «إرسال».",
    canned: "إدراج من الأسئلة الشائعة",
    resolve: "تحديد كمحلولة",
    reopen: "إعادة فتح",
    user: "المستخدم",
    email: "البريد الإلكتروني",
    joined: "تاريخ الانضمام",
    lastActive: "آخر نشاط",
    tickets: "التذاكر",
    plan: "الخطة",
    credits: "الرصيد",
    app: "التطبيق",
    device: "الجهاز",
    language: "اللغة",
    type: "النوع",
    category: "الفئة",
    you: "الدعم",
    refresh: "تحديث",
    back: "العودة إلى القائمة",
    sent: "تم إرسال الرد.",
    overdueCount: "{n} متأخرة",
    faqFailed: "تعذّر تحميل الأسئلة الشائعة.",
    screenshot: "لقطة الشاشة",
    linkedReport: "بلاغ مرتبط",
    types: { support: "دعم", ai_report: "بلاغ عن محتوى ذكاء اصطناعي", user_report: "بلاغ عن مستخدم" } as Record<string, string>,
  },
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(resolveApiUrl() + path, {
      ...init,
      cache: "no-store",
      credentials: "include",
      headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiError("Can't reach the Sophia server.", 0);
  }
  const text = await response.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!response.ok) {
    const message = data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string" ? (data as { error: string }).error : "Request failed (" + response.status + ")";
    throw new ApiError(message, response.status);
  }
  return data as T;
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function slaLabel(sla: Sla, c: (typeof copy)["en"]) {
  if (sla.remainingMs === null) return null;
  const hours = Math.floor(Math.abs(sla.remainingMs) / 3_600_000);
  if (sla.overdue) return c.overBy.replace("{h}", String(hours));
  if (sla.remainingMs < 3_600_000) return c.leftMin.replace("{m}", String(Math.max(1, Math.ceil(sla.remainingMs / 60_000))));
  return c.left.replace("{h}", String(hours));
}

function SlaBadge({ sla, status, c }: { sla: Sla; status: string; c: (typeof copy)["en"] }) {
  const label = slaLabel(sla, c);
  if (!label) {
    const text = status === "resolved" ? c.resolved : c.awaiting;
    return <span className="rounded-full bg-black/5 px-2 py-0.5 text-xs font-semibold text-neutral-600 dark:bg-white/10 dark:text-neutral-300">{text}</span>;
  }
  const urgent = !sla.overdue && (sla.remainingMs ?? 0) < 12 * 3_600_000;
  const tone = sla.overdue ? "bg-red-600 text-white" : urgent ? "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200" : "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200";
  return <span className={"rounded-full px-2 py-0.5 text-xs font-semibold " + tone}>{label}</span>;
}

function Shot({ id, label }: { id: string; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl: string | null = null;
    let alive = true;
    fetch(resolveApiUrl() + "/support/messages/" + encodeURIComponent(id) + "/screenshot", { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("screenshot");
        const blob = await response.blob();
        objectUrl = URL.createObjectURL(blob);
        if (alive) setUrl(objectUrl);
      })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [id]);
  if (failed) return <p className="text-xs text-red-600">{label}: ✕</p>;
  if (!url) return <div className="h-32 w-24 animate-pulse rounded-lg bg-black/5 dark:bg-white/10" />;
  return <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={label} className="max-h-72 rounded-lg border border-black/10 dark:border-white/10" /></a>;
}

export default function AdminSupportPage() {
  const { locale } = useI18n();
  const c = copy[locale === "ar" ? "ar" : "en"];
  const [access, setAccess] = useState<"checking" | "ok" | "signed-out" | "denied">("checking");
  const [rows, setRows] = useState<TicketRow[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [overdueCount, setOverdueCount] = useState(0);
  const [listError, setListError] = useState("");
  const [status, setStatus] = useState("all");
  const [category, setCategory] = useState("all");
  const [type, setType] = useState("all");
  const [overdue, setOverdue] = useState(false);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [drafted, setDrafted] = useState(false);
  const [faq, setFaq] = useState<Faq | null>(null);
  const [faqError, setFaqError] = useState("");
  const [faqOpen, setFaqOpen] = useState(false);
  const [categoryTitles, setCategoryTitles] = useState<Record<string, string>>({});

  useEffect(() => {
    api.me().then(async () => {
      const me = await call<{ admin: boolean }>("/admin/support/me");
      setAccess(me.admin ? "ok" : "denied");
    }).catch(() => setAccess("signed-out"));
  }, []);

  const loadList = useCallback(async () => {
    setListError("");
    const params = new URLSearchParams();
    if (status !== "all") params.set("status", status);
    if (category !== "all") params.set("category", category);
    if (type !== "all") params.set("type", type);
    if (overdue) params.set("overdue", "1");
    if (q.trim()) params.set("q", q.trim());
    try {
      const result = await call<{ tickets: TicketRow[]; counts: Record<string, number>; overdueCount: number }>("/admin/support/tickets?" + params.toString());
      setRows(result.tickets);
      setCounts(result.counts);
      setOverdueCount(result.overdueCount);
    } catch (error) {
      setListError(errorText(error, c.loadFailed));
    }
  }, [status, category, type, overdue, q, c.loadFailed]);

  useEffect(() => {
    if (access !== "ok") return;
    const timer = setTimeout(() => { void loadList(); }, 200);
    return () => clearTimeout(timer);
  }, [access, loadList]);

  useEffect(() => {
    if (access !== "ok") return;
    const timer = setInterval(() => { void loadList(); }, 60_000);
    return () => clearInterval(timer);
  }, [access, loadList]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailError("");
    try {
      const result = await call<{ ticket: Detail }>("/admin/support/tickets/" + encodeURIComponent(id));
      setDetail(result.ticket);
    } catch (error) {
      setDetail(null);
      setDetailError(errorText(error, c.loadFailed));
    }
  }, [c.loadFailed]);

  function selectTicket(id: string | null) {
    if (id === selected) return;
    setReply("");
    setActionError("");
    setNotice("");
    setDrafted(false);
    setFaqOpen(false);
    setFaq(null);
    setDetail(null);
    setDetailError("");
    setSelected(id);
  }

  useEffect(() => {
    if (!selected) return;
    const timer = setTimeout(() => { void loadDetail(selected); }, 0);
    return () => clearTimeout(timer);
  }, [selected, loadDetail]);

  useEffect(() => {
    if (access !== "ok") return;
    call<Faq>("/admin/support/faq?lang=" + (locale === "ar" ? "ar" : "en")).then((result) => {
      setCategoryTitles(Object.fromEntries(result.categories.map((item) => [item.id, item.title])));
    }).catch(() => undefined);
  }, [access, locale]);

  const categoryName = (id: string) => categoryTitles[id] ?? (id === "other" ? (locale === "ar" ? "شيء آخر" : "Something else") : id);
  const dateText = (iso: string | null) => iso ? new Date(iso).toLocaleString(locale === "ar" ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" }) : "—";

  async function send(resolve: boolean) {
    if (!detail || !reply.trim() || sending) return;
    setSending(true);
    setActionError("");
    setNotice("");
    try {
      const result = await call<{ ticket: Detail }>("/admin/support/tickets/" + encodeURIComponent(detail.id) + "/reply", { method: "POST", body: JSON.stringify({ message: reply.trim(), resolve }) });
      setDetail(result.ticket);
      setReply("");
      setDrafted(false);
      setNotice(c.sent);
      void loadList();
    } catch (error) {
      setActionError(errorText(error, c.loadFailed));
    } finally {
      setSending(false);
    }
  }

  async function setTicketStatus(action: "resolve" | "reopen") {
    if (!detail) return;
    setActionError("");
    try {
      const result = await call<{ ticket: Detail }>("/admin/support/tickets/" + encodeURIComponent(detail.id) + "/status", { method: "POST", body: JSON.stringify({ action }) });
      setDetail(result.ticket);
      void loadList();
    } catch (error) {
      setActionError(errorText(error, c.loadFailed));
    }
  }

  async function draft() {
    if (!detail || drafting) return;
    setDrafting(true);
    setActionError("");
    try {
      const result = await call<{ draft: string }>("/admin/support/tickets/" + encodeURIComponent(detail.id) + "/draft", { method: "POST", body: JSON.stringify({}) });
      setReply(result.draft);
      setDrafted(true);
    } catch (error) {
      setActionError(errorText(error, c.loadFailed));
    } finally {
      setDrafting(false);
    }
  }

  async function toggleFaq() {
    if (faqOpen) { setFaqOpen(false); return; }
    setFaqOpen(true);
    if (faq || !detail) return;
    setFaqError("");
    try {
      setFaq(await call<Faq>("/admin/support/faq?lang=" + (detail.language === "ar" ? "ar" : "en")));
    } catch (error) {
      setFaqError(errorText(error, c.faqFailed));
    }
  }

  const total = useMemo(() => Object.values(counts).reduce((sum, n) => sum + n, 0), [counts]);

  if (access !== "ok") {
    return <main className="mx-auto max-w-xl px-4 py-20 text-center">
      {access === "checking" ? <div className="mx-auto h-8 w-8 animate-pulse rounded-full bg-black/10 dark:bg-white/10" /> : <>
        <h1 className="text-xl font-semibold">{c.title}</h1>
        <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">{access === "signed-out" ? c.signIn : c.notAdmin}</p>
        {access === "signed-out" ? <a href="/login" className="mt-4 inline-block rounded-xl bg-neutral-900 px-4 py-2 text-sm font-semibold text-white dark:bg-white dark:text-neutral-900">{locale === "ar" ? "تسجيل الدخول" : "Log in"}</a> : null}
      </>}
    </main>;
  }

  const card = "rounded-2xl border border-black/10 bg-white/80 shadow-sm dark:border-white/10 dark:bg-white/5";
  const input = "rounded-xl border border-black/10 bg-white px-3 py-2 text-sm outline-none focus:border-neutral-400 dark:border-white/10 dark:bg-white/5";

  return <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{c.title}</h1>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-300">{c.subtitle}</p>
      </div>
      <div className="flex items-center gap-2 text-sm">
        {overdueCount > 0 ? <span className="rounded-full bg-red-600 px-2.5 py-1 text-xs font-semibold text-white">{c.overdueCount.replace("{n}", String(overdueCount))}</span> : null}
        <button type="button" onClick={() => { void loadList(); if (selected) void loadDetail(selected); }} className="rounded-xl border border-black/10 px-3 py-1.5 font-medium dark:border-white/10">{c.refresh}</button>
      </div>
    </header>

    <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <section className={card + " " + (selected ? "hidden lg:block" : "")}>
        <div className="flex flex-wrap gap-2 border-b border-black/5 p-3 dark:border-white/5">
          {([["all", c.all + " (" + total + ")"], ["open", c.open + " (" + (counts.open ?? 0) + ")"], ["awaiting_user", c.awaiting + " (" + (counts.awaiting_user ?? 0) + ")"], ["resolved", c.resolved + " (" + (counts.resolved ?? 0) + ")"]] as const).map(([id, label]) =>
            <button key={id} type="button" aria-pressed={status === id} onClick={() => setStatus(id)} className={"rounded-full px-3 py-1 text-xs font-semibold " + (status === id ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : "bg-black/5 dark:bg-white/10")}>{label}</button>)}
          <button type="button" aria-pressed={overdue} onClick={() => setOverdue((value) => !value)} className={"rounded-full px-3 py-1 text-xs font-semibold " + (overdue ? "bg-red-600 text-white" : "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300")}>{c.overdueOnly}</button>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-black/5 p-3 dark:border-white/5">
          <input value={q} onChange={(event) => setQ(event.target.value)} placeholder={c.search} aria-label={c.search} className={input + " min-w-0 flex-1"} />
          <select value={category} onChange={(event) => setCategory(event.target.value)} aria-label={c.category} className={input}>
            <option value="all">{c.allCategories}</option>
            {CATEGORIES.map((id) => <option key={id} value={id}>{categoryName(id)}</option>)}
          </select>
          <select value={type} onChange={(event) => setType(event.target.value)} aria-label={c.type} className={input}>
            <option value="all">{c.allTypes}</option>
            {Object.entries(c.types).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        {listError ? <div role="alert" className="m-3 rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{listError} <button type="button" className="font-semibold underline" onClick={() => { void loadList(); }}>{c.retry}</button></div> : null}
        {!rows && !listError ? <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse rounded-xl bg-black/5 dark:bg-white/10" />)}</div> : null}
        {rows && rows.length === 0 ? <p className="p-6 text-center text-sm text-neutral-500">{c.empty}</p> : null}
        <ul className="max-h-[70vh] divide-y divide-black/5 overflow-y-auto dark:divide-white/5">
          {(rows ?? []).map((row) => <li key={row.id}>
            <button type="button" onClick={() => selectTicket(row.id)} aria-current={selected === row.id} className={"block w-full px-4 py-3 text-start transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04] " + (selected === row.id ? "bg-black/[0.04] dark:bg-white/[0.06]" : "") + (row.sla.overdue ? " border-s-4 border-red-600" : "")}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-neutral-500">{row.reference} · {c.types[row.type] ?? row.type} · {categoryName(row.category)}</span>
                <SlaBadge sla={row.sla} status={row.status} c={c} />
              </div>
              <p className="mt-1 truncate text-sm font-medium">{row.preview}</p>
              <p className="mt-0.5 text-xs text-neutral-500">{row.user.displayName || "@" + row.user.username} · {dateText(row.updatedAt)}</p>
            </button>
          </li>)}
        </ul>
      </section>

      <section className={card + " " + (selected ? "" : "hidden lg:block")}>
        {!selected ? <p className="p-10 text-center text-sm text-neutral-500">{c.pick}</p> : null}
        {selected ? <div className="p-3 lg:hidden"><button type="button" onClick={() => selectTicket(null)} className="text-sm font-semibold">{locale === "ar" ? "→" : "←"} {c.back}</button></div> : null}
        {detailError ? <div role="alert" className="m-3 rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{detailError}</div> : null}
        {selected && !detail && !detailError ? <div className="m-4 h-40 animate-pulse rounded-xl bg-black/5 dark:bg-white/10" /> : null}
        {detail ? <div className="flex flex-col gap-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold">{detail.reference}</h2>
              <p className="text-xs text-neutral-500">{c.types[detail.type] ?? detail.type} · {categoryName(detail.category)} · {dateText(detail.createdAt)}</p>
            </div>
            <div className="flex items-center gap-2">
              <SlaBadge sla={detail.sla} status={detail.status} c={c} />
              {detail.status === "resolved"
                ? <button type="button" onClick={() => { void setTicketStatus("reopen"); }} className="rounded-xl border border-black/10 px-3 py-1.5 text-sm font-medium dark:border-white/10">{c.reopen}</button>
                : <button type="button" onClick={() => { void setTicketStatus("resolve"); }} className="rounded-xl border border-black/10 px-3 py-1.5 text-sm font-medium dark:border-white/10">{c.resolve}</button>}
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-black/[0.03] p-3 text-xs sm:grid-cols-3 dark:bg-white/[0.04]">
            <div><dt className="text-neutral-500">{c.user}</dt><dd className="font-medium">{detail.user.displayName || "—"} · @{detail.user.username}</dd><dd className="break-all text-neutral-500">{detail.user.id}</dd></div>
            <div><dt className="text-neutral-500">{c.email}</dt><dd className="break-all font-medium">{detail.user.email}</dd></div>
            <div><dt className="text-neutral-500">{c.plan} / {c.credits}</dt><dd className="font-medium">{detail.user.tier ?? "—"} / {detail.user.balanceCredits ?? "—"}</dd></div>
            <div><dt className="text-neutral-500">{c.joined}</dt><dd className="font-medium">{dateText(detail.user.joinedAt)}</dd></div>
            <div><dt className="text-neutral-500">{c.lastActive}</dt><dd className="font-medium">{dateText(detail.user.lastActiveAt)}</dd></div>
            <div><dt className="text-neutral-500">{c.tickets}</dt><dd className="font-medium">{detail.user.ticketCount}</dd></div>
            <div><dt className="text-neutral-500">{c.app}</dt><dd className="font-medium">{detail.context.appVersion ?? "—"}{detail.context.appBuild ? " (" + detail.context.appBuild + ")" : ""} · {detail.context.platform ?? "—"}</dd></div>
            <div><dt className="text-neutral-500">{c.device}</dt><dd className="font-medium">{detail.context.device ?? "—"}</dd></div>
            <div><dt className="text-neutral-500">{c.language}</dt><dd className="font-medium">{detail.language === "ar" ? "العربية" : "English"}</dd></div>
            {detail.sourceReportId ? <div><dt className="text-neutral-500">{c.linkedReport}</dt><dd className="break-all font-medium">{detail.sourceReportId}</dd></div> : null}
          </dl>

          <ol className="flex flex-col gap-3" dir={detail.language === "ar" ? "rtl" : "ltr"}>
            {detail.messages.map((message) => <li key={message.id} className={"max-w-[85%] rounded-2xl border px-3 py-2 " + (message.authorRole === "admin" ? "self-end border-emerald-200 bg-emerald-50 dark:border-emerald-500/20 dark:bg-emerald-500/10" : "self-start border-black/10 bg-white dark:border-white/10 dark:bg-white/5")}>
              <p className="text-[11px] font-semibold text-neutral-500">{message.authorRole === "admin" ? c.you : detail.user.displayName || "@" + detail.user.username} · {dateText(message.createdAt)}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6">{message.body}</p>
              {message.hasScreenshot ? <div className="mt-2"><Shot id={message.id} label={c.screenshot} /></div> : null}
            </li>)}
          </ol>

          <div className="rounded-2xl border border-black/10 p-3 dark:border-white/10">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">{c.reply}</span>
              <button type="button" onClick={() => { void draft(); }} disabled={drafting} className="rounded-xl border border-black/10 px-3 py-1.5 text-xs font-semibold disabled:opacity-50 dark:border-white/10">{drafting ? c.drafting : "✨ " + c.draft}</button>
              <button type="button" onClick={() => { void toggleFaq(); }} aria-expanded={faqOpen} className="rounded-xl border border-black/10 px-3 py-1.5 text-xs font-semibold dark:border-white/10">{c.canned}</button>
            </div>
            {drafted ? <p className="mb-2 rounded-lg bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">{c.draftNote}</p> : null}
            {faqOpen ? <div className="mb-2 max-h-64 overflow-y-auto rounded-xl bg-black/[0.03] p-2 dark:bg-white/[0.04]" dir={detail.language === "ar" ? "rtl" : "ltr"}>
              {faqError ? <p role="alert" className="p-2 text-xs text-red-600">{faqError}</p> : null}
              {!faq && !faqError ? <div className="h-10 animate-pulse rounded-lg bg-black/5 dark:bg-white/10" /> : null}
              {faq ? [...faq.entries].sort((a, b) => Number(b.category === detail.category) - Number(a.category === detail.category)).map((entry) =>
                <button key={entry.id} type="button" onClick={() => { setReply((current) => current.trim() ? current.trimEnd() + "\n\n" + entry.answer : entry.answer); setFaqOpen(false); }} className="block w-full rounded-lg px-2 py-1.5 text-start hover:bg-black/5 dark:hover:bg-white/10">
                  <span className="block text-xs font-semibold">{entry.question}</span>
                  <span className="block truncate text-xs text-neutral-500">{entry.answer}</span>
                </button>) : null}
            </div> : null}
            <textarea value={reply} onChange={(event) => { setReply(event.target.value); setNotice(""); }} rows={6} maxLength={4000} placeholder={c.placeholder} aria-label={c.reply} dir={detail.language === "ar" ? "rtl" : "ltr"} className={input + " w-full resize-y leading-6"} />
            {actionError ? <p role="alert" className="mt-2 text-sm text-red-600">{actionError}</p> : null}
            {notice ? <p className="mt-2 text-sm text-emerald-700 dark:text-emerald-300">{notice}</p> : null}
            <div className="mt-2 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => { void send(true); }} disabled={!reply.trim() || sending} className="rounded-xl border border-black/10 px-4 py-2 text-sm font-semibold disabled:opacity-50 dark:border-white/10">{c.sendResolve}</button>
              <button type="button" onClick={() => { void send(false); }} disabled={!reply.trim() || sending} className="rounded-xl bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900">{sending ? c.sending : c.send}</button>
            </div>
          </div>
        </div> : null}
      </section>
    </div>
  </main>;
}
