import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import {
  contactInviteLinks,
  generateContactInviteCode,
  parseContactInviteCode,
  type ContactInvitePerson,
  type ContactInviteStore,
} from "../src/contact-invite.js";

type Mod = typeof import("../src/routes/contact-invites.js");
let contactInviteRoutes: Mod["contactInviteRoutes"];

before(async () => {
  process.env.DATABASE_URL ??= "postgresql://messenger:messenger@127.0.0.1:55432/messenger";
  process.env.REDIS_URL ??= "redis://127.0.0.1:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-test-jwt-secret-32";
  process.env.TOTP_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  ({ contactInviteRoutes } = await import("../src/routes/contact-invites.js"));
});

function memoryStore() {
  const codes = new Map<string, string>();
  const people = new Map<string, ContactInvitePerson>([
    ["alice", { id: "alice", username: "alice", displayName: "Alice", avatarUrl: null }],
    ["bob", { id: "bob", username: "bob", displayName: "Bob B", avatarUrl: "https://cdn.example/bob.png" }],
  ]);
  const directs = new Map<string, string>();
  const store: ContactInviteStore = {
    async getOrCreate(userId) {
      let code = codes.get(userId);
      if (!code) { code = generateContactInviteCode(); codes.set(userId, code); }
      return code;
    },
    async reset(userId) {
      const code = generateContactInviteCode();
      codes.set(userId, code);
      return code;
    },
    async findOwner(code) {
      for (const [userId, value] of codes) if (value === code) return people.get(userId) ?? null;
      return null;
    },
    async findDirectConversationId(a, b) {
      return directs.get([a, b].sort().join(":")) ?? null;
    },
  };
  return { store, directs };
}

async function build(opts: { user?: string | null; limit?: boolean } = {}) {
  const { store, directs } = memoryStore();
  const opened: Array<[string, string]> = [];
  const app = Fastify();
  if (opts.limit) await app.register(rateLimit, { global: false });
  const userId = opts.user === undefined ? "alice" : opts.user;
  await app.register(contactInviteRoutes, {
    store,
    webOrigin: () => "https://sophia.example.com/",
    authenticate: async (_request, reply) => {
      if (!userId) { reply.code(401).send({ error: "Unauthorized" }); return null; }
      return { sub: userId };
    },
    openDirect: async (a, b) => {
      opened.push([a, b]);
      const key = [a, b].sort().join(":");
      if (!directs.has(key)) directs.set(key, `conv-${directs.size + 1}`);
      return { id: directs.get(key), type: "DIRECT" };
    },
  });
  return { app, store, opened, directs };
}

describe("contact invite codes", () => {
  it("generates 12-symbol codes from the unambiguous alphabet", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const code = generateContactInviteCode();
      assert.match(code, /^[A-HJ-NP-Z2-9]{12}$/);
      seen.add(code);
    }
    assert.equal(seen.size, 200);
  });

  it("parses codes case-insensitively and rejects junk and user ids", () => {
    assert.equal(parseContactInviteCode("abcd-efgh-jkmn"), "ABCDEFGHJKMN");
    assert.equal(parseContactInviteCode("  ABCDEFGHJKMN "), "ABCDEFGHJKMN");
    assert.equal(parseContactInviteCode("ABCDEFGHJKM0"), null);
    assert.equal(parseContactInviteCode("SHORT"), null);
    assert.equal(parseContactInviteCode("22222222-2222-4222-8222-222222222222"), null);
    assert.equal(parseContactInviteCode(undefined), null);
  });

  it("builds a web link and an app scheme link", () => {
    assert.deepEqual(contactInviteLinks("ABCDEFGHJKMN", "https://sophia.example.com/"), {
      url: "https://sophia.example.com/add/ABCDEFGHJKMN",
      appUrl: "sophia://add/ABCDEFGHJKMN",
    });
  });
});

