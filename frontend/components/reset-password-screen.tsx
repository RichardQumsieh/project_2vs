"use client";

import Link from "next/link";
import { ResetPasswordForm } from "@/components/auth-form";
import { AuthPageShell } from "@/components/auth-page-shell";
import { useI18n } from "@/lib/i18n/locale";

export function ResetPasswordScreen({
  token,
  identifier,
  mode,
}: {
  token: string;
  identifier: string;
  mode: "code" | "recovery";
}) {
  const { t } = useI18n();
  const otherMode = mode === "recovery" ? "code" : "recovery";
  return (
    <AuthPageShell
      eyebrow={t("auth.forgotEyebrow")}
      title={t("auth.resetTitle")}
      description={t("auth.resetBody")}
      footer={
        <Link href="/login" className="font-medium text-(--foreground)">
          {t("auth.returnLogin")}
        </Link>
      }
    >
      <ResetPasswordForm token={token || undefined} identifier={identifier} mode={mode} />
      {token ? null : (
        <p className="mt-5 text-sm">
          <Link
            href={otherMode === "recovery" ? "/reset-password?mode=recovery" : "/reset-password"}
            className="text-(--muted) hover:text-(--foreground)"
          >
            {otherMode === "recovery" ? t("auth.useRecoveryCode") : t("auth.useEmailCode")}
          </Link>
        </p>
      )}
    </AuthPageShell>
  );
}
