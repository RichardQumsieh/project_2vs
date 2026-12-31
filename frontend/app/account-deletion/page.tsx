"use client";

import { useState } from "react";
import { LegalPageShell } from "@/components/legal-page-shell";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal/policies";

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001").replace(/\/+$/, "");

export default function AccountDeletionPage() {
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: "ok" | "err"; message: string } | null>(null);

  async function submitWebDeletion() {
    if (confirmText.trim() !== "DELETE" || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch(`${API_BASE}/account`, {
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
            message: `You are not signed in on this browser. Please sign in at /login first, delete from the Sophia Android app (You -> Privacy & data -> Delete my account), or email ${LEGAL_CONTACT_EMAIL}.`,
          });
        } else {
          setStatus({
            kind: "err",
            message: typeof data.error === "string" ? data.error : "Could not delete account.",
          });
        }
        return;
      }
      setConfirmText("");
      setStatus({
        kind: "ok",
        message: "Your Sophia account and all server-side data have been permanently deleted.",
      });
    } catch {
      setStatus({
        kind: "err",
        message: `Network error contacting the server. You can also delete in-app or email ${LEGAL_CONTACT_EMAIL}.`,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <LegalPageShell slug="account-deletion">
      <div className="mb-8 rounded-3xl border border-red-400/25 bg-red-500/[0.06] p-6 sm:p-7">
        <h2 className="text-base font-semibold text-white">
          Delete Signed-In Account on the Web / حذف الحساب المسجّل عبر الويب
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-white/75">
          If you are currently signed in to Sophia in this browser, type{" "}
          <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-xs text-white">DELETE</code>{" "}
          below to permanently erase your account, server-side AI history, S3/B2 media, routines, push tokens, and connected apps.
        </p>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder="Type DELETE to confirm"
            aria-label="Type DELETE to confirm account deletion"
            className="flex-1 rounded-2xl border border-white/15 bg-black/40 px-4 py-2.5 text-sm text-white placeholder:text-white/40 focus:border-red-400/60 focus:outline-none"
          />
          <button
            type="button"
            disabled={confirmText.trim() !== "DELETE" || busy}
            onClick={() => void submitWebDeletion()}
            className="rounded-2xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "Deleting..." : "Delete my account"}
          </button>
        </div>
        {status ? (
          <p
            className={`mt-3 text-sm ${
              status.kind === "ok" ? "text-emerald-300" : "text-amber-300"
            }`}
          >
            {status.message}
          </p>
        ) : null}
      </div>
    </LegalPageShell>
  );
}
