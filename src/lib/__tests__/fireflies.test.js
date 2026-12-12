import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const firebase = vi.hoisted(() => ({ auth: { currentUser: null } }));
vi.mock("../../firebase.js", () => firebase);

const { firefliesQuery, GQL_MEETING_DETAIL, GQL_MEETING_LIST, GQL_TRANSCRIPT_SENTENCES } = await import("../fireflies.js");

const fetchMock = vi.fn();
beforeEach(() => {
  firebase.auth.currentUser = { getIdToken: async () => "id-token" };
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ data: { transcripts: [{ id: "r1" }] } }) });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("firefliesQuery", () => {
  it("calls our server with the signed-in user's token and returns the data unwrapped", async () => {
    const data = await firefliesQuery(GQL_MEETING_LIST, { limit: 50 });
    // Same shape as before, so entries already in fireflies-meetings-cache still match.
    expect(data).toEqual({ transcripts: [{ id: "r1" }] });
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/ai/fireflies");
    expect(opts.headers["X-User-Token"]).toBe("id-token");
    expect(opts.headers).not.toHaveProperty("Authorization");
    expect(JSON.parse(opts.body)).toEqual({ operation: "meetingList", variables: { limit: 50 } });
  });

  it("names an operation the server knows for every query the app uses", async () => {
    const { OPERATIONS } = await import("../../../api/ai/_handlers/fireflies.js");
    expect([GQL_MEETING_LIST, GQL_MEETING_DETAIL, GQL_TRANSCRIPT_SENTENCES].sort()).toEqual(Object.keys(OPERATIONS).sort());
  });

  it("throws the server's message", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 502, statusText: "Bad Gateway", json: async () => ({ error: "Fireflies API error: 429 — slow down" }) });
    await expect(firefliesQuery(GQL_MEETING_LIST)).rejects.toThrow("Fireflies API error: 429 — slow down");
  });

  it("throws when nobody is signed in", async () => {
    firebase.auth.currentUser = null;
    await expect(firefliesQuery(GQL_MEETING_LIST)).rejects.toThrow("Not signed in");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