describe("contact invite routes", () => {
  it("requires sign-in everywhere", async () => {
    const { app } = await build({ user: null });
    for (const [method, url] of [["GET", "/me/contact-invite"], ["POST", "/me/contact-invite/reset"], ["GET", "/contact-invites/ABCDEFGHJKMN"], ["POST", "/contact-invites/ABCDEFGHJKMN/add"]] as const) {
      const res = await app.inject({ method, url });
      assert.equal(res.statusCode, 401, `${method} ${url}`);
    }
  });

  it("returns a stable personal code with links, and reset revokes the old one", async () => {
    const { app, store } = await build();
    const first = (await app.inject({ method: "GET", url: "/me/contact-invite" })).json();
    const again = (await app.inject({ method: "GET", url: "/me/contact-invite" })).json();
    assert.equal(first.code, again.code);
    assert.equal(first.url, `https://sophia.example.com/add/${first.code}`);
    assert.equal(first.appUrl, `sophia://add/${first.code}`);
    assert.notEqual(first.code, "alice");

    const bobsCode = await store.getOrCreate("bob");
    assert.equal((await app.inject({ method: "GET", url: `/contact-invites/${first.code}` })).json().self, true);

    const reset = (await app.inject({ method: "POST", url: "/me/contact-invite/reset" })).json();
    assert.notEqual(reset.code, first.code);
    assert.equal((await app.inject({ method: "GET", url: "/me/contact-invite" })).json().code, reset.code);
    // Bob's code is untouched by Alice's reset.
    assert.equal(await store.getOrCreate("bob"), bobsCode);
  });

  it("resolves someone else's code to a public preview, then adds via the direct chat", async () => {
    const { app, store, opened } = await build();
    const bobsCode = await store.getOrCreate("bob");
    const preview = await app.inject({ method: "GET", url: `/contact-invites/${bobsCode.toLowerCase()}` });
    assert.equal(preview.statusCode, 200);
    const body = preview.json();
    assert.equal(body.user.username, "bob");
    assert.equal(body.user.displayName, "Bob B");
    assert.equal(body.self, false);
    assert.equal(body.conversationId, null);
    assert.equal(body.user.email, undefined);

    const added = await app.inject({ method: "POST", url: `/contact-invites/${bobsCode}/add` });
    assert.equal(added.statusCode, 200);
    assert.deepEqual(opened, [["alice", "bob"]]);
    assert.equal(added.json().conversation.id, "conv-1");

    const after = (await app.inject({ method: "GET", url: `/contact-invites/${bobsCode}` })).json();
    assert.equal(after.conversationId, "conv-1");
    // Adding again reuses the same conversation.
    assert.equal((await app.inject({ method: "POST", url: `/contact-invites/${bobsCode}/add` })).json().conversation.id, "conv-1");
  });

  it("rejects old, unknown, malformed and own codes", async () => {
    const { app, store, opened } = await build();
    const bobsCode = await store.getOrCreate("bob");
    await store.reset("bob");
    const old = await app.inject({ method: "GET", url: `/contact-invites/${bobsCode}` });
    assert.equal(old.statusCode, 404);
    assert.equal(old.json().reason, "inactive");
    assert.equal((await app.inject({ method: "POST", url: `/contact-invites/${bobsCode}/add` })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url: "/contact-invites/nope" })).json().reason, "invalid");

    const mine = await store.getOrCreate("alice");
    const self = await app.inject({ method: "POST", url: `/contact-invites/${mine}/add` });
    assert.equal(self.statusCode, 400);
    assert.equal(self.json().reason, "self");
    assert.equal(opened.length, 0);
  });

  it("rate limits code lookups", async () => {
    const { app, store } = await build({ limit: true });
    const bobsCode = await store.getOrCreate("bob");
    let limited = false;
    for (let i = 0; i < 35; i += 1) {
      const res = await app.inject({ method: "GET", url: `/contact-invites/${bobsCode}` });
      if (res.statusCode === 429) { limited = true; break; }
    }
    assert.equal(limited, true);
  });
});
