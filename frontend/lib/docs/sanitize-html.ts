import { DOC_LIMITS } from "./limits";
import { decodeXmlEntities } from "./xml-lite";

/**
 * Allowlist HTML sanitizer for document previews. It does not "clean" HTML by removing bad bits
 * from a DOM; it tokenizes the input and re-emits ONLY allowlisted tags with allowlisted
 * attributes, escaping all text. Scripts, styles, iframes, forms, SVG, event handlers, inline
 * styles, classes and every URL scheme except http(s)/mailto/tel are dropped. Images survive only
 * as inline raster data URIs. Output is always well-nested.
 */

const BLOCK = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "table", "thead", "tbody", "tfoot", "tr", "div", "hr", "br"]);
const ALLOWED = new Set(["a", "b", "strong", "i", "em", "u", "s", "strike", "del", "sub", "sup", "code", "br", "hr", "p", "div", "span", "blockquote", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "img"]);
const VOID = new Set(["br", "hr", "img"]);
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "template", "noscript", "textarea", "title", "xmp", "head", "frame", "frameset", "applet", "audio", "video", "canvas", "select", "button", "form", "link", "meta", "base"]);
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i;
const MAX_IMAGE_CHARS = Math.ceil(DOC_LIMITS.maxImageBytes * 1.4);

export type SanitizedHtml = { html: string; text: string; linkCount: number; truncated: boolean };

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Returns a normalized URL if its scheme is safe to show/open after confirmation, else null. */
export function safeLinkUrl(raw: string): string | null {
  const cleaned = raw.replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]+/g, "");
  if (cleaned.length === 0 || cleaned.length > 2048) return null;
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(cleaned);
  if (!match) return null; // relative links and fragments are meaningless inside a preview
  const scheme = match[1]!.toLowerCase();
  if (scheme !== "http" && scheme !== "https" && scheme !== "mailto" && scheme !== "tel") return null;
  return cleaned;
}

type Attr = { name: string; value: string };

function readAttrs(source: string): Attr[] {
  const attrs: Attr[] = [];
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) && attrs.length < 40) {
    attrs.push({ name: m[1]!.toLowerCase(), value: decodeXmlEntities(m[2] ?? m[3] ?? m[4] ?? "") });
  }
  return attrs;
}

function decodeHtmlText(value: string): string {
  return decodeXmlEntities(value).replace(/&nbsp;/g, "\u00a0");
}

export function sanitizeHtml(input: string, maxChars: number = DOC_LIMITS.maxHtmlChars): SanitizedHtml {
  const out: string[] = [];
  const text: string[] = [];
  const open: string[] = [];
  let length = 0;
  let linkCount = 0;
  let truncated = false;
  let i = 0;
  const n = input.length;

  const emit = (chunk: string) => { out.push(chunk); length += chunk.length; };
  const newline = () => { if (text.length && text[text.length - 1] !== "\n") text.push("\n"); };

  while (i < n) {
    if (length > maxChars) { truncated = true; break; }
    const lt = input.indexOf("<", i);
    if (lt === -1) {
      pushText(input.slice(i));
      break;
    }
    if (lt > i) pushText(input.slice(i, lt));
    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    const next = input[lt + 1] ?? "";
    if (!/[a-zA-Z/]/.test(next)) {
      // A stray "<" (or <! / <?): treat as text, never as markup.
      if (next === "!" || next === "?") {
        const end = input.indexOf(">", lt + 2);
        i = end === -1 ? n : end + 1;
      } else {
        pushText("<");
        i = lt + 1;
      }
      continue;
    }
    // Find the end of the tag, honouring quotes.
    let j = lt + 1;
    let quote = "";
    for (; j < n; j++) {
      const c = input[j]!;
      if (quote) { if (c === quote) quote = ""; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
    }
    if (j >= n) { i = n; break; }
    const inside = input.slice(lt + 1, j);
    i = j + 1;
    const closing = inside[0] === "/";
    const body = closing ? inside.slice(1) : inside;
    const nameMatch = /^([a-zA-Z][a-zA-Z0-9:-]*)/.exec(body);
    if (!nameMatch) continue;
    const tag = nameMatch[1]!.toLowerCase();

    if (!closing && DROP_WITH_CONTENT.has(tag)) {
      const selfClosed = body.trimEnd().endsWith("/");
      if (!selfClosed) {
        const closer = new RegExp("</" + tag + "[\\s>/]", "gi");
        closer.lastIndex = i;
        const found = closer.exec(input);
        if (!found) i = n;
        else { const end = input.indexOf(">", found.index); i = end === -1 ? n : end + 1; }
      }
      continue;
    }
    if (!ALLOWED.has(tag)) continue; // unknown tag: drop the tag, keep its text

    if (closing) {
      if (VOID.has(tag)) continue;
      const at = open.lastIndexOf(tag);
      if (at === -1) continue;
      while (open.length > at) emit("</" + open.pop() + ">");
      if (BLOCK.has(tag)) newline();
      continue;
    }

    const attrs = readAttrs(body.slice(nameMatch[0].length).replace(/\/\s*$/, ""));
    let rendered = "<" + tag;
    if (tag === "a") {
      const href = attrs.find((a) => a.name === "href");
      const safe = href ? safeLinkUrl(href.value) : null;
      if (safe) { rendered += ' href="' + escapeHtml(safe) + '" rel="noopener noreferrer nofollow"'; linkCount += 1; }
    } else if (tag === "img") {
      const src = attrs.find((a) => a.name === "src")?.value.replace(/\s+/g, "") ?? "";
      if (!DATA_IMAGE.test(src) || src.length > MAX_IMAGE_CHARS) continue;
      const alt = attrs.find((a) => a.name === "alt")?.value ?? "";
      rendered += ' src="' + src + '" alt="' + escapeHtml(alt.slice(0, 300)) + '"';
    } else if (tag === "td" || tag === "th") {
      for (const name of ["colspan", "rowspan"]) {
        const v = attrs.find((a) => a.name === name)?.value ?? "";
        if (/^\d{1,3}$/.test(v) && Number(v) >= 1 && Number(v) <= 100) rendered += " " + name + '="' + v + '"';
      }
    } else if (tag === "ol") {
      const v = attrs.find((a) => a.name === "start")?.value ?? "";
      if (/^\d{1,6}$/.test(v)) rendered += ' start="' + v + '"';
    }
    rendered += ">";
    if (VOID.has(tag)) {
      emit(rendered);
      if (tag === "br" || tag === "hr") text.push("\n");
      continue;
    }
    if (open.length >= 120) continue;
    if (BLOCK.has(tag)) newline();
    if (tag === "li") text.push("• ");
    open.push(tag);
    emit(rendered);
  }
  while (open.length) emit("</" + open.pop() + ">");

  function pushText(raw: string) {
    const decoded = decodeHtmlText(raw);
    if (decoded.length === 0) return;
    emit(escapeHtml(decoded));
    text.push(decoded);
  }

  const plain = text.join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { html: out.join(""), text: plain, linkCount, truncated };
}
