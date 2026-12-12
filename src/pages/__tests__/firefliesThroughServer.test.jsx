// The real callers, the real client and the real server route, with only the
// sign-in check and Fireflies itself faked.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("../../firebase.js", () => ({ auth: { currentUser: { getIdToken: async () => "id-token" } }, db: {} }));
vi.mock("../../../api/meetings/_lib/auth.js", () => ({
  requireAuth: async (req, res) => {
    if (req.headers["X-User-Token"] === "id-token") return true;
    res.status(401).json({ error: "no" });
    return false;
  },
}));

const { default: dispatch } = await import("../../../api/ai/dispatch.js");
const { default: PastMeetingsCard } = await import("../../components/PastMeetingsCard.jsx");
const { default: MeetingDetailModal } = await import("../../components/MeetingDetailModal.jsx");
const { firefliesSource } = await import("../../lib/agendaChat/tools.js");

const RECORDING = { id: "r1", title: "Sample Weekly", date: Date.parse("2026-12-01T18:00:00Z"), duration: 30, participants: [], meeting_attendees: [] };
const upstreamQueries = [];

function fireflies(body) {
  const { query, variables } = JSON.parse(body);
  upstreamQueries.push(variables);
  if (query.includes("transcripts(")) return { data: { transcripts: [RECORDING] } };
  if (query.includes("sentences {")) return { data: { transcript: { duration: 30, sentences: [{ index: 0, speaker_name: "A", text: "spoken line", start_time: 1, end_time: 2 }], speakers: [] } } };
  return { data: { transcript: { ...RECORDING, summary: { overview: "summary from the server route" } } } };
}

async function fakeFetch(url, opts) {
  if (url === "https://api.fireflies.ai/graphql") {
    expect(opts.headers.Authorization).toBe("Bearer dummy-key-for-tests");
    return { ok: true, status: 200, json: async () => fireflies(opts.body) };
  }
  const action = url.match(/^\/api\/ai\/(.+)$/)?.[1];
  if (!action) throw new Error(`unexpected request: ${url}`);
  const out = { status: 0, body: null };
  const res = { setHeader() {}, status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
  await dispatch({ method: opts.method, headers: opts.headers, query: { action }, body: JSON.parse(opts.body) }, res);
  return { ok: out.status === 200, status: out.status, statusText: "", json: async () => out.body };
}

const store = new Map();
beforeEach(() => {
  store.clear();
  upstreamQueries.length = 0;
  vi.stubEnv("FIREFLIES_API_KEY", "dummy-key-for-tests");
  vi.stubGlobal("fetch", fakeFetch);
  vi.stubGlobal("localStorage", {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const show = (ui) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

describe("Fireflies reads through the server", () => {
  it("Past Meetings lists recordings and fetches their summaries", async () => {
    show(<PastMeetingsCard firefliesTitles={["Sample Weekly"]} />);
    await waitFor(() => expect(store.get("fireflies-detail-r1")).toContain("summary from the server route"), { timeout: 20000 });
    expect(JSON.parse(store.get("fireflies-meetings-cache")).data.transcripts[0].id).toBe("r1");
  }, 30000);

  it("a list saved by the previous version is still used, without a new request", async () => {
    store.set("fireflies-meetings-cache", JSON.stringify({ data: { transcripts: [RECORDING] }, fetchedAt: new Date().toISOString() }));
    store.set("fireflies-detail-r1", JSON.stringify({ transcript: { ...RECORDING, summary: { overview: "saved" } } }));
    show(<PastMeetingsCard firefliesTitles={["Sample Weekly"]} />);
    fireEvent.click(screen.getByText("Past Meetings"));
    expect((await screen.findAllByText(/Dec 1/, {}, { timeout: 20000 })).length).toBeGreaterThan(0);
    expect(upstreamQueries).toEqual([]);
  }, 30000);

  it("recording details show the summary", async () => {
    show(<MeetingDetailModal transcriptId="r1" open onClose={() => {}} />);
    expect((await screen.findAllByText(/summary from the server route/, {}, { timeout: 20000 })).length).toBeGreaterThan(0);
  }, 30000);

  it("Agenda Chat reads the list, a summary and a transcript", async () => {
    expect((await firefliesSource.list()).transcripts[0].id).toBe("r1");
    expect((await firefliesSource.detail("r1")).transcript.summary.overview).toMatch(/server route/);
    expect((await firefliesSource.sentences("r1")).transcript.sentences[0].text).toBe("spoken line");
    expect(upstreamQueries).toEqual([{ limit: 50, skip: 0 }, { transcriptId: "r1" }, { transcriptId: "r1" }]);
  });
});
