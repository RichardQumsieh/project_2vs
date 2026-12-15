"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import { resolveApiUrl } from "@/lib/api-url";
import { useI18n } from "@/lib/i18n/locale";

type Section = "ai" | "space" | "health" | "climate" | "design" | "mena" | "science";
type Story = {
  id: string; title: string; headline: string; link: string; sourceName: string; domain: string;
  publishedAt: string | null; excerpt: string; section: Section; summary: string | null; why: string | null; think: string | null;
  copyLanguage: "en" | "ar" | null;
  imageUrl?: string | null; imageAlt?: string | null; imageCredit?: string | null;
};
type Today = {
  edition: { date: string; mode: "ai" | "sources"; leadId: string; editorNote: string | null; sections: Section[]; stories: Story[] };
  stale: boolean;
  me: { streak: number; readToday: number; goal: number; savedIds: string[] };
};

const COPY = {
  en: {
    title: "Pulse", tagline: "The daily tech evolution, edited by Sophia", cover: "Cover story", note: "Editor's note", why: "Why it matters",
    think: "Think further", read: "Read at source", save: "Save", saved: "Saved", streak: "day streak", all: "All", signIn: "Sign in to read today's Pulse.",
    login: "Sign in", failed: "Pulse couldn't load. Try again in a minute.", sourcesOnly: "Sophia's notes are on their way. Here is what each source says.",
    photo: "Photo:",
    credit: "Summaries are written by Sophia from each source's headline and excerpt. Full stories belong to their publishers.",
    sections: { ai: "AI", space: "Space", health: "Health", climate: "Climate & Energy", design: "Design & Engineering", mena: "Jordan & MENA", science: "Discovery" },
  },
  ar: {
    title: "نبض", tagline: "تطوّر التقنية كل يوم، بتحرير صوفيا", cover: "قصة الغلاف", note: "كلمة المحرّر", why: "لماذا يهمّ",
    think: "فكّر أبعد", read: "اقرأ في المصدر", save: "حفظ", saved: "محفوظ", streak: "يوم متتالٍ", all: "الكل", signIn: "سجّل الدخول لقراءة نبض اليوم.",
    login: "تسجيل الدخول", failed: "تعذّر تحميل نبض. حاول بعد دقيقة.", sourcesOnly: "ملاحظات صوفيا في الطريق. إليك ما يقوله كل مصدر.",
    photo: "الصورة:",
    credit: "تكتب صوفيا الملخصات من عنوان كل مصدر ومقتطفه. القصص الكاملة ملك لناشريها.",
    sections: { ai: "الذكاء الاصطناعي", space: "الفضاء", health: "الصحة", climate: "المناخ والطاقة", design: "التصميم والهندسة", mena: "الأردن والمنطقة", science: "اكتشافات" },
  },
} as const;

const GRADIENT: Record<Section, string> = {
  ai: "linear-gradient(135deg,#7C5CFF,#3A1F8F 55%,#120A2E)",
  space: "linear-gradient(135deg,#2B5BFF,#1B1F6B 55%,#05071E)",
  health: "linear-gradient(135deg,#16B6A0,#0C5D63 55%,#03201F)",
  climate: "linear-gradient(135deg,#3FBF5F,#17633A 55%,#04200F)",
  design: "linear-gradient(135deg,#FF7A45,#9C2F3E 55%,#2A0B1A)",
  mena: "linear-gradient(135deg,#FFB547,#B5502A 55%,#2D0F12)",
  science: "linear-gradient(135deg,#3FA9FF,#3E2C8F 55%,#0B0A26)",
};

function photoUrl(story: Story): string | null {
  const value = story.imageUrl?.trim();
  if (!value) return null;
  if (value.startsWith("/pulse/image?")) return resolveApiUrl().replace(/\/$/, "") + value;
  return /^https:\/\/[^\s/]+\//i.test(value) ? value : null;
}

/** Story photo; disappears quietly if it fails, leaving the gradient or plain card. */
function Photo({ story, className }: { story: Story; className: string }) {
  const url = photoUrl(story);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!url || failedUrl === url) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={story.imageAlt ?? ""} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailedUrl(url)} className={className} />;
}

function localDay(date: Date) {
  return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}

