import { describe, expect, it } from "vitest";
import { layerOffset, pinchLayer } from "./glow-layout";
import {
  MAX_STROKE_NUMBERS,
  SNAP_PX,
  activeMentionQuery,
  afterGlowRemoved,
  applyGesture,
  clampTransform,
  defaultTextTransform,
  inTrashZone,
  layerBand,
  insertMention,
  legacyCaptionTransform,
  limitStrokes,
  linkHref,
  linksIn,
  mentionMatches,
  mentionsFromText,
  momentsGlowRows,
  normalizeAngle,
  quantizeStroke,
  resolveCaptionTransform,
  resolveTextTransform,
  richSegments,
  snapTransform,
  strokePath,
} from "./glow-layout";
import { DEFAULT_GLOW_DESIGN, normalizeFeed, withDesignDefaults, type GlowItem, type GlowPersonRow } from "./glows-model";

const canvas = { width: 400, height: 800 };

describe("caption transform", () => {
  it("moves by pixels as fractions of the canvas, pinches and rotates", () => {
    const next = applyGesture({ x: 0.5, y: 0.5, scale: 1, rotate: 0 }, { dx: 40, dy: -80, scale: 1.5, rotation: Math.PI / 4 }, canvas);
    expect(next.x).toBeCloseTo(0.6);
    expect(next.y).toBeCloseTo(0.4);
    expect(next.scale).toBeCloseTo(1.5);
    expect(next.rotate).toBeCloseTo(45);
  });

  it("keeps the text on the canvas and the size within limits", () => {
    const next = applyGesture({ x: 0.9, y: 0.1, scale: 3, rotate: 170 }, { dx: 400, dy: -400, scale: 5, rotation: Math.PI / 6 }, canvas);
    expect(next.x).toBe(0.97);
    expect(next.y).toBe(0.03);
    expect(next.scale).toBe(4);
    expect(next.rotate).toBeCloseTo(-160);
    expect(clampTransform({ x: Number.NaN, y: 2, scale: 0, rotate: 720 })).toEqual({ x: 0.5, y: 0.97, scale: 0.35, rotate: 0 });
  });

  it("normalizes angles into (-180, 180]", () => {
    expect(normalizeAngle(190)).toBe(-170);
    expect(normalizeAngle(-190)).toBe(170);
    expect(normalizeAngle(180)).toBe(180);
    expect(normalizeAngle(-360)).toBe(0);
  });

  it("snaps to the centre lines and to level, and reports it", () => {
    const near = snapTransform({ x: 0.5 + (SNAP_PX - 2) / 400, y: 0.5 - 4 / 800, scale: 1.2, rotate: 3 }, canvas);
    expect(near.transform).toEqual({ x: 0.5, y: 0.5, scale: 1.2, rotate: 0 });
    expect(near).toMatchObject({ snapX: true, snapY: true, snapRotate: true });
    const far = snapTransform({ x: 0.3, y: 0.7, scale: 1, rotate: 20 }, canvas);
    expect(far.transform).toEqual({ x: 0.3, y: 0.7, scale: 1, rotate: 20 });
    expect(far).toMatchObject({ snapX: false, snapY: false, snapRotate: false });
  });

  it("detects the trash target near the bottom centre", () => {
    expect(inTrashZone({ x: 200, y: 690 }, canvas)).toBe(true);
    expect(inTrashZone({ x: 200, y: 400 }, canvas)).toBe(false);
    expect(inTrashZone({ x: 40, y: 690 }, canvas)).toBe(false);
  });

  it("renders Glows from older builds where they used to be", () => {
    expect(resolveTextTransform(DEFAULT_GLOW_DESIGN)).toEqual({ x: 0.5, y: 0.5, scale: 1, rotate: 0 });
    expect(resolveCaptionTransform({ captionTransform: null, captionPosition: "top" })).toEqual(legacyCaptionTransform("top"));
    expect(resolveCaptionTransform({ captionTransform: null, captionPosition: "bottom" }).y).toBeGreaterThan(0.75);
    expect(resolveCaptionTransform({ captionTransform: { x: 0.2, y: 0.3, scale: 2, rotate: -15 }, captionPosition: "bottom" })).toEqual({ x: 0.2, y: 0.3, scale: 2, rotate: -15 });
    expect(defaultTextTransform("vice-city").y).toBeLessThan(0.3);
  });

  it("fills design fields older payloads don't have", () => {
    const legacy = { text: "hi", font: "neon", textColor: "#FFFFFF", align: "center", caption: "", captionAnimation: "fade", captionPosition: "bottom", captionColor: "#FFFFFF", background: "aurora", palette: [], stickers: [], mentionUserId: null, link: "https://a.com" } as never;
    const design = withDesignDefaults(legacy);
    expect(design.textTransform).toBeNull();
    expect(design.captionTransform).toBeNull();
    expect(design.strokes).toEqual([]);
    expect(design.mentions).toEqual([]);
    expect(design.textAnimation).toBe("none");
    expect(design.link).toBe("https://a.com");
    const feed = normalizeFeed({ mine: [{ id: "g", design: legacy } as unknown as GlowItem], people: [] });
    expect(feed.mine[0]!.design.strokes).toEqual([]);
  });
});

