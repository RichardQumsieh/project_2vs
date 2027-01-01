"use client";

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n/locale";
import {
  getLegalPolicy,
  LEGAL_CONTACT_EMAIL,
  LEGAL_NAV_ITEMS,
  type LegalLocale,
  type LegalPolicySlug,
} from "@/lib/legal/policies";

const LegalLocaleContext = createContext<LegalLocale>("en");

export function useLegalLocale(): LegalLocale {
  return useContext(LegalLocaleContext);
}

export function LegalPageShell({
  slug,
  children,
  initialLocale = "en",
  explicitLocale = false,
}: {
  slug: LegalPolicySlug;
  children?: ReactNode;
  initialLocale?: LegalLocale;
  explicitLocale?: boolean;
}) {
  const [choice, setLocale] = useState<LegalLocale | null>(null);
  const { locale: appLocale, setLocale: setAppLocale } = useI18n();
  const locale: LegalLocale = choice ?? (explicitLocale ? initialLocale : appLocale);

  function chooseLocale(next: LegalLocale) {
    setLocale(next);
    setAppLocale(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("lang", next);
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch {
      // Keep the selected language even if the URL cannot be updated.
    }
  }
  const doc = getLegalPolicy(slug, locale);
  const isRtl = locale === "ar";

  return (
    <LegalLocaleContext.Provider value={locale}>
    <div
      dir={isRtl ? "rtl" : "ltr"}
      lang={locale}
      className="min-h-screen bg-[#07070c] text-white selection:bg-white/20"
    >
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
        {/* Top bar */}
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-medium text-white/80 transition hover:text-white"
          >
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-xs font-semibold">
              S
            </span>
            <span>{isRtl ? "صوفيا — العودة" : "Sophia — Home"}</span>
          </Link>

          <div className="inline-flex rounded-full border border-white/15 bg-white/[0.04] p-1 text-xs">
            <button
              type="button"
              onClick={() => chooseLocale("en")}
              className={`rounded-full px-3.5 py-1.5 font-medium transition ${
                locale === "en" ? "bg-white text-[#07070c]" : "text-white/70 hover:text-white"
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => chooseLocale("ar")}
              className={`rounded-full px-3.5 py-1.5 font-medium transition ${
                locale === "ar" ? "bg-white text-[#07070c]" : "text-white/70 hover:text-white"
              }`}
            >
              العربية
            </button>
          </div>
        </div>

        {/* Policy navigation pills */}
        <nav
          aria-label={isRtl ? "الوثائق القانونية" : "Legal documents"}
          className="mb-8 flex flex-wrap gap-2"
        >
          {LEGAL_NAV_ITEMS.map((item) => {
            const active = item.slug === slug;
            return (
              <Link
                key={item.slug}
                href={`/${item.slug}?lang=${locale}`}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                  active
                    ? "border-white/40 bg-white/15 text-white"
                    : "border-white/10 bg-white/[0.03] text-white/65 hover:border-white/25 hover:text-white"
                }`}
              >
                {isRtl ? item.labelAr : item.labelEn}
              </Link>
            );
          })}
        </nav>

        {/* Header */}
        <header className="mb-8 rounded-3xl border border-white/10 bg-white/[0.035] p-6 sm:p-8">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-white/60">
            <span className="rounded-full border border-white/15 bg-white/[0.05] px-3 py-1">
              {isRtl ? `الإصدار: ${doc.version}` : `Version: ${doc.version}`}
            </span>
            <span className="rounded-full border border-white/15 bg-white/[0.05] px-3 py-1">
              {isRtl ? `تاريخ السريان: ${doc.effectiveDate}` : `Effective: ${doc.effectiveDate}`}
            </span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            {doc.title}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-white/70 sm:text-base">
            {doc.subtitle}
          </p>
          <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-sm leading-relaxed text-white/85">
            {doc.summary}
          </div>
        </header>

        {/* Optional interactive slot (used by /account-deletion) */}
        {children}

        {/* Sections */}
        <main className="space-y-6">
          {doc.sections.map((section) => (
            <section
              key={section.id}
              id={section.id}
              className="rounded-3xl border border-white/10 bg-white/[0.025] p-6 sm:p-7"
            >
              <h2 className="text-lg font-semibold text-white">{section.heading}</h2>
              <div className="mt-3 space-y-3 text-sm leading-relaxed text-white/75">
                {section.paragraphs.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
                {section.bullets && section.bullets.length > 0 ? (
                  <ul className="list-disc space-y-2 ps-5 text-white/75">
                    {section.bullets.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </section>
          ))}
        </main>

        {/* Footer */}
        <footer className="mt-10 border-t border-white/10 pt-6 text-xs text-white/50">
          <p>
            {isRtl
              ? `صوفيا — ريتشارد قمصية، عمّان، الأردن · للتواصل: ${LEGAL_CONTACT_EMAIL}`
              : `Sophia — Richard Qumsieh, Amman, Jordan · Contact: ${LEGAL_CONTACT_EMAIL}`}
          </p>
        </footer>
      </div>
    </div>
    </LegalLocaleContext.Provider>
  );
}
