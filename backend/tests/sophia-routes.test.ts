/**
 * Route registration: every Sophia path the mobile client calls must be
 * registered by a backend route module that index.ts actually mounts.
 * A missing one is exactly the "Not Found" the Avatar Studio showed.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

type Route = { method: string; path: string };

/** `/sophia/media/${id}/file` → `/sophia/media/:param/file`; query strings are dropped. */
function normalize(path: string) {
  return path.replace(/\?.*$/, "").replace(/\$\{[^}]+\}/g, ":param").replace(/:[A-Za-z_]+/g, ":param").replace(/\/$/, "");
}

function clientRoutes(source: string): Route[] {
  const routes: Route[] = [];
  // request<...>("/path" | `/path`, { method: "POST" ... }) and requestBytes(`/path`)
  const pattern = /request(Bytes)?(?:<[^(]*?>)?\(\s*(?:[^"'`]*\?\s*)?["'`](\/sophia[^"'`]*)["'`](?:\s*:\s*["'`](\/sophia[^"'`]*)["'`])?\s*(?:,\s*(\{[^}]*\}|cookie))?/g;
  for (const match of source.matchAll(pattern)) {
    const options = match[4] ?? "";
    const method = /method:\s*"(\w+)"/.exec(options)?.[1] ?? "GET";
    for (const path of [match[2], match[3]]) if (path) routes.push({ method, path: normalize(path) });
  }
  return routes;
}

function serverRoutes(): Route[] {
  const index = read("src/index.ts");
  const mounted = new Set([...index.matchAll(/app\.register\((\w+)\)/g)].map((match) => match[1]));
  const routes: Route[] = [];
  for (const file of readdirSync(new URL("src/routes/", root))) {
    if (!file.endsWith(".ts")) continue;
    const source = read(`src/routes/${file}`);
    const exported = [...source.matchAll(/export (?:async )?function (\w+)/g)].map((match) => match[1]);
    if (!exported.some((name) => mounted.has(name))) continue;
    for (const match of source.matchAll(/app\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)["'`]/g)) {
      routes.push({ method: match[1]!.toUpperCase(), path: normalize(match[2]!) });
    }
  }
  return routes;
}

describe("Sophia route registration", () => {
  const server = serverRoutes();
  const has = (route: Route) => server.some((candidate) => candidate.method === route.method && candidate.path === route.path);
  const client = [
    ...clientRoutes(read("../mobile/src/sophia-agent-api.ts")),
    ...clientRoutes(read("../mobile/src/api.ts")),
  ];

  it("finds the client paths (the parser itself works)", () => {
    assert.ok(client.length >= 18, `only parsed ${client.length} client routes`);
    for (const expected of ["/sophia/chat/turn", "/sophia/chat/tool-results", "/sophia/conversations/:param/messages", "/sophia/media/:param/file", "/sophia/avatar/turn", "/sophia/studio"]) {
      assert.ok(client.some((route) => route.path === expected), `client path ${expected} not parsed`);
    }
  });

  it("registers every Sophia path the mobile app calls, with the same method, on a mounted module", () => {
    const missing = client.filter((route) => !has(route)).map((route) => `${route.method} ${route.path}`);
    assert.deepEqual(missing, []);
  });

  it("keeps the legacy avatar turn the app falls back to", () => {
    assert.ok(has({ method: "POST", path: "/sophia/avatar/turn" }));
  });

  it("answers unknown routes with a route_missing code instead of a bare Not Found", () => {
    const index = read("src/index.ts");
    assert.match(index, /setNotFoundHandler[\s\S]{0,400}route_missing/);
  });
});
