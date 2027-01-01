import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildXaiSearchRequest,
  citationKey,
  itemsFromXaiOutput,
  parseBraveResults,
  readResponsesOutput,
  searchAvailability,
  searchToolData,
  searchWeb,
  searchX,
  SearchError,
  xStatusId,
  type SearchConfig,
} from "../src/sophia-search.js";
import { assertPublicUrl, extractPage, fetchPage, isInternalAddress } from "../src/sophia-page.js";
import { parseToolArguments, sophiaTools, CLIENT_TOOL_NAMES, SERVER_TOOL_NAMES } from "../src/sophia-tools.js";
import { agentSystemPrompt } from "../src/sophia-prompt.js";
import { unbackedClaim } from "../src/sophia-agent-loop.js";

const NOW = new Date("2026-12-06T12:00:00Z");

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function xaiPayload(results: unknown[], citations: string[], summary = "Nvidia posted about Rubin.") {
  return {
    id: "resp_1",
    output: [
      { type: "custom_tool_call", name: "x_keyword_search" },
      {
        type: "message",
        role: "assistant",
        content: [{
          type: "output_text",
          text: "```json\n" + JSON.stringify({ summary, results }) + "\n```",
          annotations: citations.slice(0, 1).map((url) => ({ type: "url_citation", url, title: "Post" })),
        }],
      },
    ],
    citations,
  };
}

const xaiConfig = (fetchImpl: SearchConfig["fetch"], extra: Partial<SearchConfig> = {}): SearchConfig => ({
  provider: "auto",
  xai: { apiKey: "xai-test", baseUrl: "https://api.x.ai/v1", model: "grok-4.7" },
  braveKey: null,
  fetch: fetchImpl,
  now: () => NOW,
  ...extra,
});

describe("search tool schemas", () => {
  it("registers live search as server tools and open_link/open_app as phone tools", () => {
    for (const name of ["search_x", "search_web", "fetch_url"] as const) assert.ok(SERVER_TOOL_NAMES.includes(name));
    for (const name of ["open_link", "open_app"] as const) assert.ok(CLIENT_TOOL_NAMES.includes(name));
    const names = sophiaTools().map((tool) => tool.function.name);
    assert.ok(names.includes("search_x"));
    const off = sophiaTools({ search: false }).map((tool) => tool.function.name);
    assert.equal(off.includes("search_x"), false);
    assert.equal(off.includes("fetch_url"), true);
    const schema = sophiaTools().find((tool) => tool.function.name === "search_x")!.function.parameters as { properties: Record<string, unknown> };
    assert.ok("handles" in schema.properties);
  });

  it("validates search and app arguments", () => {
    assert.equal(parseToolArguments("search_x", JSON.stringify({ handles: ["@nvidia"] })).ok, true);
    assert.equal(parseToolArguments("search_x", JSON.stringify({ query: "Jensen Huang" })).ok, true);
    assert.equal(parseToolArguments("search_x", "{}").ok, false, "needs a query or a handle");
    assert.equal(parseToolArguments("search_x", JSON.stringify({ handles: ["not a handle!"] })).ok, false);
    assert.equal(parseToolArguments("search_web", JSON.stringify({ query: "nvidia earnings", news: true, recency: "week" })).ok, true);
    assert.equal(parseToolArguments("fetch_url", JSON.stringify({ url: "notaurl" })).ok, false);
    assert.equal(parseToolArguments("open_app", JSON.stringify({ app: "whatsapp", phone: "+962 79 123 4567", text: "hi" })).ok, true);
    assert.equal(parseToolArguments("open_app", JSON.stringify({ app: "fax" })).ok, false);
    assert.equal(parseToolArguments("open_link", JSON.stringify({ url: "https://x.com/nvidia" })).ok, true);
  });
});

