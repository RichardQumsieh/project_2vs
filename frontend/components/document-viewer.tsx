"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { buildHtmlDocPage, buildPdfPage } from "@/lib/docs/doc-pages";
import { docErrorKey, docText, formatBytes } from "@/lib/docs/strings";
import type { DocPreview } from "@/lib/docs/types";
import { useI18n } from "@/lib/i18n/locale";

/**
 * Secure in-browser document preview. The decrypted bytes never leave the page: DOCX/ODT HTML and
 * the pdf.js viewer render inside sandboxed iframes (no same-origin, no network via CSP, no
 * navigation); slides, sheets and text are plain React.
 */
export function DocumentViewer({ name, mime, size, load, onClose }: {
  name: string;
  mime: string;
  size: number;
  load: () => Promise<Uint8Array>;
  onClose: () => void;
}) {
  const { locale } = useI18n();
  const L = (key: Parameters<typeof docText>[1], vars?: Record<string, string | number>) => docText(locale === "ar" ? "ar" : "en", key, vars);
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; preview: DocPreview }>({ kind: "loading" });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const lib = await import("@/lib/docs/preview");
        if (size > lib.DOC_LIMITS.maxFileBytes) throw new lib.DocError("too_large");
        const bytes = await load();
        const preview = await lib.buildDocPreview(bytes, { name, mime });
        if (alive) setState({ kind: "ready", preview });
      } catch (error) {
        const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "failed";
        if (alive) setState({ kind: "error", message: L(docErrorKey(code)) });
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, mime, size]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function copy() {
    if (state.kind !== "ready") return;
    const { previewPlainText } = await import("@/lib/docs/preview");
    await navigator.clipboard.writeText(previewPlainText(state.preview, 400_000));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  const canCopy = state.kind === "ready" && state.preview.kind !== "pdf" && state.preview.kind !== "unsupported";
  return (
    <div role="dialog" aria-modal="true" aria-label={name} className="fixed inset-0 z-50 flex flex-col bg-background">
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <button type="button" onClick={onClose} aria-label={L("close")} className="rounded-md px-3 py-2 text-sm font-medium hover:bg-muted">✕</button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold" dir="auto">{name}</p>
          <p className="truncate text-xs opacity-60">{formatBytes(size)} · {L("secureBadge")}</p>
        </div>
        {canCopy ? <button type="button" onClick={() => void copy()} className="rounded-md px-3 py-2 text-sm hover:bg-muted">{copied ? L("copied") : L("copy")}</button> : null}
      </header>
      <div className="min-h-0 flex-1 overflow-auto">
        {state.kind === "loading" ? <p className="p-8 text-center text-sm opacity-70">{L("loading")}</p> : null}
        {state.kind === "error" ? <div className="p-8 text-center"><p className="font-semibold">{L("cantPreview")}</p><p className="mt-2 text-sm opacity-70">{state.message}</p></div> : null}
        {state.kind === "ready" ? <PreviewBody preview={state.preview} name={name} size={size} L={L} dark={typeof document !== "undefined" && document.documentElement.classList.contains("dark")} rtl={locale === "ar"} /> : null}
      </div>
    </div>
  );
}

type Translate = (key: Parameters<typeof docText>[1], vars?: Record<string, string | number>) => string;

