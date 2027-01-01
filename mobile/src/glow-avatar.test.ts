import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Node = { type: unknown; props: Record<string, any> };
const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  index: 0,
  effects: [] as (() => void)[],
}));

vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    default: actual,
    useState: (initial: unknown) => {
      const i = hooks.index++;
      if (!(i in hooks.states)) hooks.states[i] = initial;
      return [hooks.states[i], (value: unknown) => {
        hooks.states[i] = typeof value === "function" ? (value as (v: unknown) => unknown)(hooks.states[i]) : value;
      }];
    },
    useEffect: (effect: () => void) => { hooks.effects.push(effect); },
  };
});
vi.mock("react-native", () => ({ View: "View", Text: "Text" }));
vi.mock("expo-image", () => ({ Image: "Image" }));
vi.mock("./api", () => ({ API_URL: "https://api.example.com" }));

import { GlowAvatar } from "./glow-avatar";
import { glowAvatarInitial, normalizeFeed, resolveGlowAvatarUrl } from "./glows-model";

const base = "https://api.example.com";
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const person = { username: "lina", displayName: "Lina", avatarUrl: base + "/profile-images/" + id };

function render(p: { username: string; displayName: string | null; avatarUrl: string | null }): Node {
  hooks.index = 0;
  hooks.effects = [];
  const outer = GlowAvatar({ person: p, size: 36, radius: 12 }) as unknown as Node;
  const child = outer.props.children as Node;
  if (child && typeof child.type === "function") return (child.type as (props: unknown) => Node)(child.props);
  return child;
}

beforeEach(() => { hooks.states = []; hooks.index = 0; hooks.effects = []; vi.useRealTimers(); });

describe("Glow profile photos", () => {
  it("renders the photo instead of an initial", () => {
    const node = render(person);
    expect(node.type).toBe("Image");
    expect(node.props.source).toEqual({ uri: person.avatarUrl });
    expect(node.props.style).toMatchObject({ width: 36, height: 36 });
  });

  it("resolves relative uploaded photos", () => {
    const node = render({ ...person, avatarUrl: "/profile-images/" + id });
    expect(node.type).toBe("Image");
    expect(node.props.source.uri).toBe(person.avatarUrl);
  });

  it("shows an initial when the person has no photo", () => {
    for (const avatarUrl of [null, "", "   "]) {
      const node = render({ ...person, avatarUrl });
      expect(node.type).toBe("Text");
      expect(node.props.children).toBe("L");
    }
    expect(glowAvatarInitial({ displayName: null, username: "lina" })).toBe("L");
    expect(glowAvatarInitial({ displayName: "لين", username: "lina" })).toBe("ل");
    expect(glowAvatarInitial({ displayName: "🌟 Star", username: "star" })).toBe("🌟");
  });

  it("retries a failed photo once before falling back", () => {
    vi.useFakeTimers();
    let node = render(person);
    node.props.onError();
    node = render(person);
    expect(node.type).toBe("Image");
    hooks.effects.forEach((effect) => effect());
    vi.advanceTimersByTime(800);
    node = render(person);
    expect(node.type).toBe("Image");
    node.props.onError();
    node = render(person);
    expect(node.type).toBe("Text");
    expect(node.props.children).toBe("L");
    vi.useRealTimers();
  });

  it("keeps photos, including the signed-in person's, when normalizing the feed", () => {
    const me = { id: "me", ...person };
    const other = { id: "other", username: "omar", displayName: null, avatarUrl: null };
    const feed = normalizeFeed({ me, mine: [], people: [{ person: other, glows: [], allSeen: false, latestAt: null }] });
    expect(feed.me).toEqual(me);
    expect(feed.people[0]!.person).toEqual(other);
  });

  it("rejects unsafe or unsupported image addresses", () => {
    for (const value of ["javascript:alert(1)", "file:///tmp/a.jpg", "//evil.example/a.jpg", "data:image/svg+xml;base64,AAAA", "https://user:pass@example.com/a.jpg"]) {
      expect(resolveGlowAvatarUrl(value, base)).toBeNull();
    }
    expect(resolveGlowAvatarUrl("https://cdn.example.com/a.jpg", base)).toBe("https://cdn.example.com/a.jpg");
  });

  it("uses the shared photo in every mobile Glow screen", () => {
    const read = (name: string) => readFileSync(join(__dirname, name), "utf8");
    const viewer = read("glow-viewer.tsx");
    expect(viewer.match(/<GlowAvatar /g)).toHaveLength(2);
    expect(viewer).toContain("<GlowAvatar person={v.person}");
    expect(read("glows-row.tsx").match(/<Portrait /g)).toHaveLength(3);
    expect(read("glows-row.tsx")).toContain("<GlowAvatar person={person}");
    expect(read("glow-composer.tsx").split("<GlowAvatar person={person}").length - 1).toBe(2);
    expect(read("glow-music-share-sheet.tsx")).toContain("<GlowAvatar person={person}");
  });
});
