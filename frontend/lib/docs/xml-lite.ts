import { DOC_LIMITS, DocError } from "./limits";

/** A tiny, non-validating XML reader for OOXML/ODF parts. No DTD, no external entities, no network. */
export type XNode = {
  /** Local name (namespace prefix removed). */
  name: string;
  /** Attributes by their full (prefixed) name. */
  attrs: Record<string, string>;
  children: XNode[];
  /** Text content, only on "#text" nodes. */
  text?: string;
};

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeXmlEntities(value: string): string {
  if (value.indexOf("&") === -1) return value;
  return value.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,6});/g, (whole, body: string) => {
    if (body[0] === "#") {
      const cp = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff) || cp === 0) return "";
      return String.fromCodePoint(cp);
    }
    return NAMED[body] ?? whole;
  });
}

function localName(name: string): string {
  const i = name.indexOf(":");
  return i === -1 ? name : name.slice(i + 1);
}

const ATTR = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTR.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR.exec(source))) attrs[m[1]!] = decodeXmlEntities(m[2] ?? m[3] ?? "");
  return attrs;
}

export function parseXml(xml: string): XNode {
  if (xml.length > DOC_LIMITS.maxXmlBytes) throw new DocError("too_complex");
  const root: XNode = { name: "#root", attrs: {}, children: [] };
  const stack: XNode[] = [root];
  let nodes = 0;
  let i = 0;
  const n = xml.length;
  if (xml.charCodeAt(0) === 0xfeff) i = 1;
  while (i < n) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) {
      pushText(xml.slice(i));
      break;
    }
    if (lt > i) pushText(xml.slice(i, lt));
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      if (end === -1) throw new DocError("corrupt");
      i = end + 3;
    } else if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (end === -1) throw new DocError("corrupt");
      pushRaw(xml.slice(lt + 9, end));
      i = end + 3;
    } else if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt + 2);
      if (end === -1) throw new DocError("corrupt");
      i = end + 2;
    } else if (xml.startsWith("<!", lt)) {
      // DOCTYPE and friends are skipped without ever expanding entities (no billion-laughs).
      let depth = 0;
      let j = lt + 2;
      for (; j < n; j++) {
        const c = xml[j];
        if (c === "[") depth += 1;
        else if (c === "]") depth -= 1;
        else if (c === ">" && depth <= 0) break;
      }
      if (j >= n) throw new DocError("corrupt");
      i = j + 1;
    } else if (xml[lt + 1] === "/") {
      const end = xml.indexOf(">", lt + 2);
      if (end === -1) throw new DocError("corrupt");
      if (stack.length > 1) stack.pop();
      i = end + 1;
    } else {
      let j = lt + 1;
      let quote = "";
      for (; j < n; j++) {
        const c = xml[j]!;
        if (quote) { if (c === quote) quote = ""; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === ">") break;
      }
      if (j >= n) throw new DocError("corrupt");
      let inner = xml.slice(lt + 1, j);
      const selfClosing = inner.endsWith("/");
      if (selfClosing) inner = inner.slice(0, -1);
      const space = inner.search(/\s/);
      const tag = space === -1 ? inner : inner.slice(0, space);
      const node: XNode = { name: localName(tag), attrs: space === -1 ? {} : parseAttrs(inner.slice(space)), children: [] };
      nodes += 1;
      if (nodes > DOC_LIMITS.maxXmlNodes) throw new DocError("too_complex");
      stack[stack.length - 1]!.children.push(node);
      if (!selfClosing) {
        stack.push(node);
        if (stack.length > DOC_LIMITS.maxXmlDepth) throw new DocError("too_complex");
      }
      i = j + 1;
    }
  }
  function pushText(raw: string) {
    if (raw.length === 0) return;
    pushRaw(decodeXmlEntities(raw));
  }
  function pushRaw(text: string) {
    nodes += 1;
    if (nodes > DOC_LIMITS.maxXmlNodes) throw new DocError("too_complex");
    stack[stack.length - 1]!.children.push({ name: "#text", attrs: {}, children: [], text });
  }
  const first = root.children.find((c) => c.name !== "#text");
  if (!first) throw new DocError("corrupt");
  return first;
}

export function childrenNamed(node: XNode | undefined, name: string): XNode[] {
  return node ? node.children.filter((c) => c.name === name) : [];
}

export function firstChild(node: XNode | undefined, name: string): XNode | undefined {
  return node?.children.find((c) => c.name === name);
}

/** Depth-first search for every descendant with this local name (not descending into matches). */
export function findAll(node: XNode | undefined, name: string, out: XNode[] = []): XNode[] {
  if (!node) return out;
  for (const child of node.children) {
    if (child.name === name) out.push(child);
    else findAll(child, name, out);
  }
  return out;
}

/** Concatenated text of a node. */
export function textOf(node: XNode | undefined): string {
  if (!node) return "";
  if (node.name === "#text") return node.text ?? "";
  let s = "";
  for (const c of node.children) s += textOf(c);
  return s;
}

/** Attribute value by local name, whatever its prefix (e.g. "id" finds r:id). */
export function attrLocal(node: XNode | undefined, local: string): string | undefined {
  if (!node) return undefined;
  for (const key of Object.keys(node.attrs)) {
    if (key === local || key.endsWith(":" + local)) return node.attrs[key];
  }
  return undefined;
}
