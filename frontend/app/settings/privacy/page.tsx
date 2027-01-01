"use client";

import Link from "next/link";
import { CloudSophiaSettings } from "@/components/cloud-sophia-settings";
import { ProductShell } from "@/components/product-shell";
import { useI18n } from "@/lib/i18n/locale";
import { LEGAL_NAV_ITEMS } from "@/lib/legal/policies";

export default function PrivacySettingsPage() {
  const { t, locale } = useI18n();
  const isAr = locale === "ar";
  return (
    <ProductShell title={t("privacy.title")} subtitle={t("privacy.subtitle")}>
      <div className="mb-4 space-y-4 rounded-3xl border border-white/10 bg-white/[0.035] p-5 text-sm leading-relaxed text-white/65 sm:p-6">
        <p>{t("privacy.p1")}</p>
        <p>{t("privacy.p2")}</p>
        <p>{t("privacy.p3")}</p>
        <p className="text-white/45">{t("privacy.p4")}</p>
        <div className="flex flex-wrap gap-2 pt-2">
          {LEGAL_NAV_ITEMS.map((item) => (
            <Link
              key={item.slug}
              href={`/${item.slug}`}
              className="rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-white/80 transition hover:border-white/30 hover:text-white"
            >
              {isAr ? item.labelAr : item.labelEn}
            </Link>
          ))}
        </div>
      </div>
      <CloudSophiaSettings />
    </ProductShell>
  );
}
