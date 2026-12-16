// @vitest-environment node
// GET /api/ai/brief-meetings. Google and Fireflies are stand-ins with made-up
// data: nothing here reaches a real calendar or recording.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const KEY = "k".repeat(40);
const FF_KEY = "dummy-fireflies-key";
const ANDY = "adeemer@vistamarconsulting.com";

const events = { list: vi.fn(), get: vi.fn() };
const subjects = [];
vi.mock("googleapis", () => ({
  google: {
    auth: { JWT: class { constructor({ subject }) { subjects.push(subject); } async authorize() {} } },
    calendar: () => ({ events }),
  },
}));
vi.mock("../../../meetings/_lib/keyvault.js", () => ({ getGoogleCredentials: async () => ({ client_email: "x", private_key: "y" }) }));
// The route must not use the app's own sign-in check.
const requireAuth = vi.fn(async () => true);
vi.mock("../../../meetings/_lib/auth.js", () => ({ requireAuth: (...a) => requireAuth(...a) }));

const { default: handler } = await import("../briefMeetings.js");

const event = (id, over = {}) => ({
  id,
  status: "confirmed",
  summary: `Meeting ${id}`,
  start: { dateTime: "2026-12-15T10:00:00-08:00" },
  end: { dateTime: "2026-12-15T10:30:00-08:00" },
  organizer: { email: "meetings@vistamarconsulting.com" },
  attendees: [
    { email: ANDY, displayName: "Andy", responseStatus: "accepted" },
    { email: "client@example.com", responseStatus: "declined" },
  ],
  extendedProperties: { private: { teamsUrl: "https://teams.example.com/1" } },
  ...over,
});
const recording = (id, over = {}) => ({
  id, title: `Recording ${id}`, date: Date.parse("2026-12-15T18:00:00Z"), duration: 29.5,
  transcript_url: `https://app.fireflies.ai/view/${id}`, organizer_email: "meetings@vistamarconsulting.com",
  participants: [ANDY, "client@example.com"],
  meeting_attendees: [{ email: "client@example.com", displayName: "Client" }],
  meeting_info: { summary_status: "processed" },
  summary: {
    action_items: "Send the draft", overview: "Went well", shorthand_bullet: "Point one",
    topics_discussed: ["Budget", "Launch"],
    extended_sections: [{ title: "Next steps", content: "n" }, { title: "Key Decisions", content: "Launch in May" }],
  },
  ...over,
});

const RANGE = { start: "2026-12-15T00:00:00-08:00", end: "2026-12-16T00:00:00-08:00" };
const fireflies = vi.fn();
const transcripts = (list) => ({ ok: true, status: 200, json: async () => ({ data: { transcripts: list } }) });

async function run({ key = KEY, query = RANGE, method = "GET", headers } = {}) {
  const res = {
    statusCode: 0, payload: null, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(p) { this.payload = p; return this; },
  };
  await handler({ method, query, headers: headers ?? { authorization: `Bearer ${key}` } }, res);
  return res;
}

let logged;
beforeEach(() => {
  vi.stubEnv("BRIEF_MEETINGS_KEY", KEY);
  vi.stubEnv("FIREFLIES_API_KEY", FF_KEY);
  vi.stubGlobal("fetch", fireflies);
  events.list.mockReset().mockResolvedValue({ data: { items: [event("a")] } });
  events.get.mockReset();
  fireflies.mockReset().mockResolvedValue(transcripts([recording("r1")]));
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...a) => logged.push(a.map(String).join(" ")));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const readNothing = () => {
  expect(events.list).not.toHaveBeenCalled();
  expect(fireflies).not.toHaveBeenCalled();
};

describe("key", () => {
  it.each([
    ["wrong", { key: "x".repeat(40) }],
    ["wrong length", { key: "x" }],
    ["none", { headers: {} }],
    ["the app's own sign-in header", { headers: { "x-user-token": KEY } }],
    ["in the address", { headers: {}, query: { ...RANGE, key: KEY } }],
  ])("refuses: %s", async (_name, opts) => {
    expect((await run(opts)).statusCode).toBe(401);
    readNothing();
  });

  it.each([["missing", undefined], ["blank", "  "], ["too short", "short"]])("refuses everyone when the server's key is %s", async (_n, value) => {
    vi.stubEnv("BRIEF_MEETINGS_KEY", value);
    expect((await run({ key: value ?? "undefined" })).statusCode).toBe(503);
    readNothing();
  });

  it("does not use the app's sign-in check", async () => {
    await run();
    expect(requireAuth).not.toHaveBeenCalled();
  });
});