describe("links and mentions in text", () => {
  it("finds https, www and bare .com links and trims trailing punctuation", () => {
    const segments = richSegments("See https://sophia.app/glow?x=1, www.example.org and news.bbc.co.uk!");
    const links = segments.filter((s) => s.kind === "link");
    expect(links.map((s) => s.text)).toEqual(["https://sophia.app/glow?x=1", "www.example.org", "news.bbc.co.uk"]);
    expect(links.map((s) => (s.kind === "link" ? s.href : ""))).toEqual(["https://sophia.app/glow?x=1", "https://www.example.org/", "https://news.bbc.co.uk/"]);
    expect(segments.map((s) => s.text).join("")).toBe("See https://sophia.app/glow?x=1, www.example.org and news.bbc.co.uk!");
  });

  it("upgrades http and keeps balanced brackets", () => {
    expect(linksIn("(read http://example.com/wiki/A_(b))")[0]).toEqual({ text: "http://example.com/wiki/A_(b)", href: "https://example.com/wiki/A_(b)" });
    expect(linksIn("(google.com)")[0]!.text).toBe("google.com");
  });

  it("ignores emails, decimals, abbreviations and unsafe schemes", () => {
    expect(richSegments("mail me@site.com about 1.5 e.g. this").every((s) => s.kind === "text")).toBe(true);
    expect(linkHref("javascript:alert(1)")).toBeNull();
    expect(linkHref("https://user:pw@evil.com")).toBeNull();
    expect(linksIn("ftp://files.com").length).toBe(0);
  });

  it("finds @mentions at word starts only", () => {
    const segments = richSegments("Hey @sara_k and @Omar! not a@b.com");
    expect(segments.filter((s) => s.kind === "mention").map((s) => (s.kind === "mention" ? s.username : ""))).toEqual(["sara_k", "Omar"]);
  });

  it("works around Arabic text", () => {
    const segments = richSegments("شوفوا sophia.app يا @rami");
    expect(segments.map((s) => s.kind)).toEqual(["text", "link", "text", "mention"]);
  });

  it("opens the mention list while typing after @ and inserts the pick", () => {
    expect(activeMentionQuery("Hi @sa", 6)).toEqual({ start: 3, query: "sa" });
    expect(activeMentionQuery("@", 1)).toEqual({ start: 0, query: "" });
    expect(activeMentionQuery("mail a@b", 8)).toBeNull();
    expect(activeMentionQuery("Hi @sa now", 10)).toBeNull();
    expect(insertMention("Hi @sa", 3, 6, "sara_k")).toEqual({ text: "Hi @sara_k ", caret: 11 });
    expect(insertMention("Hi @sa there", 3, 6, "sara_k")).toEqual({ text: "Hi @sara_k there", caret: 10 });
  });

  it("matches contacts by username or name and keeps only real mentions", () => {
    const people = [
      { id: "1", username: "sara_k", displayName: "Sara Khalil" },
      { id: "2", username: "omar", displayName: "Omar" },
      { id: "3", username: "kareem", displayName: "Sara's brother" },
    ];
    expect(mentionMatches(people, "sa").map((p) => p.id)).toEqual(["1", "3"]);
    expect(mentionMatches(people, "kh").map((p) => p.id)).toEqual(["1"]);
    expect(mentionMatches(people, "").length).toBe(3);
    expect(mentionsFromText(["Hi @Sara_K and @omar", "@sara_k again @stranger"], people)).toEqual([{ userId: "1", username: "sara_k" }, { userId: "2", username: "omar" }]);
  });
});

describe("drawing strokes", () => {
  it("quantizes to a 0..1000 grid and drops tiny moves", () => {
    const points = quantizeStroke([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 200, y: 400 }, { x: 400, y: 800 }], canvas);
    expect(points).toEqual([0, 0, 500, 500, 1000, 1000]);
    expect(quantizeStroke([{ x: 100, y: 100 }], canvas)).toEqual([250, 125, 250, 125]);
    expect(quantizeStroke(Array.from({ length: 2000 }, (_, i) => ({ x: i % 400, y: i / 3 })), canvas).length).toBeLessThanOrEqual(MAX_STROKE_NUMBERS);
  });

  it("draws the same path at any canvas size", () => {
    expect(strokePath([0, 0, 500, 500, 1000, 1000], { width: 200, height: 400 })).toBe("M0.0 0.0 Q100.0 200.0 150.0 300.0 L200.0 400.0");
    expect(strokePath([], canvas)).toBe("");
  });

  it("keeps strokes within the server limits", () => {
    const many = Array.from({ length: 60 }, () => ({ color: "#FFFFFF", width: 20, points: Array.from({ length: 400 }, (_, i) => i) }));
    const kept = limitStrokes(many);
    expect(kept.length).toBe(20);
    expect(kept.reduce((n, s) => n + s.points.length, 0)).toBeLessThanOrEqual(8000);
    expect(limitStrokes([{ color: "#FFFFFF", width: 9, points: [1] }])).toEqual([]);
  });
});

