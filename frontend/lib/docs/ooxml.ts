import { type XNode, attrLocal } from "./xml-lite";

export type Relationship = { id: string; type: string; target: string; external: boolean };

/** Parses a *.rels part into id → relationship. */
export function parseRels(root: XNode): Map<string, Relationship> {
  const map = new Map<string, Relationship>();
  for (const node of root.children) {
    if (node.name !== "Relationship") continue;
    const id = node.attrs.Id;
    if (!id) continue;
    map.set(id, { id, type: node.attrs.Type ?? "", target: node.attrs.Target ?? "", external: node.attrs.TargetMode === "External" });
  }
  return map;
}

/** Resolves a relationship target against the part that owns it ("ppt/slides/slide1.xml" + "../media/a.png"). */
export function resolvePartPath(ownerPart: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const base = ownerPart.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "." || seg === "") continue;
    if (seg === "..") base.pop();
    else base.push(seg);
  }
  return base.join("/");
}

export function relsPathFor(part: string): string {
  const i = part.lastIndexOf("/");
  return part.slice(0, i + 1) + "_rels/" + part.slice(i + 1) + ".rels";
}

/** The relationship-id attribute of a node (r:id / r:embed), whatever prefix the file chose. */
export function relIdOf(node: XNode | undefined, local: "id" | "embed" = "id"): string | undefined {
  if (!node) return undefined;
  for (const key of Object.keys(node.attrs)) if (key.endsWith(":" + local)) return node.attrs[key];
  return local === "id" ? undefined : attrLocal(node, local);
}

export function imageMimeForPath(path: string): string | null {
  const m = /\.([a-zA-Z0-9]+)$/.exec(path);
  switch (m?.[1]?.toLowerCase()) {
    case "png": return "image/png";
    case "jpg": case "jpeg": return "image/jpeg";
    case "gif": return "image/gif";
    case "webp": return "image/webp";
    default: return null; // emf, wmf, svg, tiff... are never rendered
  }
}
