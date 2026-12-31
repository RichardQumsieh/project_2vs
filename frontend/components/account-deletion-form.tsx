"use client";

import { useState } from "react";
import { useLegalLocale } from "@/components/legal-page-shell";
import { resolveApiUrl } from "@/lib/api-url";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal/policies";

const API_BASE = resolveApiUrl().replace(/\/+$/, "");

export default function AccountDeletionForm() {
  const isAr = useLegalLocale() === "ar";
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: "ok" | "err"; message: string } | null>(null);

  async function submitWebDeletion() {
    if (confirmText.trim() !== "DELETE" || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch(API_BASE + "/account", {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          setStatus({
            kind: "err",
            message: isAr
              ? "لم تسجّل الدخول في هذا المتصفح. سجّل الدخول من /login أولاً، أو احذف حسابك من تطبيق صوفيا على Android (أنت ← الخصوصية والبيانات ← حذف حسابي)، أو راسل " + LEGAL_CONTACT_EMAIL + "."
              : "You are not signed in on this browser. Please sign in at /login first, delete from the Sophia Android app (You -> Privacy & data -> Delete my account), or email " + LEGAL_CONTACT_EMAIL + ".",
          });
        } else {
          setStatus({
            kind: "err",
            message: isAr
              ? "تعذّر حذف الحساب. حاول مرة أخرى."
              : typeof data.error === "string" ? data.error : "Could not delete account.",
          });
        }
        return;
      }
      setConfirmText("");
      setStatus({
        kind: "ok",
        message: isAr
          ? "تم حذف حسابك في صوفيا وجميع بياناتك على الخادم نهائيًا."
          : "Your Sophia account and all server-side data have been permanently deleted.",
      });
    } catch {
      setStatus({
        kind: "err",
        message: isAr
          ? "تعذّر الاتصال بالخادم. يمكنك أيضًا حذف حسابك من داخل التطبيق أو مراسلة " + LEGAL_CONTACT_EMAIL + "."
          : "Network error contacting the server. You can also delete in-app or email " + LEGAL_CONTACT_EMAIL + ".",
      });
    } finally {
      setBusy(false);
    }
  }

  const code = <code dir="ltr" className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-xs text-white">DELETE</code>;

  return (
    <div className="mb-8 rounded-3xl border border-red-400/25 bg-red-500/[0.06] p-6 sm:p-7">
      <h2 className="text-base font-semibold text-white">
        {isAr ? "حذف الحساب المسجّل عبر الويب" : "Delete Signed-In Account on the Web"}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-white/75">
        {isAr ? (
          <>
            إذا كنت مسجّل الدخول حاليًا في صوفيا عبر هذا المتصفح، اكتب {code}{" "}
            أدناه لحذف حسابك وسجل الذكاء الاصطناعي على الخادم وملفاتك ووسائطك ومهامك الروتينية ورموز الإشعارات والتطبيقات المربوطة نهائيًا.
          </>
        ) : (
          <>
            If you are currently signed in to Sophia in this browser, type {code}{" "}
            below to permanently erase your account, server-side AI history, S3/B2 media, routines, push tokens, and connected apps.
          </>
        )}
      </p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <input
          type="text"
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          placeholder={isAr ? "اكتب DELETE للتأكيد" : "Type DELETE to confirm"}
          aria-label={isAr ? "اكتب DELETE لتأكيد حذف الحساب" : "Type DELETE to confirm account deletion"}
          className="flex-1 rounded-2xl border border-white/15 bg-black/40 px-4 py-2.5 text-sm text-white placeholder:text-white/40 focus:border-red-400/60 focus:outline-none"
        />
        <button
          type="button"
          disabled={confirmText.trim() !== "DELETE" || busy}
          onClick={() => void submitWebDeletion()}
          className="rounded-2xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? (isAr ? "جارٍ الحذف..." : "Deleting...") : (isAr ? "حذف حسابي" : "Delete my account")}
        </button>
      </div>
      {status ? (
        <p className={"mt-3 text-sm " + (status.kind === "ok" ? "text-emerald-300" : "text-amber-300")}>
          {status.message}
        </p>
      ) : null}
    </div>
  );
}