describe("request", () => {
  it("is GET only", async () => {
    expect((await run({ method: "POST" })).statusCode).toBe(405);
    readNothing();
  });

  it.each([
    ["no end", { start: RANGE.start }],
    ["no time zone", { start: "2026-12-15T00:00:00", end: RANGE.end }],
    ["not a date", { start: "today", end: RANGE.end }],
    ["impossible date", { start: "2026-13-45T00:00:00Z", end: RANGE.end }],
    ["end before start", { start: RANGE.end, end: RANGE.start }],
    ["over 31 days", { start: RANGE.start, end: "2027-02-01T00:00:00Z" }],
    ["repeated value", { start: [RANGE.start, RANGE.start], end: RANGE.end }],
  ])("rejects a bad range: %s", async (_name, query) => {
    expect((await run({ query })).statusCode).toBe(400);
    readNothing();
  });
});

describe("meetings", () => {
  it("returns Andy's meetings from meetings@ only", async () => {
    events.list.mockResolvedValue({ data: { items: [event("a"), event("b", { attendees: [{ email: "other@example.com" }] })] } });
    const res = await run();
    expect(res.statusCode).toBe(200);
    expect(res.headers["Cache-Control"]).toBe("no-store");
    expect(res.payload.meetings).toEqual([{
      id: "a",
      title: "Meeting a",
      start: "2026-12-15T10:00:00-08:00",
      end: "2026-12-15T10:30:00-08:00",
      status: "confirmed",
      organizer: "meetings@vistamarconsulting.com",
      attendees: [
        { email: ANDY, name: "Andy", response: "accepted" },
        { email: "client@example.com", name: "client@example.com", response: "declined" },
      ],
      link: "https://teams.example.com/1",
    }]);
    expect(res.payload.meetingsWithoutAndy).toBe(1);
    expect(new Set(subjects)).toEqual(new Set(["meetings@vistamarconsulting.com"]));
    expect(events.list.mock.calls[0][0]).toMatchObject({
      timeMin: "2026-12-15T08:00:00.000Z", timeMax: "2026-12-16T08:00:00.000Z", singleEvents: true, showDeleted: true,
    });
  });

  it("reads every page, including after an empty one", async () => {
    events.list
      .mockResolvedValueOnce({ data: { items: [event("a")], nextPageToken: "p2" } })
      .mockResolvedValueOnce({ data: { nextPageToken: "p3" } })
      .mockResolvedValueOnce({ data: { items: [event("c")] } });
    expect((await run()).payload.meetings.map((m) => m.id)).toEqual(["a", "c"]);
    expect(events.list.mock.calls.map(([p]) => p.pageToken)).toEqual([undefined, "p2", "p3"]);
  });

  it("fills in a cancelled date from its series, which Google may return without details", async () => {
    const bare = (id, day) => ({ id, status: "cancelled", recurringEventId: "ser", originalStartTime: { dateTime: `2026-12-${day}T10:00:00-08:00` } });
    events.list.mockResolvedValue({ data: { items: [bare("x", 15), bare("y", 16)] } });
    events.get.mockResolvedValue({ data: event("ser", { start: { dateTime: "2026-10-01T10:00:00-07:00" }, end: { dateTime: "2026-10-01T10:45:00-07:00" } }) });
    const { meetings } = (await run()).payload;
    expect(meetings).toHaveLength(2);
    expect(meetings[0]).toMatchObject({
      id: "x", title: "Meeting ser", status: "cancelled",
      start: "2026-12-15T10:00:00-08:00", end: "2026-12-15T18:45:00.000Z", link: "https://teams.example.com/1",
    });
    expect(events.get).toHaveBeenCalledTimes(1); // once per series
  });

  it("counts a cancelled date whose series has no guests either", async () => {
    events.list.mockResolvedValue({ data: { items: [{ id: "x", status: "cancelled", recurringEventId: "ser" }] } });
    events.get.mockResolvedValue({ data: { id: "ser", status: "cancelled" } });
    expect((await run()).payload).toMatchObject({ meetings: [], cancelledWithoutDetails: 1 });
  });

  it("includes a meeting Andy organizes without being listed as a guest", async () => {
    events.list.mockResolvedValue({ data: { items: [event("a", { organizer: { email: ANDY }, attendees: [{ email: "meetings@vistamarconsulting.com" }] })] } });
    expect((await run()).payload.meetings).toHaveLength(1);
  });

  it("goes by start time, like the recordings, and keeps all-day events", async () => {
    events.list.mockResolvedValue({ data: { items: [
      event("under way", { start: { dateTime: "2026-12-14T23:30:00-08:00" } }),
      event("all day", { start: { date: "2026-12-15" }, end: { date: "2026-12-16" } }),
      event("at the start", { start: { dateTime: RANGE.start } }),
    ] } });
    expect((await run()).payload.meetings.map((m) => m.id)).toEqual(["all day", "at the start"]);
  });

  it("counts a cancelled meeting that has no details to show", async () => {
    events.list.mockResolvedValue({ data: { items: [{ id: "gone", status: "cancelled" }] } });
    expect((await run()).payload).toMatchObject({ meetings: [], cancelledWithoutDetails: 1 });
  });

  it.each([
    ["the first page", () => events.list.mockRejectedValue(new Error("calendar down"))],
    ["a later page", () => events.list.mockResolvedValueOnce({ data: { items: [event("a")], nextPageToken: "p2" } }).mockRejectedValueOnce(new Error("calendar down"))],
    ["a series lookup", () => {
      events.list.mockResolvedValue({ data: { items: [{ id: "x", status: "cancelled", recurringEventId: "ser" }] } });
      events.get.mockRejectedValue(new Error("calendar down"));
    }],
  ])("is an error, never a short list, when %s fails", async (_name, arrange) => {
    arrange();
    const res = await run();
    expect(res.statusCode).toBe(502);
    expect(res.payload).not.toHaveProperty("meetings");
  });
});