describe("xAI search parsing", () => {
  it("matches X post URLs across forms", () => {
    assert.equal(xStatusId("https://x.com/nvidia/status/1863000000000000001"), "1863000000000000001");
    assert.equal(xStatusId("https://twitter.com/i/status/1863000000000000001"), "1863000000000000001");
    assert.equal(xStatusId("https://x.com/nvidia"), null);
    assert.equal(citationKey("https://x.com/i/status/42424242"), citationKey("https://twitter.com/nvidia/status/42424242"));
    assert.equal(citationKey("https://www.reuters.com/tech/a/"), citationKey("https://reuters.com/tech/a"));
  });

  it("reads text and citations from a Responses API body", () => {
    const out = readResponsesOutput(xaiPayload([], ["https://x.com/i/status/111111", "http://insecure.example/a"]));
    assert.match(out.text, /summary/);
    assert.equal(out.citations.size, 1, "non-https citations are ignored");
  });

  it("keeps only cited posts so invented ones are dropped", () => {
    const payload = xaiPayload([
      { url: "https://x.com/nvidia/status/111111", author: "NVIDIA", handle: "nvidia", posted_at: "2026-12-05T18:00:00Z", text: "Rubin is here.", likes: "12.5K", reposts: 900 },
      { url: "https://x.com/nvidia/status/999999", author: "NVIDIA", handle: "nvidia", posted_at: "2026-12-05T19:00:00Z", text: "Invented post" },
      { url: "https://example.com/not-a-post", author: "x", text: "not X" },
    ], ["https://x.com/i/status/111111", "https://example.com/not-a-post"]);
    const out = readResponsesOutput(payload);
    const parsed = itemsFromXaiOutput("x", out.text, out.citations, NOW);
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0]!.url, "https://x.com/nvidia/status/111111");
    assert.equal(parsed.items[0]!.snippet, "Rubin is here.");
    assert.equal(parsed.items[0]!.metrics?.likes, 12_500);
    assert.equal(parsed.items[0]!.publishedAt, "2026-12-05T18:00:00.000Z");
    assert.equal(parsed.approximateMetrics, true);
  });

  it("falls back to bare citations when the model's JSON is unusable, and drops future times", () => {
    const citations = readResponsesOutput({ citations: ["https://x.com/i/status/5555555", "https://nvidianews.nvidia.com/a"] }).citations;
    const x = itemsFromXaiOutput("x", "not json", citations, NOW);
    assert.equal(x.items.length, 1);
    assert.equal(x.summary, null);
    const web = itemsFromXaiOutput("web", JSON.stringify({ results: [{ url: "https://nvidianews.nvidia.com/a", title: "News", published_at: "2031-01-01" }] }), citations, NOW);
    assert.equal(web.items[0]!.publishedAt, null);
    assert.equal(web.items[0]!.title, "News");
  });

  it("builds an x_search request with handles and a recent date window", () => {
    const body = buildXaiSearchRequest("x", { handles: ["@nvidia", "bad handle!"], query: "Jensen Huang" }, "grok-4.7", NOW);
    const tool = body.tools[0] as Record<string, unknown>;
    assert.equal(tool.type, "x_search");
    assert.deepEqual(tool.allowed_x_handles, ["nvidia"]);
    assert.equal(tool.from_date, "2026-11-22");
    assert.match(JSON.stringify(body.input), /Never invent posts/);
    const web = buildXaiSearchRequest("news", { query: "nvidia" }, "grok-4.7", NOW);
    assert.equal((web.tools[0] as { type: string }).type, "web_search");
  });

  it("searchX calls the xAI Responses API with the key and returns cited posts", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const result = await searchX({ handles: ["nvidia"] }, xaiConfig(async (url, init) => {
      calls.push({ url, init });
      return json(xaiPayload([{ url: "https://x.com/nvidia/status/111111", handle: "nvidia", text: "Hello" }], ["https://x.com/nvidia/status/111111"]));
    }));
    assert.equal(calls[0]!.url, "https://api.x.ai/v1/responses");
    assert.equal((calls[0]!.init!.headers as Record<string, string>).Authorization, "Bearer xai-test");
    assert.equal(result.provider, "xai");
    assert.equal(result.items.length, 1);
    const data = searchToolData(result);
    assert.equal(data.results[0]!.handle, "@nvidia");
  });
});

describe("Brave fallback", () => {
  const bravePayload = {
    web: { results: [
      { title: "Nvidia <strong>Rubin</strong>", url: "https://www.reuters.com/a", description: "Nvidia unveiled <b>Rubin</b>.", page_age: "2026-12-05T10:00:00", meta_url: { hostname: "www.reuters.com" }, profile: { name: "Reuters" } },
      { title: "dup", url: "https://reuters.com/a/", description: "same" },
      { title: "bad", url: "javascript:alert(1)", description: "x" },
    ] },
  };

  it("parses web and news results", () => {
    const items = parseBraveResults("web", bravePayload, NOW);
    assert.equal(items.length, 1);
    assert.equal(items[0]!.title, "Nvidia Rubin");
    assert.equal(items[0]!.source, "Reuters");
    assert.equal(items[0]!.snippet, "Nvidia unveiled Rubin.");
    const news = parseBraveResults("news", { results: [{ title: "Headline", url: "https://apnews.com/x", description: "d", age: "2026-12-06T08:00:00Z", meta_url: { hostname: "apnews.com" } }] }, NOW);
    assert.equal(news[0]!.publishedAt, "2026-12-06T08:00:00.000Z");
  });

  it("falls back to Brave when xAI search fails, and uses freshness", async () => {
    const urls: string[] = [];
    const result = await searchWeb({ query: "nvidia rubin", recency: "week" }, xaiConfig(async (url) => {
      urls.push(url);
      if (url.includes("api.x.ai")) return json({ error: "nope" }, 500);
      return json(bravePayload);
    }, { braveKey: "brave-test" }));
    assert.equal(result.provider, "brave");
    assert.match(urls[1]!, /freshness=pw/);
    assert.equal(result.items.length, 1);
  });

  it("uses Brave only when the model endpoint is not xAI, and labels X fallbacks honestly", async () => {
    const config: SearchConfig = { provider: "auto", xai: { apiKey: "k", baseUrl: "https://api.openai.com/v1" }, braveKey: "b", fetch: async () => json(bravePayload), now: () => NOW };
    assert.deepEqual(searchAvailability(config), { web: true, x: true });
    const x = await searchX({ handles: ["nvidia"] }, config);
    assert.equal(x.provider, "brave");
    assert.match(x.note ?? "", /web index/);
  });

  it("explains when no search is configured", async () => {
    const config: SearchConfig = { provider: "auto", xai: null, braveKey: null };
    assert.deepEqual(searchAvailability(config), { web: false, x: false });
    await assert.rejects(searchWeb({ query: "x" }, config), (error: unknown) => error instanceof SearchError && error.code === "search_unconfigured");
    await assert.rejects(searchX({ query: "x" }, { provider: "off" }), SearchError);
  });
});