function PreviewBody({ preview, name, size, L, dark, rtl }: { preview: DocPreview; name: string; size: number; L: Translate; dark: boolean; rtl: boolean }) {
  const [sheet, setSheet] = useState(0);
  const [query, setQuery] = useState("");
  const frame = useRef<HTMLIFrameElement | null>(null);
  const pdfPage = useMemo(() => preview.kind === "pdf"
    ? buildPdfPage({ dark, rtl }, { page: L("page"), of: L("of"), prev: L("previous"), next: L("next"), zoomIn: L("zoomIn"), zoomOut: L("zoomOut"), loading: L("loading"), tooManyPages: L("tooManyPages") })
    : "",
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [preview, dark, rtl]);

  useEffect(() => {
    if (preview.kind !== "pdf") return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { sophiaDoc?: { t?: string } } | null;
      if (data?.sophiaDoc?.t === "ready") {
        const copy = preview.bytes.slice().buffer;
        frame.current?.contentWindow?.postMessage({ sophiaPdf: copy }, "*", [copy]);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [preview]);

  if (preview.kind === "pdf") {
    return <iframe ref={frame} title={name} sandbox="allow-scripts" srcDoc={pdfPage} className="h-full w-full border-0" />;
  }
  if (preview.kind === "html") {
    return <iframe title={name} sandbox="" srcDoc={buildHtmlDocPage(preview.html, { dark, rtl })} className="h-full w-full border-0" />;
  }
  if (preview.kind === "text") {
    const needle = query.trim().toLowerCase();
    const count = needle ? preview.text.toLowerCase().split(needle).length - 1 : 0;
    return (
      <div className="p-3">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={L("searchPlaceholder")} aria-label={L("search")} className="mb-2 w-full rounded-md border bg-transparent px-3 py-2 text-sm" />
        {needle ? <p className="mb-2 text-xs opacity-60">{count ? count + "" : L("noMatches")}</p> : null}
        {preview.truncated ? <p className="mb-2 text-xs">{L("truncatedText")}</p> : null}
        <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5" dir="auto">{preview.text}</pre>
      </div>
    );
  }
  if (preview.kind === "slides") {
    return (
      <div className="mx-auto max-w-3xl space-y-3 p-3">
        {preview.slides.map((s) => (
          <section key={s.index} className="rounded-xl border p-4">
            <p className="text-xs uppercase opacity-50">{L("slide")} {s.index}</p>
            <h3 className="mt-1 text-lg font-bold" dir="auto">{s.title || L("untitledSlide")}</h3>
            {s.blocks.map((b, i) => <p key={i} dir="auto" className="mt-1 text-sm" style={{ paddingInlineStart: b.level * 16 }}>{b.bullet ? "• " : ""}{b.text}</p>)}
            {s.tables.map((t, ti) => <div key={ti} className="mt-2 overflow-x-auto"><table className="border-collapse text-xs"><tbody>{t.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci} className="border px-2 py-1">{c}</td>)}</tr>)}</tbody></table></div>)}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {s.images.map((src, i) => <img key={i} src={src} alt="" className="mt-2 max-h-64 rounded" />)}
            {s.notes ? <p className="mt-3 rounded-md bg-muted p-2 text-xs"><strong>{L("notes")}: </strong>{s.notes}</p> : null}
          </section>
        ))}
        {preview.truncated ? <p className="text-center text-xs">{L("truncatedSlides")}</p> : null}
      </div>
    );
  }
  if (preview.kind === "sheets") {
    const current = preview.sheets[Math.min(sheet, preview.sheets.length - 1)]!;
    return (
      <div className="p-3">
        {preview.sheets.length > 1 ? <div className="mb-2 flex flex-wrap gap-2">{preview.sheets.map((s, i) => <button key={i} type="button" onClick={() => setSheet(i)} className={"rounded-full border px-3 py-1 text-sm " + (i === sheet ? "bg-primary text-primary-foreground" : "")}>{s.name}</button>)}</div> : null}
        <div className="overflow-auto"><table className="border-collapse text-xs"><tbody>{current.rows.map((r, ri) => <tr key={ri}><th className="border bg-muted px-2 py-1 font-normal opacity-60">{ri + 1}</th>{Array.from({ length: Math.max(current.totalCols, r.length) }, (_, ci) => <td key={ci} className="max-w-[260px] border px-2 py-1" dir="auto">{r[ci] ?? ""}</td>)}</tr>)}</tbody></table></div>
        <p className="mt-2 text-center text-xs opacity-60">{L("rows", { n: current.totalRows.toLocaleString() })}{current.truncated || preview.truncated ? " · " + L("truncatedSheet") : ""}</p>
      </div>
    );
  }
  return (
    <div className="p-8 text-center">
      <p className="font-semibold">{L("cantPreview")}</p>
      <p className="mt-2 text-sm opacity-70">{preview.reason === "legacy_office" ? L("legacyOffice") : L("unsupported")}</p>
      <p className="mt-3 text-xs opacity-60">{name} · {preview.typeLabel} · {formatBytes(size)}</p>
    </div>
  );
}
