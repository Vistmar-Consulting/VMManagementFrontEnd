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
    expect(only).toMatchObject({ id: "aaa", label: "Team Sync", detail: null });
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
