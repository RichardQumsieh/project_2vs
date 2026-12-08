"use client";

import { useMemo, useState } from "react";
import { extractLinks, youtubeEmbedUrl } from "@/lib/url-safety";

export type LinkPreviewItem = {
  url: string;
  title?: string;
  kind?: "youtube" | "web";
};

function hostLabel(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Compact top-of-thread strip for external website / YouTube previews. Keeps the chat itself text-first. */
export function LinkPreviewChrome({
  items,
  onDismiss,
}: {
  items: LinkPreviewItem[];
  onDismiss?: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <div className="sticky top-0 z-20 border-b border-white/10 bg-[#0b1018]/92 px-3 py-2 backdrop-blur-md">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="text-[10px] font-semibold tracking-wide text-white/45 uppercase">
          Website previews
        </p>
        {onDismiss ? (
          <button
            type="button"
            className="text-[11px] text-white/50 hover:text-white"
            onClick={onDismiss}
          >
            Hide
          </button>
        ) : null}
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {items.map((item) => {
          const youtube = item.kind === "youtube" || Boolean(youtubeEmbedUrl(item.url));
          const embed = youtubeEmbedUrl(item.url);
          const open = expanded === item.url;
          return (
            <div
              key={item.url}
              className="min-w-[12rem] max-w-[16rem] shrink-0 rounded-xl border border-white/10 bg-black/35 p-2"
            >
              <p className="truncate text-[11px] text-white/55">{hostLabel(item.url)}</p>
              <p className="line-clamp-2 text-xs text-white/85">
                {item.title?.trim() || hostLabel(item.url)}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] text-cyan-200/90 underline underline-offset-2"
                >
                  Open
                </a>
                {embed ? (
                  <button
                    type="button"
                    className="text-[11px] text-white/55 hover:text-white"
                    onClick={() => setExpanded(open ? null : item.url)}
                  >
                    {open ? "Hide video" : "Preview"}
                  </button>
                ) : null}
              </div>
              {open && embed ? (
                <iframe
                  src={embed}
                  title="YouTube preview"
                  loading="lazy"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                  className="mt-2 aspect-video w-full rounded-lg border-0"
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function linkPreviewsFromText(text: string): LinkPreviewItem[] {
  return extractLinks(text)
    .flatMap((link) => (link.url ? [{ url: link.url, kind: youtubeEmbedUrl(link.url) ? "youtube" as const : "web" as const }] : []));
}

export function useMessageLinkPreviews(texts: readonly string[]) {
  return useMemo(() => {
    const seen = new Set<string>();
    const items: LinkPreviewItem[] = [];
    for (const text of texts) {
      for (const item of linkPreviewsFromText(text)) {
        if (seen.has(item.url)) continue;
        seen.add(item.url);
        items.push(item);
        if (items.length >= 8) return items;
      }
    }
    return items;
  }, [texts]);
}
