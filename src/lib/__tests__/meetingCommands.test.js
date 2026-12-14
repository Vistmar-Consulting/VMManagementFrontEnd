// preview/apply on window.vmMeetings. fetch and Firestore are stubbed: nothing
// here can reach a calendar, a person or the database.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../firebase.js", () => ({
  db: {},
  auth: { currentUser: { getIdToken: async () => "SECRET-TOKEN" } },
}));
const docs = {}; // "collection/id" → data
let byGraphId = [];
const updateDocMock = vi.fn();
vi.mock("firebase/firestore", () => ({
  doc: (_db, col, id) => `${col}/${id}`,
  getDoc: async (path) => ({ id: path.split("/")[1], exists: () => !!docs[path], data: () => docs[path] }),
  collection: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  getDocs: async () => ({ docs: byGraphId.map((a) => ({ id: a.id, data: () => a })) }),
  serverTimestamp: () => "now",
  updateDoc: (...a) => updateDocMock(...a),
}));

const { createMeetingCommands } = await import("../meetingCommands.js");

// Tue 2026-12-15 4:30–5:00 pm Pacific: already the next day in UTC.
const meeting = (over = {}) => ({
  event_id: "ser1_20261216T003000Z",
  series_id: "ser1",
  m365EventId: "m365-1",
  org_id: "acme",
  title: "Acme - Weekly",
  type: "recurring",
  date: "2026-12-15T16:30:00-08:00",
  end_date: "2026-12-15T17:00:00-08:00",
  organizer_email: "meetings@vistamarconsulting.com",
  attendees: [{ email: "a@example.com", name: "A", status: "accepted" }],
  ...over,
});
const MOVED = { date: "2026-12-17T10:00:00-08:00", end_date: "2026-12-17T10:30:00-08:00" };
const ASK = { title: "acme - weekly", date: "2026-12-15", newDate: "2026-12-17", newTime: "10:00" };

let calendar;
let putReply;
let puts;
let commands;
const onMoved = vi.fn();
const reply = (status, body) => ({ ok: status < 400, status, statusText: "x", json: async () => body });

