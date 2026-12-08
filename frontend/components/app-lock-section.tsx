"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { applyAppLockSetting } from "@/lib/session";
import { loadWebAppLock, saveWebAppLock } from "@/lib/app-lock-policy";
import { useI18n } from "@/lib/i18n/locale";

/**
 * Optional App lock. OFF by default: once signed in this browser stays unlocked until sign-out.
 * ON removes the saved unlock key from this browser and asks for the password on every reload.
 */
export function AppLockSection() {
  const { t } = useI18n();
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
    setEnabled(loadWebAppLock());
  }, []);

  async function toggle() {
    const next = !enabled;
    setBusy(true);
    setError(null);
    try {
      saveWebAppLock(next);
      await applyAppLockSetting(next);
      setEnabled(next);
    } catch {
      saveWebAppLock(enabled);
      setError(t("security.appLockFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-3xl border border-white/10 bg-white/[0.035] p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-medium">{t("security.appLockTitle")}</h2>
          <p className="text-sm leading-relaxed text-white/65">{t("security.appLockBody")}</p>
        </div>
        <Button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={t("security.appLockTitle")}
          disabled={busy}
          onClick={() => void toggle()}
        >
          {enabled ? t("security.appLockOn") : t("security.appLockOff")}
        </Button>
      </div>
      <p className="text-xs leading-relaxed text-white/45">{t("security.appLockSensitive")}</p>
      {error ? <p className="text-sm text-red-300">{error}</p> : null}
    </section>
  );
}
