import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../firebase.js", () => ({
  auth: { currentUser: { getIdToken: async () => "token" } },
}));

const { createMeeting } = await import("../meetingsApi.js");

const fetchMock = vi.fn();
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("createMeeting", () => {
  const args = { orgId: "vistamar", title: "Standup", date: "2026-12-15", time: "11:00" };

  it("sends the chosen length as duration_minutes", async () => {
    await createMeeting({ ...args, durationMinutes: 30 });
    expect(sentBody().duration_minutes).toBe(30);
  });

  it("sends no length when the caller gives none, so the server default applies", async () => {
    await createMeeting(args);
    expect(sentBody()).not.toHaveProperty("duration_minutes");
  });
});
