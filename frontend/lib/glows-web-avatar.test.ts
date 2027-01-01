import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ queue: [] as unknown[][] }));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  const mocked = {
    ...actual,
    useState: (initial: unknown) => {
      const next = state.queue.shift();
      return [next ? next[0] : initial, () => undefined];
    },
    useEffect: () => undefined,
    useCallback: (callback: unknown) => callback,
  };
  return { ...mocked, default: mocked };
});
vi.mock("@/lib/api", () => ({ apiRequest: vi.fn() }));
vi.mock("@/lib/i18n/locale", () => ({ useI18n: () => ({ locale: "en" }) }));

import { isValidElement, type ReactElement, type ReactNode } from "react";
import { GlowsStrip } from "@/components/glows-strip";
import { resolveApiUrl } from "./api-url";

type Props = { children?: ReactNode; [key: string]: unknown };
function find(node: ReactNode, predicate: (e: ReactElement<Props>) => boolean, into: ReactElement<Props>[] = []) {
  if (Array.isArray(node)) {
    for (const child of node) find(child, predicate, into);
  } else if (isValidElement<Props>(node)) {
    if (predicate(node)) into.push(node);
    else find(node.props.children, predicate, into);
  }
  return into;
}

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
function avatars(avatarUrl: string | null, open: boolean) {
  const glow = {
    id: "g", authorUserId: "u", kind: "text",
    design: { text: "", caption: "", font: "neon", textColor: "#fff", captionColor: "#fff", background: "vice-city", palette: ["#111111", "#222222"], link: null },
    media: null, createdAt: "2026-12-31T00:00:00Z", expiresAt: "2027-01-01T00:00:00Z",
  };
  const row = { person: { id: "u", username: "lina", displayName: "Lina", avatarUrl }, glows: [glow], allSeen: false };
  state.queue = [[{ mine: [], people: [row] }], [open ? { row: 0, glow: 0 } : null]];
  const tree = GlowsStrip() as ReactNode;
  const findAvatar = (n: ReactNode) => find(n, (e) => typeof e.type === "function" && (e.type as { name: string }).name === "GlowAvatar");
  const found = findAvatar(tree);
  const players = find(tree, (e) => typeof e.type === "function" && (e.type as { name: string }).name === "GlowPlayer");
  for (const player of players) {
    state.queue = [];
    found.push(...findAvatar((player.type as (p: Props) => ReactNode)(player.props)));
  }
  return found.map((avatar) => {
    state.queue = [];
    return { avatar, rendered: (avatar.type as (p: Props) => unknown)(avatar.props) };
  });
}

describe("web Glow avatar rendering", () => {
  it("shows the person's photo in the strip and the opened Glow", () => {
    const result = avatars("https://api.example.test/profile-images/" + id, true);
    expect(result).toHaveLength(2);
    for (const { rendered } of result) {
      const image = rendered as ReactElement<Props>;
      expect(image.type).toBe("img");
      expect(image.props.src).toBe(resolveApiUrl().replace(/\/$/, "") + "/profile-images/" + id + "?inline=1");
    }
  });

  it("shows initials in both places when the person has no photo", () => {
    const result = avatars(null, true);
    expect(result).toHaveLength(2);
    for (const { avatar } of result) {
      state.queue = [];
      const element = (avatar.type as (p: Props) => ReactElement<Props>)(avatar.props);
      expect(element.type).not.toBe("img");
      expect(element.props.children).toBe("L");
    }
  });
});