function glow(id: string, author: string, createdAt = "2026-12-15T10:00:00.000Z"): GlowItem {
  return { id, authorUserId: author, kind: "text", audience: "contacts", design: DEFAULT_GLOW_DESIGN, status: "live", media: null, createdAt, expiresAt: "2026-12-16T10:00:00.000Z" };
}
const me = { id: "me", username: "richard", displayName: "Richard", avatarUrl: null };
const friend = (id: string, glows: GlowItem[], allSeen = false): GlowPersonRow => ({ person: { id, username: id, displayName: null, avatarUrl: null }, glows, allSeen, latestAt: glows[glows.length - 1]?.createdAt ?? null });

describe("Moments Glow grid", () => {
  it("shows your own Glow even when no contact has one (the empty state bug)", () => {
    const rows = momentsGlowRows({ mine: [glow("a", "me")], people: [] }, me);
    expect(rows.length).toBe(1);
    expect(rows[0]!.person.id).toBe("me");
    expect(rows[0]!.latestAt).toBe("2026-12-15T10:00:00.000Z");
  });

  it("puts yours first, then contacts in feed order, skipping empty rows", () => {
    const rows = momentsGlowRows({ mine: [glow("a", "me")], people: [friend("sara", [glow("b", "sara")]), friend("omar", []), friend("rami", [glow("c", "rami")], true)] }, me);
    expect(rows.map((r) => r.person.id)).toEqual(["me", "sara", "rami"]);
  });

  it("shows contacts when you have none, and nothing only when nobody has a Glow", () => {
    expect(momentsGlowRows({ mine: [], people: [friend("sara", [glow("b", "sara")])] }, me).map((r) => r.person.id)).toEqual(["sara"]);
    expect(momentsGlowRows({ mine: [], people: [] }, me)).toEqual([]);
    expect(momentsGlowRows(null, me)).toEqual([]);
  });
});

describe("deleting a Glow in the viewer", () => {
  it("stays on the row when Glows remain and closes when it was the last", () => {
    const rows = [friend("me", [glow("a", "me"), glow("b", "me"), glow("c", "me")])];
    const after = afterGlowRemoved(rows, 0, "c", 2);
    expect(after.close).toBe(false);
    expect(after.rows[0]!.glows.map((g) => g.id)).toEqual(["a", "b"]);
    expect(after.glowIndex).toBe(1);
    expect(afterGlowRemoved([friend("me", [glow("a", "me")])], 0, "a", 0).close).toBe(true);
    expect(afterGlowRemoved(rows, 5, "a", 0).close).toBe(true);
  });
});

describe("layer band", () => {
  it("centres a placed layer on its y in a box tall enough that captions are never measured 0 px tall", () => {
    const canvas = { width: 400, height: 800 };
    const band = layerBand(0.25, canvas);
    expect(band.height).toBe(1600);
    expect(band.top + band.height / 2).toBe(200);
  });
});

describe("caption pinch and drag (transform-only)", () => {
  it("moves by translation from the canvas centre", () => {
    expect(layerOffset(0.5, 0.5, { width: 400, height: 700 })).toEqual({ translateX: 0, translateY: 0 });
    expect(layerOffset(0.75, 0.25, { width: 400, height: 700 })).toEqual({ translateX: 100, translateY: -175 });
  });
  it("scales from the starting size and is never stuck at 1", () => {
    expect(pinchLayer({ scale: 1, rotate: 0 }, 2, 0).scale).toBe(2);
    expect(pinchLayer({ scale: 2, rotate: 0 }, 1.5, 0).scale).toBe(3);
    expect(pinchLayer({ scale: 1, rotate: 0 }, 100, 0).scale).toBe(4);
    expect(pinchLayer({ scale: 1, rotate: 0 }, 0.01, 0).scale).toBe(0.35);
    expect(pinchLayer({ scale: 1.4, rotate: 0 }, Number.NaN, 0).scale).toBe(1.4);
  });
  it("turns with two fingers and snaps to level", () => {
    expect(pinchLayer({ scale: 1, rotate: 0 }, 1, Math.PI / 2).rotate).toBeCloseTo(90);
    const near = pinchLayer({ scale: 1, rotate: 10 }, 1, (-8 * Math.PI) / 180);
    expect(near.rotate).toBe(0);
    expect(near.level).toBe(true);
  });
});