beforeEach(() => {
  for (const k of Object.keys(docs)) delete docs[k];
  docs["agendas/ser1"] = { title: "Acme - Weekly", meetingDatetime: "old-ts" };
  byGraphId = [];
  updateDocMock.mockReset().mockResolvedValue();
  onMoved.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  calendar = [meeting()];
  puts = [];
  putReply = () => reply(200, { success: true });
  vi.stubGlobal("fetch", vi.fn(async (url, opts) => {
    if (opts.method === "PUT") { puts.push(JSON.parse(opts.body)); return putReply(); }
    const [from, to] = ["start", "end"].map((k) => Date.parse(url.searchParams.get(k)));
    return reply(200, { meetings: calendar.filter((m) => Date.parse(m.date) < to && Date.parse(m.end_date) > from) });
  }));
  commands = createMeetingCommands({ uid: "u1", onMoved });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("preview", () => {
  it("reports the move and changes nothing", async () => {
    const p = await commands.preview(ASK);
    expect(p).toMatchObject({
      ok: true, title: "Acme - Weekly", recurring: true, oldDurationMinutes: 30, durationMinutes: 30,
      attendees: [{ name: "A", email: "a@example.com" }], organizedByMeetings: true, canApply: true,
    });
    expect(p.oldTime).toMatch(/Tue, Dec 15, 2026.*4:30/);
    expect(p.newTime).toMatch(/Thu, Dec 17, 2026.*10:00/);
    expect(puts).toEqual([]);
    expect(updateDocMock).not.toHaveBeenCalled();
    expect(JSON.stringify(p)).not.toContain("SECRET-TOKEN");
  });

  it("an ambiguous title is an error with the candidates", async () => {
    calendar.push(meeting({ event_id: "b", series_id: null, type: "single", title: "Acme - Review" }));
    const p = await commands.preview({ ...ASK, title: "acme" });
    expect(p.ok).toBe(false);
    expect(p.candidates.map((c) => c.title)).toEqual(["Acme - Weekly", "Acme - Review"]);
  });

  it("a full title wins over a longer one that contains it", async () => {
    calendar.push(meeting({ event_id: "b", series_id: "b", title: "Acme - Weekly Extra" }));
    expect((await commands.preview(ASK)).title).toBe("Acme - Weekly");
  });

  it("ignores a series archived in the app, and the same series on other days", async () => {
    calendar.push(meeting({ event_id: "old", series_id: "old" }));
    calendar.push(meeting({ event_id: "ser1_next", date: "2026-12-16T09:00:00-08:00", end_date: "2026-12-16T09:30:00-08:00" }));
    docs["calendar_series/old"] = { archived: true };
    expect((await commands.preview(ASK)).ok).toBe(true);
  });

  it.each([
    ["no match", { title: "nope" }, /No meeting/],
    ["bad time", { newTime: "3pm" }, /HH:mm/],
    ["impossible date", { newDate: "2026-02-31" }, /not a real date/],
    ["skipped hour", { newDate: "2027-03-14", newTime: "02:30" }, /does not exist/],
    ["text length", { durationMinutes: "45" }, /whole number/],
    ["same time", { newDate: "2026-12-15", newTime: "16:30" }, /already at that time/],
  ])("refuses: %s", async (_name, over, message) => {
    const p = await commands.preview({ ...ASK, ...over });
    expect(p.ok).toBe(false);
    expect(p.error).toMatch(message);
  });

  it("says when meetings@ does not organize it, and apply refuses", async () => {
    calendar = [meeting({ organizer_email: "client@example.com" })];
    const p = await commands.preview(ASK);
    expect(p).toMatchObject({ ok: true, organizedByMeetings: false, canApply: false });
    expect((await commands.apply(p.previewId)).error).toMatch(/Organized by client@example.com/);
    expect(puts).toEqual([]);
  });
});

describe("apply", () => {
  const previewed = async (over) => (await commands.preview({ ...ASK, ...over })).previewId;

  it("moves the one occurrence and the agenda, keeping the length", async () => {
    const id = await previewed();
    expect(await commands.apply(id)).toEqual({ ok: true, google: "updated", outlook: "updated", agenda: "updated" });
    expect(puts).toEqual([{
      org_id: "acme", event_id: "ser1", mode: "instance", original_start: "2026-12-16T00:30:00.000Z",
      new_date: "2026-12-17", new_time: "10:00", timezone: "America/Los_Angeles", duration_minutes: 30,
    }]);
    const [ref, data] = updateDocMock.mock.calls[0];
    expect(ref).toBe("agendas/ser1");
    expect(data).toMatchObject({ meetingDatetime: new Date("2026-12-17T18:00:00Z"), rescheduledFrom: "old-ts", updatedByUid: "u1" });
    expect(data).not.toHaveProperty("durationMinutes");
    expect(onMoved).toHaveBeenCalledTimes(1);
    // One preview moves a meeting once.
    expect((await commands.apply(id)).ok).toBe(false);
    expect(puts).toHaveLength(1);
  });

  it("uses a new length when given, and moves a one-time meeting by its own id", async () => {
    calendar = [meeting({ event_id: "one", series_id: null, type: "single" })];
    await commands.apply(await previewed({ durationMinutes: 45 }));
    expect(puts[0]).toMatchObject({ event_id: "one", mode: "series", duration_minutes: 45 });
  });

  it("finds the agenda of a newly created meeting by its Outlook id, and reports none", async () => {
    delete docs["agendas/ser1"];
    byGraphId = [{ id: "random" }];
    await commands.apply(await previewed());
    expect(updateDocMock.mock.calls[0][0]).toBe("agendas/random");
    byGraphId = [];
    expect(await commands.apply(await previewed())).toMatchObject({ ok: true, agenda: "no agenda found" });
  });

  it("two calls at once send one move", async () => {
    const id = await previewed();
    const results = await Promise.all([commands.apply(id), commands.apply(id)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(puts).toHaveLength(1);
  });

  it("refuses what was never previewed", async () => {
    expect((await commands.apply("made-up")).error).toMatch(/Not previewed/);
    expect((await commands.apply()).ok).toBe(false);
    expect(puts).toEqual([]);
  });

  it.each([
    ["time", { date: "2026-12-15T16:45:00-08:00", end_date: "2026-12-15T17:15:00-08:00" }],
    ["length", { end_date: "2026-12-15T17:30:00-08:00" }],
    ["title", { title: "Acme - Renamed" }],
    ["attendees", { attendees: [{ email: "b@example.com" }] }],
    ["already moved by someone", MOVED],
  ])("refuses when the meeting has changed since: %s", async (_name, change) => {
    const id = await previewed();
    calendar = [meeting(change)];
    expect((await commands.apply(id)).error).toMatch(/changed since the preview/);
    expect(puts).toEqual([]);
  });

  it("an RSVP is not a change", async () => {
    const id = await previewed();
    calendar = [meeting({ attendees: [{ email: "a@example.com", name: "A", status: "declined" }] })];
    expect((await commands.apply(id)).ok).toBe(true);
  });

  it("reports a failed agenda write, and a retry finishes it", async () => {
    const id = await previewed();
    updateDocMock.mockRejectedValueOnce(new Error("permission denied"));
    const r = await commands.apply(id);
    expect(r).toMatchObject({ ok: false, google: "updated", outlook: "updated", agenda: "failed" });
    expect(r.error).toMatch(/permission denied/);
    calendar = [meeting(MOVED)];
    expect(await commands.apply(id)).toMatchObject({ ok: true, agenda: "updated" });
    expect(puts).toHaveLength(1); // the calendars are not touched again
  });

  it("a retry never moves another date of the series that starts at the old time", async () => {
    const id = await previewed();
    putReply = () => reply(502, { error: "Outlook down", partial: true });
    await commands.apply(id);
    const twin = meeting({ event_id: "ser1_twin" });
    for (const now of [[meeting(MOVED), twin], [meeting(), { ...twin, ...MOVED }]]) {
      calendar = now;
      expect((await commands.apply(id)).error).toMatch(/not retried/);
    }
    expect(puts).toHaveLength(1);
  });

  it("a length-only change can be retried", async () => {
    const id = await previewed({ newDate: "2026-12-15", newTime: "16:30", durationMinutes: 45 });
    putReply = () => reply(502, { error: "Outlook down", partial: true });
    await commands.apply(id);
    calendar = [meeting({ end_date: "2026-12-15T17:15:00-08:00" })];
    putReply = () => reply(200, { success: true });
    expect((await commands.apply(id)).ok).toBe(true);
  });

  it("a retry that fails outright still says Google moved", async () => {
    const id = await previewed();
    putReply = () => reply(502, { error: "Outlook down", partial: true });
    await commands.apply(id);
    calendar = [meeting(MOVED)];
    putReply = () => reply(500, { error: "no live occurrence" });
    expect(await commands.apply(id)).toMatchObject({ ok: false, google: "updated", outlook: "failed" });
  });

  it("does not move the meeting when several agendas claim it", async () => {
    delete docs["agendas/ser1"];
    byGraphId = [{ id: "r1" }, { id: "r2" }];
    expect((await commands.apply(await previewed())).error).toMatch(/Several agendas/);
    expect(puts).toEqual([]);
  });

  it("reports Google moved but Outlook failed, and a retry sends the same request", async () => {
    const id = await previewed();
    putReply = () => reply(502, { error: "Outlook down", partial: true });
    expect(await commands.apply(id)).toEqual({
      ok: false, google: "updated", outlook: "failed", agenda: "not updated", error: "Outlook down",
    });
    calendar = [meeting(MOVED)];
    putReply = () => reply(200, { success: true });
    expect((await commands.apply(id)).ok).toBe(true);
    expect(puts[1]).toEqual(puts[0]);
  });

  it("separates a refusal from an outcome nobody knows", async () => {
    const id = await previewed();
    putReply = () => reply(409, { error: "no binding" });
    expect(await commands.apply(id)).toMatchObject({ ok: false, google: "not changed", outlook: "not changed" });
    putReply = () => { throw new Error("Failed to fetch"); };
    expect((await commands.apply(id)).google).toMatch(/unknown/);
    putReply = () => reply(401, { error: "expired" });
    expect((await commands.apply(id)).google).toMatch(/unknown/);
    expect(updateDocMock).not.toHaveBeenCalled();
  });
});
