// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const requireAuth = vi.fn();
vi.mock("../../../meetings/_lib/auth.js", () => ({ requireAuth: (...a) => requireAuth(...a) }));
vi.mock("../../../meetings/_lib/cors.js", () => ({ applyCors: () => false }));

const { default: handler, OPERATIONS } = await import("../fireflies.js");

const KEY = "dummy-key-for-tests";
const upstream = vi.fn();
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });

async function run(body, method = "POST") {
  const res = {
    statusCode: 0,
    payload: null,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.payload = p; return this; },
  };
  await handler({ method, headers: {}, body }, res);
  return res;
}
const sent = () => JSON.parse(upstream.mock.calls[0][1].body);
let logged;

beforeEach(() => {
  vi.stubEnv("FIREFLIES_API_KEY", KEY);
  requireAuth.mockReset().mockResolvedValue(true);
  upstream.mockReset().mockResolvedValue(ok({ data: { transcripts: [] } }));
  vi.stubGlobal("fetch", upstream);
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...a) => logged.push(a.map(String).join(" ")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/ai/fireflies", () => {
  it.each([
    ["meetingList", { limit: 50, skip: 100 }, /transcripts\(limit: \$limit, skip: \$skip\)/],
    ["meetingDetail", { transcriptId: "abc" }, /action_items outline shorthand_bullet/],
    ["transcriptSentences", { transcriptId: "abc" }, /sentences \{/],
  ])("runs %s with the server's key and returns Fireflies' data", async (operation, variables, query) => {
    upstream.mockResolvedValue(ok({ data: { some: "data" } }));
    const res = await run({ operation, variables });
    expect(res.statusCode).toBe(200);
    expect(res.payload).toEqual({ data: { some: "data" } });
    const [url, opts] = upstream.mock.calls[0];
    expect(url).toBe("https://api.fireflies.ai/graphql");
    expect(opts.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(sent().query).toMatch(query);
    expect(sent().variables).toEqual(variables);
  });

  // Sync Meeting, Board Sync, the cards and Agenda Chat each depend on some of these fields.
  it.each([
    ["meetingList", "query Transcripts($limit: Int, $skip: Int) { transcripts(limit: $limit, skip: $skip) { id title date duration participants meeting_attendees { email displayName } } }"],
    ["meetingDetail", "query Transcript($transcriptId: String!) { transcript(id: $transcriptId) { id title date duration summary { overview short_overview bullet_gist action_items outline shorthand_bullet keywords topics_discussed } } }"],
    ["transcriptSentences", "query TranscriptSentences($transcriptId: String!) { transcript(id: $transcriptId) { duration sentences { index speaker_name text start_time end_time } speakers { id name } } }"],
  ])("%s asks for every field the app reads", (operation, query) => {
    expect(OPERATIONS[operation].query.replace(/\s+/g, " ").trim()).toBe(query);
  });

  it("is reachable: vercel.json sends /api/ai/* to the dispatcher before the page fallback", () => {
    const { rewrites } = JSON.parse(readFileSync(new URL("../../../../vercel.json", import.meta.url), "utf8"));
    const at = (source) => rewrites.findIndex((r) => r.source === source);
    expect(rewrites[at("/api/ai/:action")].destination).toBe("/api/ai/dispatch?action=:action");
    expect(at("/api/ai/:action")).toBeLessThan(at("/(.*)"));
  });

  it("calls nothing when the caller is not signed in", async () => {
    requireAuth.mockImplementation(async (_req, res) => { res.status(401).json({ error: "no" }); return false; });
    const res = await run({ operation: "meetingList" });
    expect(res.statusCode).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([["an unknown name", "deleteTranscript"], ["an inherited name", "constructor"], ["nothing", undefined], ["query text", "query { user { email } }"]])(
    "refuses an operation that is %s", async (_, operation) => {
      const res = await run({ operation, variables: {} });
      expect(res.statusCode).toBe(400);
      expect(upstream).not.toHaveBeenCalled();
    });

  it("never forwards a query or extra variables sent by the caller", async () => {
    await run({ operation: "meetingList", query: "query { user { email } }", variables: { limit: 50, userId: "x" } });
    expect(sent().query).not.toMatch(/user \{/);
    expect(sent().variables).toEqual({ limit: 50 });
  });

  it.each([
    ["meetingList", { limit: "50" }], ["meetingList", { limit: 0 }], ["meetingList", { skip: -1 }],
    ["meetingDetail", {}], ["meetingDetail", { transcriptId: "" }], ["transcriptSentences", { transcriptId: { a: 1 } }],
  ])("refuses bad variables: %s %j", async (operation, variables) => {
    const res = await run({ operation, variables });
    expect(res.statusCode).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("says which setting is missing", async () => {
    vi.stubEnv("FIREFLIES_API_KEY", "");
    const res = await run({ operation: "meetingList" });
    expect(res.statusCode).toBe(500);
    expect(res.payload.error).toBe("FIREFLIES_API_KEY is not set on the server");
    expect(upstream).not.toHaveBeenCalled();
  });

  it("passes on an HTTP error in the wording the app already shows", async () => {
    upstream.mockResolvedValue({ ok: false, status: 429, text: async () => "slow down" });
    const res = await run({ operation: "meetingList" });
    expect(res.statusCode).toBe(502);
    expect(res.payload.error).toBe("Fireflies API error: 429 — slow down");
  });

  it("passes on a GraphQL error message", async () => {
    upstream.mockResolvedValue(ok({ errors: [{ message: "Invalid argument(s)" }], data: null }));
    const res = await run({ operation: "meetingList" });
    expect(res.statusCode).toBe(502);
    expect(res.payload.error).toBe("Invalid argument(s)");
  });

  it.each([
    ["an HTTP error", () => upstream.mockResolvedValue({ ok: false, status: 401, text: async () => `bad key ${KEY}` })],
    ["a GraphQL error", () => upstream.mockResolvedValue(ok({ errors: [{ message: `bad key ${KEY}` }] }))],
    ["a network failure", () => upstream.mockRejectedValue(new Error(`refused: Bearer ${KEY}`))],
  ])("never returns or logs the key on %s", async (_, arrange) => {
    arrange();
    const res = await run({ operation: "meetingList" });
    expect(res.statusCode).toBe(502);
    expect(JSON.stringify(res.payload)).not.toContain(KEY);
    expect(logged.join("\n")).not.toContain(KEY);
    expect(logged.length).toBeGreaterThan(0);
  });

  it("hides the key even when the setting was saved with a trailing newline", async () => {
    vi.stubEnv("FIREFLIES_API_KEY", `${KEY}\n`);
    upstream.mockResolvedValue({ ok: false, status: 401, text: async () => `bad key ${KEY}` });
    const res = await run({ operation: "meetingList" });
    expect(upstream.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(res.payload) + logged.join()).not.toContain(KEY);
  });

  it("accepts POST only", async () => {
    expect((await run({ operation: "meetingList" }, "GET")).statusCode).toBe(405);
  });
});
