// The chosen length must reach BOTH calendars. These tests run the real
// graph-events / google-calendar helpers and fake only the network edge
// (fetch for Outlook, the googleapis client for Google), so the assertions are
// on what each calendar would be sent. No real meeting can be created.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const googleInsert = vi.fn();
vi.mock("googleapis", () => ({
  google: {
    auth: { JWT: class { async authorize() {} } },
    calendar: () => ({ events: { insert: (a) => googleInsert(a) } }),
  },
}));
vi.mock("../_lib/keyvault.js", () => ({
  getGoogleCredentials: async () => ({ client_email: "x", private_key: "x" }),
  getTeamsCredentials: async () => ({ clientId: "x", clientSecret: "x", tenantId: "x", hostUserId: "host" }),
}));
vi.mock("../_lib/auth.js", () => ({ requireAuth: async () => true, requireV2_2Enabled: () => true }));
vi.mock("../_lib/cors.js", () => ({ applyCors: () => false }));

const { default: handler } = await import("../create.js");

const outlookCreate = vi.fn();
const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => "" });
async function fakeFetch(url, opts = {}) {
  const u = String(url);
  if (u.includes("/oauth2/v2.0/token")) return json({ access_token: "t", expires_in: 3600 });
  if (u.endsWith("/calendar/events") && opts.method === "POST") {
    outlookCreate(JSON.parse(opts.body));
    return json({ id: "graph-1", onlineMeeting: { joinUrl: "https://teams.example/join" } });
  }
  if (u.includes("/onlineMeetings?")) return json({ value: [] });
  throw new Error(`Unexpected network call in test: ${opts.method || "GET"} ${u}`);
}

function run(body) {
  const res = {
    statusCode: 0,
    payload: null,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.payload = p; return this; },
  };
  return handler({ method: "POST", body }, res).then(() => res);
}

const oneOff = {
  agenda_id: "agenda-1",
  org_id: "vistamar",
  title: "Standup",
  cadence: null,
  date: "2026-12-15",
  time: "11:00",
  timezone: "America/Los_Angeles",
  attendees: [{ email: "a@example.com", name: "A" }],
};
const weekly = {
  ...oneOff,
  date: null,
  time: null,
  cadence: { frequency: "weekly", day: "tuesday", startDate: "2026-12-15", time: "11:00" },
};

// What each calendar was asked to book.
const outlook = () => outlookCreate.mock.calls[0][0];
const google = () => googleInsert.mock.calls[0][0].requestBody;
function expectBothEnd(end) {
  const tz = "America/Los_Angeles";
  expect(outlook().start).toEqual({ dateTime: "2026-12-15T11:00:00", timeZone: tz });
  expect(google().start).toEqual({ dateTime: "2026-12-15T11:00:00", timeZone: tz });
  expect(outlook().end).toEqual({ dateTime: end, timeZone: tz });
  expect(google().end).toEqual({ dateTime: end, timeZone: tz });
}

beforeEach(() => {
  outlookCreate.mockReset();
  googleInsert.mockReset().mockResolvedValue({ data: { id: "google-1", iCalUID: "ical-1" } });
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/meetings/create — length", () => {
  it.each([
    [30, "2026-12-15T11:30:00"],
    [90, "2026-12-15T12:30:00"],
    [780, "2026-12-16T00:00:00"],
  ])("books a one-off meeting for %i minutes in both calendars", async (duration_minutes, end) => {
    const res = await run({ ...oneOff, duration_minutes });
    expect(res.statusCode).toBe(200);
    expectBothEnd(end);
    expect(outlook().recurrence).toBeUndefined();
    expect(google().recurrence).toBeUndefined();
  });

  it("books a recurring series for the chosen length in both calendars", async () => {
    const res = await run({ ...weekly, duration_minutes: 30 });
    expect(res.statusCode).toBe(200);
    expectBothEnd("2026-12-15T11:30:00");
    expect(outlook().recurrence.pattern.type).toBe("weekly");
    expect(google().recurrence[0]).toMatch(/^RRULE:FREQ=WEEKLY/);
  });

  it.each([["missing", undefined], ["null", null]])("books one hour when the length is %s", async (_, duration_minutes) => {
    const res = await run({ ...oneOff, duration_minutes });
    expect(res.statusCode).toBe(200);
    expectBothEnd("2026-12-15T12:00:00");
  });

  it.each([[0], [-30], ["30"], ["abc"], [NaN], [Infinity], [0.5], [true]])(
    "rejects length %s before touching either calendar",
    async (duration_minutes) => {
      const res = await run({ ...oneOff, duration_minutes });
      expect(res.statusCode).toBe(400);
      expect(res.payload.error).toMatch(/duration_minutes/);
      expect(outlookCreate).not.toHaveBeenCalled();
      expect(googleInsert).not.toHaveBeenCalled();
    },
  );
});