describe("recordings", () => {
  it("returns Andy's recordings for the range with the server's own access", async () => {
    const { recordings } = (await run()).payload;
    expect(recordings).toEqual([{
      id: "r1", title: "Recording r1", time: "2026-12-15T18:00:00.000Z", durationMinutes: 29.5,
      attendees: [ANDY, "client@example.com"], actionItems: "Send the draft", link: "https://app.fireflies.ai/view/r1",
      summaryStatus: "processed", overview: "Went well", keyPoints: "Point one", decisions: "Launch in May", topics: ["Budget", "Launch"],
    }]);
    const [, opts] = fireflies.mock.calls[0];
    expect(opts.headers.Authorization).toBe(`Bearer ${FF_KEY}`);
    expect(JSON.parse(opts.body).variables).toEqual({
      fromDate: "2026-12-15T08:00:00.000Z", toDate: "2026-12-16T08:00:00.000Z", limit: 50, skip: 0,
    });
  });

  it.each([
    ["no summary", null],
    ["blank fields", { action_items: "", overview: " ", shorthand_bullet: "", topics_discussed: [], extended_sections: [{ title: "Decisions", content: "" }] }],
    ["nulls", { overview: null, topics_discussed: null, extended_sections: null }],
  ])("returns null for what the summary does not have: %s", async (_name, summary) => {
    fireflies.mockResolvedValue(transcripts([recording("r1", { summary, meeting_info: { summary_status: "processing" } })]));
    expect((await run()).payload.recordings[0]).toMatchObject({
      summaryStatus: "processing", overview: null, keyPoints: null, decisions: null, topics: null, actionItems: null,
    });
  });

  it("never asks for the transcript text", async () => {
    await run();
    expect(JSON.parse(fireflies.mock.calls[0][1].body).query).not.toMatch(/sentences|transcript_chapters|speakers/);
  });

  it("reads every page and drops repeats", async () => {
    const full = Array.from({ length: 50 }, (_, i) => recording(`r${i}`));
    fireflies.mockResolvedValueOnce(transcripts(full)).mockResolvedValueOnce(transcripts([recording("r49"), recording("last")]));
    expect((await run()).payload.recordings).toHaveLength(51);
    expect(JSON.parse(fireflies.mock.calls[1][1].body).variables.skip).toBe(50);
  });

  it("leaves out recordings that do not list Andy, and says how many", async () => {
    fireflies.mockResolvedValue(transcripts([recording("r1"), recording("r2", { participants: ["other@example.com"] }), recording("r3", { participants: null, meeting_attendees: null })]));
    const { payload } = await run();
    expect(payload.recordings.map((r) => r.id)).toEqual(["r1"]);
    expect(payload.recordingsWithoutAndy).toBe(2);
  });

  it.each([
    ["Fireflies fails", () => fireflies.mockResolvedValue({ ok: false, status: 500, text: async () => `bad ${FF_KEY}` })],
    ["a later page fails", () => fireflies.mockResolvedValueOnce(transcripts(Array.from({ length: 50 }, (_, i) => recording(`r${i}`)))).mockRejectedValueOnce(new Error("down"))],
    ["the answer has no list", () => fireflies.mockResolvedValue(transcripts(null))],
    ["the server has no Fireflies access", () => vi.stubEnv("FIREFLIES_API_KEY", "")],
  ])("keeps the meetings and reports an error, never an empty list, when %s", async (_name, arrange) => {
    arrange();
    const res = await run();
    expect(res.statusCode).toBe(200);
    expect(res.payload.meetings).toHaveLength(1);
    expect(res.payload.recordings).toBeNull();
    expect(res.payload.recordingsError).toBeTruthy();
    expect(JSON.stringify(res.payload) + logged.join()).not.toContain(FF_KEY);
  });
});

it("is served by the AI dispatcher at /api/ai/brief-meetings", async () => {
  const { default: dispatch } = await import("../../dispatch.js");
  const res = { setHeader() {}, status(c) { this.code = c; return this; }, json() { return this; } };
  await dispatch({ method: "GET", query: { ...RANGE, action: "brief-meetings" }, headers: {} }, res);
  expect(res.code).toBe(401);
});