/** Web edition of Pulse, the daily innovation magazine (the mobile tab is the full experience). */
export function PulseWebScreen() {
  const { locale } = useI18n();
  const lang = locale === "ar" ? "ar" : "en";
  const c = COPY[lang];
  const [data, setData] = useState<Today | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [filter, setFilter] = useState<Section | "all">("all");
  const [open, setOpen] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const today = await apiRequest<Today>("/pulse/today?lang=" + lang + "&day=" + localDay(new Date()));
      setError(null);
      setData(today);
      setSaved(today.me.savedIds);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) setSignedOut(true);
      else setError(c.failed);
    }
  }, [lang, c.failed]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => { if (!cancelled) void load(); });
    return () => { cancelled = true; };
  }, [load]);

  async function toggle(story: Story) {
    if (!data) return;
    const was = saved.includes(story.id);
    setSaved((ids) => (was ? ids.filter((id) => id !== story.id) : [story.id, ...ids]));
    try {
      if (was) await apiRequest("/pulse/saved/" + story.id, { method: "DELETE" });
      else await apiRequest("/pulse/saved", { method: "PUT", body: JSON.stringify({ editionDate: data.edition.date, itemId: story.id, lang }) });
    } catch {
      setSaved((ids) => (was ? [story.id, ...ids] : ids.filter((id) => id !== story.id)));
    }
  }

  function expand(story: Story) {
    setOpen(open === story.id ? null : story.id);
    if (data && open !== story.id) {
      void apiRequest("/pulse/read", { method: "POST", body: JSON.stringify({ editionDate: data.edition.date, itemId: story.id, day: localDay(new Date()) }) }).catch(() => undefined);
    }
  }

  if (signedOut) {
    return (
      <div className="mx-auto max-w-lg px-4 py-8">
        <h1 className="text-3xl font-bold">{c.title}</h1>
        <p className="mt-3 text-sm leading-6 text-(--muted)">{c.signIn}</p>
        <Link className="mt-4 inline-flex min-h-11 items-center rounded-full bg-(--foreground) px-4 text-sm text-(--background)" href="/login">{c.login}</Link>
      </div>
    );
  }

  const edition = data?.edition;
  const lead = edition ? edition.stories.find((s) => s.id === edition.leadId) ?? edition.stories[0] : undefined;
  const rest = edition ? edition.stories.filter((s) => (filter === "all" ? s !== lead : s.section === filter)) : [];

  return (
    <div className="mx-auto max-w-2xl px-4 py-6" dir={lang === "ar" ? "rtl" : "ltr"}>
      <header className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-4xl font-extrabold tracking-tight">{c.title}</h1>
          <p className="text-sm text-(--muted)">{c.tagline}</p>
        </div>
        {data && <span className="rounded-full border border-(--border) px-3 py-1 text-sm font-semibold">🔥 {data.me.streak} {c.streak}</span>}
      </header>
      {error && <p className="mt-6 text-sm text-red-600">{error}</p>}
      {!data && !error && <div className="mt-6 h-72 animate-pulse rounded-3xl bg-(--border)" />}
      {edition?.mode === "sources" && <p className="mt-4 rounded-xl bg-(--border) p-3 text-sm">{c.sourcesOnly}</p>}
      {lead && filter === "all" && (
        <button type="button" onClick={() => expand(lead)} className="relative mt-6 block w-full overflow-hidden rounded-3xl p-6 text-start text-white" style={{ background: GRADIENT[lead.section] }}>
          {photoUrl(lead) && (
            <span className="absolute inset-0">
              <Photo story={lead} className="h-full w-full object-cover" />
              <span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/40 to-black/10" />
            </span>
          )}
          <span className="relative inline-block rounded-full bg-white/20 px-3 py-1 text-xs font-bold">{c.cover} · {c.sections[lead.section]}</span>
          <h2 className="relative mt-16 text-2xl font-extrabold leading-tight">{lead.headline}</h2>
          <p className="relative mt-2 text-sm text-white/85">{lead.summary ?? lead.excerpt}</p>
          <p className="relative mt-3 text-xs font-semibold text-white/75">{lead.sourceName}{photoUrl(lead) ? " · " + c.photo + " " + (lead.imageCredit ?? lead.sourceName) : ""}</p>
        </button>
      )}
      {lead && filter === "all" && open === lead.id && <Details story={lead} c={c} saved={saved.includes(lead.id)} onSave={() => void toggle(lead)} />}
      {edition?.editorNote && filter === "all" && (
        <aside className="mt-4 rounded-2xl border border-(--border) p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-violet-600">{c.note}</p>
          <p className="mt-2 italic leading-7">{edition.editorNote}</p>
        </aside>
      )}
      {edition && (
        <nav className="mt-5 flex gap-2 overflow-x-auto pb-1">
          {(["all", ...edition.sections] as const).map((id) => (
            <button key={id} type="button" onClick={() => setFilter(id)}
              className={"whitespace-nowrap rounded-full border px-4 py-2 text-sm font-semibold transition-colors " + (filter === id ? "border-violet-600 bg-violet-600 text-white" : "border-(--border)")}>
              {id === "all" ? c.all : c.sections[id]}
            </button>
          ))}
        </nav>
      )}
      <ul className="mt-4 space-y-3">
        {rest.map((story) => (
          <li key={story.id} className="rounded-2xl border border-(--border) p-4">
            <button type="button" onClick={() => expand(story)} className="flex w-full items-start gap-4 text-start">
              <span className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-(--muted)">{story.sourceName} · {c.sections[story.section]}</p>
              <h3 className="mt-1 text-lg font-bold leading-snug">{story.headline}</h3>
              <p className="mt-1 line-clamp-3 text-sm text-(--muted)">{story.summary ?? story.excerpt}</p>
              </span>
              {photoUrl(story) && <Photo story={story} className="h-24 w-24 shrink-0 rounded-xl object-cover sm:h-28 sm:w-36" />}
            </button>
            {open === story.id && <Details story={story} c={c} saved={saved.includes(story.id)} onSave={() => void toggle(story)} />}
          </li>
        ))}
      </ul>
      <p className="mt-8 text-xs text-(--muted)">{c.credit}</p>
    </div>
  );
}

function Details({ story, c, saved, onSave }: { story: Story; c: (typeof COPY)["en"] | (typeof COPY)["ar"]; saved: boolean; onSave: () => void }) {
  return (
    <div className="mt-3 space-y-3 text-sm leading-6">
      {story.why && <p><strong>{c.why}: </strong>{story.why}</p>}
      {story.think && <p className="italic"><strong>{c.think}: </strong>{story.think}</p>}
      <div className="flex gap-2">
        <a href={story.link} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center rounded-full bg-violet-600 px-4 font-semibold text-white">{c.read}</a>
        <button type="button" onClick={onSave} className="inline-flex min-h-10 items-center rounded-full border border-(--border) px-4 font-semibold">{saved ? c.saved : c.save}</button>
      </div>
    </div>
  );
}