describe("fetch_url safety", () => {
  it("flags internal addresses", () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      assert.equal(isInternalAddress(address), true, address);
    }
    for (const address of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) assert.equal(isInternalAddress(address), false, address);
  });

  it("refuses private hosts, odd schemes and ports", async () => {
    const resolve = async (host: string) => host === "evil.example" ? ["10.0.0.5"] : ["93.184.216.34"];
    await assert.rejects(assertPublicUrl("http://169.254.169.254/latest/meta-data", resolve), SearchError);
    await assert.rejects(assertPublicUrl("https://evil.example/", resolve), SearchError);
    await assert.rejects(assertPublicUrl("file:///etc/passwd", resolve), SearchError);
    await assert.rejects(assertPublicUrl("https://ok.example:8443/", resolve), SearchError);
    await assert.rejects(assertPublicUrl("https://localhost/", resolve), SearchError);
    assert.equal((await assertPublicUrl("https://ok.example/a", resolve)).hostname, "ok.example");
  });

  it("re-checks redirects and extracts readable text", async () => {
    const resolve = async (host: string) => host === "internal.example" ? ["192.168.0.10"] : ["93.184.216.34"];
    const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
    await assert.rejects(fetchPage("https://ok.example/r", { resolve, fetch: async () => redirect("https://internal.example/admin") }), SearchError);
    const html = "<html><head><title>Rubin launch</title><meta name=\"description\" content=\"Big news\"></head><body><nav>menu</nav><article><h1>Rubin</h1><p>Nvidia&amp;friends shipped it.</p><script>steal()</script></article></body></html>";
    const page = await fetchPage("https://ok.example/a", { resolve, fetch: async () => new Response(html, { headers: { "content-type": "text/html" } }) });
    assert.equal(page.title, "Rubin launch");
    assert.equal(page.description, "Big news");
    assert.match(page.text, /Nvidia&friends shipped it/);
    assert.doesNotMatch(page.text, /steal|menu/);
    assert.equal(extractPage("<p>x</p>", "https://a.example/").title, "a.example");
    await assert.rejects(fetchPage("https://ok.example/v", { resolve, fetch: async () => new Response("x", { headers: { "content-type": "video/mp4" } }) }), SearchError);
  });
});

describe("prompt and honesty", () => {
  it("tells Sophia she has live search and to use search_x for people", () => {
    const prompt = agentSystemPrompt({ memory: [], summary: null, appState: { timeZone: "Asia/Amman" }, mediaEnabled: true, searchEnabled: true, connectors: { accounts: [], mail: false, calendar: false, connectable: ["google"] } });
    assert.match(prompt, /Never say you have no live feed/);
    assert.match(prompt, /search_x/);
    assert.match(prompt, /open_app/);
    assert.match(prompt, /The app then shows a connect card inline/);
    assert.match(prompt, /Asia\/Amman/);
    const off = agentSystemPrompt({ memory: [], summary: null, appState: {}, mediaEnabled: false, searchEnabled: false });
    assert.match(off, /Live search \(X, web, news\): not configured/);
    assert.doesNotMatch(off, /Never say you have no live feed/);
  });

  it("catches unbacked claims about emails, events and opened apps", () => {
    assert.deepEqual(unbackedClaim("I emailed Ada the notes.", []), ["send_email"]);
    assert.ok(unbackedClaim("I added the meeting to your calendar.", []));
    assert.ok(unbackedClaim("I opened WhatsApp for you.", []));
    assert.equal(unbackedClaim("I opened WhatsApp for you.", [{ id: "1", tool: "open_app", ok: true, summary: "Opened WhatsApp" }]), null);
    assert.equal(unbackedClaim("Sent the email to Ada.", [{ id: "1", tool: "send_email", ok: true, summary: "Sent" }]), null);
  });
});
