import { describe, it, expect } from "vitest";
import { firefliesAgendaOptions } from "../firefliesAgendaOptions.js";

const agenda = (id, extra = {}) => ({ id, calendarSeriesId: id, title: "Team Sync", organizationId: "acme", ...extra });
const run = (agendas, upcoming, { seriesExtra = {}, orgs = [] } = {}) => {
  const seriesById = {};
  for (const a of agendas) {
    const sid = a.calendarSeriesId || a.id;
    seriesById[sid] = { id: sid, status: "scheduled", organizationId: "acme", ...seriesExtra[sid] };
  }
  return firefliesAgendaOptions({ agendas, seriesById, orgs, upcoming });
};
const ids = (options) => options.map((o) => o.id);
const SPLIT = "aaa_R20260818T200000";

describe("firefliesAgendaOptions", () => {
  it("offers the base agenda when Google has split the series", () => {
    const agendas = [agenda(SPLIT), agenda("aaa", { calendarSeriesId: SPLIT })];
    expect(ids(run(agendas, [{ series_id: SPLIT, date: "2026-12-15T21:00:00Z" }]))).toEqual(["aaa"]);
  });

  it("prefers the calendar's agenda over a second agenda minted for the same meeting", () => {
    const agendas = [agenda("Random1", { calendarSeriesId: "aaa" }), agenda("aaa")];
    expect(ids(run(agendas, [{ event_id: "aaa", date: "2026-12-15T21:00:00Z" }]))).toEqual(["aaa"]);
    expect(ids(run(agendas, []))).toEqual(["aaa"]);
  });

  it("keeps an agenda whose meeting has ended when nothing current shares its name", () => {
    const [only, ...rest] = run([agenda("aaa")], []);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ id: "aaa", label: "Team Sync", detail: "no upcoming meeting" });
  });

  it("adds no detail to a unique name that is on the calendar, or when the calendar is unknown", () => {
    expect(run([agenda("aaa")], [{ series_id: "aaa", date: "2026-12-15T12:00:00" }])[0].detail).toBeNull();
    expect(run([agenda("aaa")], null)[0].detail).toBeNull();
  });

  // New Meeting saves its agenda under a random id; agendas/{series id} only
  // exists once the Calendar page has loaded.
  it("offers a new meeting's own agenda before the calendar page has created one", () => {
    const agendas = [agenda("aaa"), agenda("Random1", { calendarSeriesId: "bbb" })];
    const options = run(agendas, [{ series_id: "bbb", date: "2026-12-15T12:00:00" }]);
    expect(ids(options)).toEqual(["Random1"]);
    expect(options[0].detail).toBeNull();
  });

  it("says so when the only agenda with that name is not the one on the calendar", () => {
    const options = run([agenda("aaa")], [{ series_id: "bbb", title: "Team Sync", date: "2026-12-15T12:00:00" }]);
    expect(options).toMatchObject([{ id: "aaa", detail: "no upcoming meeting" }]);
  });

  it("offers the calendar's agenda even while it still points at a cancelled split piece", () => {
    const agendas = [agenda("aaa"), agenda("bbb", { calendarSeriesId: "bbb_R20260818T200000" })];
    const options = run(agendas, [{ series_id: "bbb_R20261118T200000", date: "2026-12-15T12:00:00" }], {
      seriesExtra: { bbb_R20260818T200000: { status: "cancelled", archived: true } },
    });
    expect(ids(options)).toEqual(["bbb"]);
  });

  it("ignores calendar events of a series that was archived in the app", () => {
    const agendas = [agenda("aaa"), agenda("bbb")];
    const options = run(agendas, [{ series_id: "aaa", date: "2026-12-14T12:00:00" }, { series_id: "bbb", date: "2026-12-15T12:00:00" }], {
      seriesExtra: { aaa: { archived: true } },
    });
    expect(ids(options)).toEqual(["bbb"]);
  });

  it("with the calendar unknown, keeps a copy unless the agenda it copies is listed too", () => {
    const agendas = [agenda("aaa"), agenda("Copy1", { calendarSeriesId: "aaa" }), agenda("Random1", { calendarSeriesId: "bbb" })];
    expect(ids(run(agendas, null))).toEqual(["aaa", "Random1"]);
  });

  it("shows an all-day meeting on its own day, without a time", () => {
    const options = run([agenda("aaa"), agenda("bbb")], [{ series_id: "aaa", date: "2026-12-15" }, { series_id: "bbb", date: "2026-12-16T12:00:00" }]);
    expect(options[0].detail).toBe("next Tue, Dec 15");
  });

  it("keeps a lone agenda even if it is not the one the calendar would open", () => {
    expect(ids(run([agenda("Random1", { calendarSeriesId: "aaa" })], []))).toEqual(["Random1"]);
  });

  it("uses the earliest upcoming date, whatever order the calendar returns", () => {
    const options = run([agenda("aaa"), agenda("bbb")], [
      { series_id: "aaa", date: "2026-12-29T12:00:00" },
      { series_id: "aaa", date: "2026-12-15T12:00:00" },
      { series_id: "bbb", date: "2026-12-16T12:00:00" },
    ]);
    expect(options.map((o) => o.detail)).toEqual([
      expect.stringContaining("next Tue, Dec 15"),
      expect.stringContaining("next Wed, Dec 16"),
    ]);
  });

  it("labels ended same-name meetings as not upcoming, with the created date", () => {
    const createdAt = { toDate: () => new Date(2026, 5, 9) };
    const options = run([agenda("aaa", { createdAt }), agenda("bbb")], []);
    expect(options.map((o) => o.detail)).toEqual([
      "no upcoming meeting · created Jun 9, 2026",
      "no upcoming meeting",
    ]);
  });

  it("does not claim a meeting has ended when the calendar is unknown", () => {
    const options = run([agenda("aaa"), agenda("bbb")], null);
    expect(ids(options)).toEqual(["aaa", "bbb"]);
    options.forEach((o) => expect(o.detail).not.toMatch(/upcoming/));
    options.forEach((o) => expect(o.detail).toBeTruthy());
  });

  it("adds a short id when nothing else tells two options apart", () => {
    const createdAt = { toDate: () => new Date(2026, 5, 9) };
    const options = run([agenda("first-aaaaaa", { createdAt }), agenda("other-bbbbbb", { createdAt })], null);
    expect(options.map((o) => o.detail)).toEqual([
      "created Jun 9, 2026 · id …aaaaaa",
      "created Jun 9, 2026 · id …bbbbbb",
    ]);
  });

  it("names the organization when the same title exists in two", () => {
    const agendas = [agenda("aaa"), agenda("bbb", { organizationId: "globex" })];
    const options = run(agendas, [{ series_id: "bbb", date: "2026-12-15T12:00:00" }], {
      orgs: [{ id: "acme", name: "Acme" }, { id: "globex", name: "Globex" }],
    });
    expect(options.map((o) => o.detail.split(" · ")[0])).toEqual(["Acme", "Globex"]);
  });

  it("still drops untitled, archived, cancelled and orphaned agendas", () => {
    const agendas = [agenda("a", { title: " " }), agenda("b"), agenda("c"), agenda("d")];
    const seriesById = { a: {}, b: { archived: true }, c: { status: "cancelled" } };
    expect(firefliesAgendaOptions({ agendas, seriesById, orgs: [], upcoming: [] })).toEqual([]);
  });
});
