import { bytesToBase64 } from "./base64";
import { DOC_LIMITS, DocError } from "./limits";
import { imageMimeForPath, parseRels, relIdOf, relsPathFor, resolvePartPath } from "./ooxml";
import type { Slide, SlideBlock } from "./types";
import { type XNode, childrenNamed, findAll, firstChild, parseXml, textOf } from "./xml-lite";
import { type SafeZip, openZipSafe } from "./zip-safe";

function paragraphText(p: XNode): string {
  let s = "";
  for (const c of p.children) {
    if (c.name === "r" || c.name === "fld") s += textOf(firstChild(c, "t"));
    else if (c.name === "br") s += "\n";
  }
  return s;
}

function placeholderOf(sp: XNode): { type: string } | null {
  const ph = firstChild(firstChild(firstChild(sp, "nvSpPr"), "nvPr"), "ph");
  if (!ph) return null;
  return { type: ph.attrs.type ?? "body" };
}

type Collected = { title: string; blocks: SlideBlock[]; tables: string[][][]; picRels: string[] };

function collect(node: XNode, acc: Collected, notesMode: boolean) {
  for (const child of node.children) {
    if (child.name === "sp") {
      const ph = placeholderOf(child);
      if (ph && ["sldNum", "dt", "ftr", "hdr", "sldImg"].includes(ph.type)) continue;
      if (notesMode && (!ph || ph.type !== "body")) continue;
      const isTitle = ph?.type === "title" || ph?.type === "ctrTitle";
      const isBody = ph !== null && !isTitle && ph.type !== "subTitle";
      const paras = childrenNamed(firstChild(child, "txBody"), "p");
      const lines: string[] = [];
      for (const p of paras) {
        const text = paragraphText(p).replace(/\u000b/g, "\n").trim();
        if (!text) continue;
        if (isTitle) { lines.push(text); continue; }
        const pPr = firstChild(p, "pPr");
        const hasBullet = !!(firstChild(pPr, "buChar") || firstChild(pPr, "buAutoNum"));
        const noBullet = !!firstChild(pPr, "buNone");
        acc.blocks.push({ text, level: Math.min(8, Math.max(0, Number(pPr?.attrs.lvl ?? 0) || 0)), bullet: hasBullet || (isBody && !noBullet) });
      }
      if (isTitle && lines.length) acc.title = acc.title ? acc.title + " " + lines.join(" ") : lines.join(" ");
    } else if (child.name === "graphicFrame") {
      for (const tbl of findAll(child, "tbl")) {
        const rows: string[][] = [];
        for (const tr of childrenNamed(tbl, "tr")) {
          rows.push(childrenNamed(tr, "tc").map((tc) => childrenNamed(firstChild(tc, "txBody"), "p").map(paragraphText).filter(Boolean).join(" ").trim()));
          if (rows.length >= 200) break;
        }
        if (rows.length) acc.tables.push(rows);
      }
    } else if (child.name === "pic") {
      const blip = findAll(child, "blip")[0];
      const rid = relIdOf(blip, "embed");
      if (rid) acc.picRels.push(rid);
    } else if (child.name === "grpSp" || child.name === "spTree") {
      collect(child, acc, notesMode);
    }
  }
}

function slideOrder(presentation: XNode, rels: Map<string, { target: string }>): string[] {
  const out: string[] = [];
  for (const id of findAll(presentation, "sldId")) {
    const rid = relIdOf(id);
    const rel = rid ? rels.get(rid) : undefined;
    if (rel) out.push(resolvePartPath("ppt/presentation.xml", rel.target));
  }
  return out;
}

export type PptxResult = { slides: Slide[]; totalSlides: number; truncated: boolean };

export async function extractPptx(bytes: Uint8Array): Promise<PptxResult> {
  const zip = await openZipSafe(bytes);
  return extractPptxFromZip(zip);
}

export async function extractPptxFromZip(zip: SafeZip): Promise<PptxResult> {
  if (!zip.has("ppt/presentation.xml")) throw new DocError("corrupt");
  let order: string[] = [];
  try {
    const presentation = parseXml(await zip.readText("ppt/presentation.xml"));
    const relsPart = zip.has("ppt/_rels/presentation.xml.rels") ? parseRels(parseXml(await zip.readText("ppt/_rels/presentation.xml.rels"))) : new Map();
    order = slideOrder(presentation, relsPart);
  } catch (error) {
    if (error instanceof DocError && error.code !== "corrupt") throw error;
  }
  const slideNames = zip.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  if (order.length === 0 || order.some((p) => !zip.has(p))) {
    order = slideNames.sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
  }
  const totalSlides = order.length;
  const wanted = order.slice(0, DOC_LIMITS.maxSlides);
  const slides: Slide[] = [];
  let imageBytes = 0;
  let imageCount = 0;
  for (let index = 0; index < wanted.length; index++) {
    const part = wanted[index]!;
    const root = parseXml(await zip.readText(part));
    const acc: Collected = { title: "", blocks: [], tables: [], picRels: [] };
    const tree = findAll(root, "spTree")[0];
    if (tree) collect(tree, acc, false);
    const relsName = relsPathFor(part);
    const rels = zip.has(relsName) ? parseRels(parseXml(await zip.readText(relsName))) : new Map();
    const images: string[] = [];
    for (const rid of acc.picRels) {
      const rel = rels.get(rid);
      if (!rel || rel.external) continue;
      const target = resolvePartPath(part, rel.target);
      const mime = imageMimeForPath(target);
      const info = zip.entries.find((e) => e.name === target);
      if (!mime || !info) continue;
      if (info.uncompressed > DOC_LIMITS.maxImageBytes || imageBytes + info.uncompressed > DOC_LIMITS.maxTotalImageBytes || imageCount >= DOC_LIMITS.maxSlideImages) continue;
      const data = await zip.readBytes(target, DOC_LIMITS.maxImageBytes);
      imageBytes += data.length;
      imageCount += 1;
      images.push("data:" + mime + ";base64," + bytesToBase64(data));
    }
    let notes = "";
    for (const rel of rels.values()) {
      if (!rel.type.endsWith("/notesSlide")) continue;
      const notesPart = resolvePartPath(part, rel.target);
      if (!zip.has(notesPart)) continue;
      const notesRoot = parseXml(await zip.readText(notesPart));
      const nacc: Collected = { title: "", blocks: [], tables: [], picRels: [] };
      const ntree = findAll(notesRoot, "spTree")[0];
      if (ntree) collect(ntree, nacc, true);
      notes = nacc.blocks.map((b) => b.text).join("\n");
    }
    slides.push({ index: index + 1, title: acc.title, blocks: acc.blocks, tables: acc.tables, images, notes });
  }
  return { slides, totalSlides, truncated: totalSlides > wanted.length };
}
