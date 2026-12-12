"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiError, api } from "@/lib/api";
import { useI18n } from "@/lib/i18n/locale";

type Info = Awaited<ReturnType<typeof api.securityInfo>>;
type Prefs = Info["emailPrefs"];

const inputClass =
  "h-11 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 text-sm text-white outline-none placeholder:text-white/35 focus-visible:border-white/40";

/** Verified email, email preferences and offline recovery codes. */
export function EmailSecuritySection() {
  const { t } = useI18n();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [changing, setChanging] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await api.securityInfo();
      setInfo(next);
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (timezone && next.timezone !== timezone) void api.setEmailPreferences({ timezone }).catch(() => undefined);
    } catch {
      setError(t("emailSec.failed"));
    }
  }, [t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch after mount
    void load();
  }, [load]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("emailSec.failed"));
    } finally {
      setBusy(false);
    }
  }

  if (!info) {
    return error ? <p className="text-sm text-red-300">{error}</p> : null;
  }

  const prefs: { value: Prefs; label: string }[] = [
    { value: "off", label: t("emailSec.prefsOff") },
    { value: "essential", label: t("emailSec.prefsEssential") },
    { value: "all", label: t("emailSec.prefsAll") },
  ];

  return (
    <section className="space-y-4 rounded-3xl border border-white/10 bg-white/[0.035] p-5 sm:p-6">
      <div className="space-y-1">
        <h2 className="text-lg font-medium">{t("emailSec.title")}</h2>
        <p className="text-sm leading-relaxed text-white/65">{t("emailSec.body")}</p>
      </div>

      <div className="space-y-2">
        <p className="text-sm text-white">
          {info.pendingEmail ?? info.email}{" "}
          <span className={info.emailVerified && !info.pendingEmail ? "text-emerald-300" : "text-amber-300"}>
            {info.emailVerified && !info.pendingEmail ? t("emailSec.verified") : t("emailSec.unverified")}
          </span>
        </p>
        {!info.mailAvailable ? <p className="text-sm text-white/55">{t("emailSec.notSetUp")}</p> : null}
        {info.mailAvailable && (!info.emailVerified || changing || info.pendingEmail) ? (
          <div className="space-y-2">
            {changing ? (
              <input
                className={inputClass}
                type="email"
                autoComplete="email"
                placeholder={t("emailSec.newEmail")}
                value={newEmail}
                onChange={(event) => setNewEmail(event.target.value)}
              />
            ) : null}
            <Button
              type="button"
              disabled={busy || (changing && !newEmail.includes("@"))}
              onClick={() =>
                void run(async () => {
                  const result = await api.requestEmailVerification(changing ? newEmail.trim() : undefined);
                  setSentTo(result.sentTo);
                  await load();
                })
              }
            >
              {t("emailSec.sendCode")}
            </Button>
            {sentTo ? (
              <div className="space-y-2">
                <p className="text-xs text-white/55">{t("emailSec.codeSent", { email: sentTo })}</p>
                <input
                  className={inputClass}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder={t("emailSec.enterCode")}
                  value={code}
                  maxLength={7}
                  onChange={(event) => setCode(event.target.value)}
                />
                <Button
                  type="button"
                  disabled={busy || code.replace(/\D/g, "").length !== 6}
                  onClick={() =>
                    void run(async () => {
                      await api.verifyEmail(code.replace(/\D/g, ""));
                      setSentTo(null);
                      setCode("");
                      setChanging(false);
                      setNewEmail("");
                      await load();
                    })
                  }
                >
                  {t("emailSec.verify")}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
        {info.mailAvailable && !changing && info.emailVerified && !info.pendingEmail ? (
          <button type="button" className="text-xs text-white/55 underline underline-offset-4" onClick={() => setChanging(true)}>
            {t("emailSec.changeEmail")}
          </button>
        ) : null}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">{t("emailSec.prefs")}</p>
        <div className="flex flex-wrap gap-2">
          {prefs.map((option) => (
            <Button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={info.emailPrefs === option.value}
              disabled={busy}
              className={info.emailPrefs === option.value ? "ring-1 ring-white/60" : "opacity-70"}
              onClick={() =>
                void run(async () => {
                  await api.setEmailPreferences({ emailPrefs: option.value });
                  await load();
                })
              }
            >
              {option.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">
          {t("emailSec.codes")} <span className="font-normal text-white/55">({t("emailSec.codesRemaining", { count: info.recoveryCodesRemaining })})</span>
        </p>
        <p className="text-xs text-white/55">{t("emailSec.regenerateHint")}</p>
        <input
          className={inputClass}
          type="password"
          autoComplete="current-password"
          placeholder={t("emailSec.password")}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <input
          className={inputClass}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder={t("emailSec.authCode")}
          value={totp}
          maxLength={6}
          onChange={(event) => setTotp(event.target.value.replace(/\D/g, ""))}
        />
        <Button
          type="button"
          disabled={busy || !password || totp.length !== 6}
          onClick={() =>
            void run(async () => {
              const result = await api.regenerateRecoveryCodes({ password, code: totp });
              setCodes(result.recoveryCodes);
              setPassword("");
              setTotp("");
              await load();
            })
          }
        >
          {t("emailSec.regenerate")}
        </Button>
        {codes ? (
          <div className="space-y-2 rounded-2xl border border-white/10 bg-black/20 p-3">
            <p className="text-xs text-amber-300">{t("emailSec.codesShown")}</p>
            <pre className="select-all font-mono text-sm leading-6 text-white">{codes.join("\n")}</pre>
            <Button type="button" onClick={() => void navigator.clipboard?.writeText(codes.join("\n")).catch(() => undefined)}>
              {t("emailSec.copy")}
            </Button>
          </div>
        ) : null}
      </div>
      {error ? <p className="text-sm text-red-300">{error}</p> : null}
    </section>
  );
}
