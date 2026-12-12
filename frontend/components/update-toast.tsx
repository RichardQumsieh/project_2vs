"use client";

import { useEffect, useState } from "react";
import { isNewBuild, safeDownloadUrl } from "@/lib/app-version";

const API_URL = (process.env.NEXT_PUBLIC_API_URL || "https://api.sophia-build.com").replace(/\/$/, "");
const CHECK_EVERY_MS = 5 * 60 * 1000;

/** Small toast when a new web build is deployed, with a link to update the mobile app. */
export function UpdateToast() {
  const [stale, setStale] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [mobileUrl, setMobileUrl] = useState<string | null>(null);
  const [mobileBuild, setMobileBuild] = useState<{ build: number; version: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadedBuild: string | null = null;
    async function check() {
      try {
        const res = await fetch("/app-version", { cache: "no-store" });
        if (!res.ok) return;
        const { buildId } = (await res.json()) as { buildId?: string };
        if (cancelled || !buildId) return;
        if (loadedBuild === null) loadedBuild = buildId;
        else if (isNewBuild(loadedBuild, buildId)) setStale(true);
      } catch {
        // Offline: try again later.
      }
    }
    void check();
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", onVisible);
    fetch(API_URL + "/app/latest?platform=android")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { downloadUrl?: string; build?: number; version?: string } | null) => {
        if (cancelled || !data) return;
        setMobileUrl(safeDownloadUrl(data.downloadUrl));
        if (typeof data.build === "number" && data.build > 0 && typeof data.version === "string") setMobileBuild({ build: data.build, version: data.version });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!stale || dismissed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-1/2 z-[100] flex w-[min(92vw,420px)] -translate-x-1/2 flex-col gap-2 rounded-2xl border p-4 text-sm shadow-xl backdrop-blur"
      style={{ background: "var(--surface)", color: "var(--foreground, inherit)", borderColor: "color-mix(in srgb, currentColor 14%, transparent)" }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold">A new version of Sophia is ready</p>
          <p className="opacity-75">Refresh to get the latest improvements.</p>
        </div>
        <button type="button" aria-label="Dismiss" onClick={() => setDismissed(true)} className="rounded-full px-2 text-lg leading-none opacity-60 hover:opacity-100">×</button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => window.location.reload()} className="rounded-xl bg-violet-600 px-3 py-1.5 font-semibold text-white hover:bg-violet-700">Refresh</button>
        {mobileUrl ? (
          <a href={mobileUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-violet-500 underline-offset-2 hover:underline">
            Update the mobile app{mobileBuild ? " (" + mobileBuild.version + ", build " + mobileBuild.build + ")" : ""}
          </a>
        ) : null}
      </div>
    </div>
  );
}
