"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";
import { glowBubbles, glowCopy, glowGradient, glowSeconds, isSafeHttpsLink, webGlowAvatarUrl, type WebGlowFeed, type WebGlowRow } from "@/lib/glows-web";
import { resolveApiUrl } from "@/lib/api-url";
import { useI18n } from "@/lib/i18n/locale";

/** Minimal web view of Glows: the people strip and a full-screen player. Posting happens on the phone. */
export function GlowsStrip() {
  const { locale } = useI18n();
  const copy = glowCopy(locale);
  const [feed, setFeed] = useState<WebGlowFeed | null>(null);
  const [open, setOpen] = useState<{ row: number; glow: number } | null>(null);

  useEffect(() => {
    let alive = true;
    apiRequest<WebGlowFeed>("/glows").then((value) => { if (alive) setFeed(value); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  if (!feed || (!feed.people.length && !feed.mine.length)) return null;
  const rows: WebGlowRow[] = feed.people;
  return (
    <section className="mb-4" aria-label={copy.title}>
      <p className="mb-2 text-sm font-semibold text-(--foreground)">✨ {copy.title}</p>
      {rows.length ? (
        <div className="flex gap-3 overflow-x-auto pb-1">
          {rows.map((row, index) => {
            const name = row.person.displayName || row.person.username;
            const colors = glowBubbles(row.glows[row.glows.length - 1]!);
            return (
              <button key={row.person.id} type="button" onClick={() => setOpen({ row: index, glow: 0 })} className="flex w-16 shrink-0 flex-col items-center gap-1">
                <span className="relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-[20px] bg-white text-lg font-bold text-violet-700"
                  style={{ boxShadow: row.allSeen ? "0 0 0 1.5px var(--border)" : "0 0 18px 4px " + colors[0] + ", 0 0 30px 8px " + colors[1] + "80" }}>
                  <GlowAvatar person={row.person} />
                </span>
                <span className="w-full truncate text-center text-xs text-(--muted)">{name}</span>
              </button>
            );
          })}
        </div>
      ) : <p className="text-xs text-(--muted)">{copy.phone}</p>}
      {open ? <GlowPlayer rows={rows} at={open} onMove={setOpen} onClose={() => setOpen(null)} /> : null}
    </section>
  );
}

function GlowPlayer({ rows, at, onMove, onClose }: { rows: WebGlowRow[]; at: { row: number; glow: number }; onMove: (at: { row: number; glow: number } | null) => void; onClose: () => void }) {
  const { locale } = useI18n();
  const copy = glowCopy(locale);
  const row = rows[at.row]!;
  const glow = row.glows[at.glow]!;
  const [media, setMedia] = useState<{ id: string; url: string } | null>(null);
  const mediaUrl = media?.id === glow.id ? media.url : null;

  const next = useCallback(() => {
    if (at.glow + 1 < row.glows.length) onMove({ row: at.row, glow: at.glow + 1 });
    else if (at.row + 1 < rows.length) onMove({ row: at.row + 1, glow: 0 });
    else onClose();
  }, [at, onClose, onMove, row.glows.length, rows.length]);
  const previous = () => {
    if (at.glow > 0) onMove({ row: at.row, glow: at.glow - 1 });
    else if (at.row > 0) onMove({ row: at.row - 1, glow: 0 });
  };

  useEffect(() => {
    void apiRequest("/glows/" + glow.id + "/view", { method: "POST", body: "{}" }).catch(() => undefined);
    if (glow.media) apiRequest<{ url: string }>("/glows/" + glow.id + "/media", { method: "POST", body: "{}" }).then((r) => setMedia({ id: glow.id, url: r.url })).catch(() => undefined);
    if (glow.kind === "video") return;
    const timer = setTimeout(next, glowSeconds(glow) * 1000);
    return () => clearTimeout(timer);
  }, [glow, next]);

  const bubbles = glowBubbles(glow);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80" role="dialog" aria-modal="true" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <style>{"@keyframes glowDrift{0%{transform:translate(-8%,-6%) scale(.95)}50%{transform:translate(8%,6%) scale(1.08)}100%{transform:translate(-8%,-6%) scale(.95)}}@keyframes glowBar{from{width:0}to{width:100%}}"}</style>
      <div className="relative h-[min(92vh,820px)] w-[min(96vw,460px)] overflow-hidden rounded-3xl" style={{ background: glow.media ? "#05060F" : glowGradient(glow.design.background) }}>
        {bubbles.map((color, i) => (
          <span key={i} className="pointer-events-none absolute h-2/3 w-2/3 rounded-full opacity-60 blur-3xl" style={{ background: color, left: (i % 2) * 40 - 10 + "%", top: Math.floor(i / 2) * 45 - 10 + "%", animation: "glowDrift " + (10 + i * 2) + "s ease-in-out infinite" }} />
        ))}
        <div className="absolute inset-x-3 top-3 z-10 flex gap-1">
          {row.glows.map((g, i) => (
            <span key={g.id} className="h-[3px] flex-1 overflow-hidden rounded bg-white/30">
              <span className="block h-full bg-white" style={i < at.glow ? { width: "100%" } : i === at.glow && glow.kind !== "video" ? { animation: "glowBar " + glowSeconds(glow) + "s linear forwards" } : { width: 0 }} />
            </span>
          ))}
        </div>
        <div className="absolute inset-x-4 top-7 z-10 flex items-center justify-between text-white">
          <span className="flex min-w-0 items-center gap-2">
            <span className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/20 font-bold"><GlowAvatar person={row.person} /></span>
            <span className="truncate font-semibold">{row.person.displayName || row.person.username}</span>
          </span>
          <button type="button" onClick={onClose} aria-label={copy.close} className="rounded-full bg-black/30 px-3 py-1 text-sm">✕</button>
        </div>
        {glow.media && mediaUrl ? (
          glow.media.mime.startsWith("video/")
            ? <video src={mediaUrl} autoPlay playsInline controls onEnded={next} className="absolute inset-x-0 top-[8%] h-[84%] w-full object-contain" />
            // eslint-disable-next-line @next/next/no-img-element
            : <img src={mediaUrl} alt="" className="absolute inset-x-0 top-[8%] h-[84%] w-full object-contain" />
        ) : null}
        {!glow.media && glow.design.text ? (
          <p className="absolute inset-x-6 top-1/2 -translate-y-1/2 whitespace-pre-wrap text-center text-3xl font-light" dir="auto" style={{ color: glow.design.textColor, textShadow: "0 0 18px " + glow.design.textColor }}>{glow.design.text}</p>
        ) : null}
        {glow.design.caption ? <p className="absolute inset-x-6 bottom-[14%] rounded-2xl bg-black/30 px-3 py-2 text-center text-lg" dir="auto" style={{ color: glow.design.captionColor }}>{glow.design.caption}</p> : null}
        {isSafeHttpsLink(glow.design.link) ? <a href={glow.design.link!} target="_blank" rel="noopener noreferrer" className="absolute bottom-6 left-1/2 z-10 -translate-x-1/2 rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-black">{copy.openLink}</a> : null}
        <button type="button" aria-label={copy.previous} onClick={previous} className="absolute inset-y-16 start-0 w-1/3" />
        <button type="button" aria-label={copy.next} onClick={next} className="absolute inset-y-16 end-0 w-2/3" />
      </div>
    </div>
  );
}

function GlowAvatar({ person }: { person: WebGlowRow["person"] }) {
  const url = webGlowAvatarUrl(person.avatarUrl, resolveApiUrl());
  const [failed, setFailed] = useState<string | null>(null);
  if (url && failed !== url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img key={url} src={url} alt="" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-cover" onError={() => setFailed(url)} />;
  }
  const name = (person.displayName || person.username || "").trim();
  return <>{(Array.from(name)[0] ?? "?").toUpperCase()}</>;
}
