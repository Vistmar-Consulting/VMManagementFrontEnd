// Options for the Fireflies page's "Map to agenda…" picker. No React, no Firestore.
//
// Several agendas can carry one meeting's name: a series that was replaced, a
// Google recurrence split, a second agenda minted at creation. Only one of them
// is the agenda the calendar opens, and that is the one to offer. The calendar
// list decides it. The agenda's stored meetingDatetime cannot: a replaced series
// keeps the future date it had when it was last synced.

import { format } from "date-fns";

import { agendaIdForMeeting, baseSeriesId } from "./agendaIds.js";

// agendaId → start of its next meeting, keyed exactly as the calendar opens it.
function nextMeetingByAgenda(upcoming) {
  const next = new Map();
  for (const m of upcoming || []) {
    const id = agendaIdForMeeting(m);
    const at = m.date ? new Date(m.date) : null;
    if (!id || !at || Number.isNaN(at.getTime())) continue;
    if (!next.has(id) || at < next.get(id)) next.set(id, at);
  }
  return next;
}

/**
 * upcoming: /api/meetings/list entries from today on, or null when the calendar
 * could not be read. Unknown is not the same as "nothing upcoming": with null,
 * every same-name candidate is offered instead of guessing between them.
 *
 * Returns [{ id, label, organizationId, detail }]. `detail` tells same-name
 * options apart and is null when the name is unique.
 */
export function firefliesAgendaOptions({ agendas, seriesById, orgs, upcoming }) {
  const next = nextMeetingByAgenda(upcoming);

  // Active agendas only: titled, with a series that exists and is not archived
  // or cancelled. Grouped per meeting name + org.
  const groups = new Map();
  for (const a of agendas || []) {
    const label = (a.title || "").trim();
    const s = seriesById[a.calendarSeriesId || a.id];
    if (!label || !s || s.archived || s.status === "cancelled") continue;
    const organizationId = a.organizationId || s.organizationId || null;
    const key = `${label.toLowerCase()}|${organizationId || ""}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ agenda: a, id: a.id, label, organizationId });
  }

  const options = [...groups.values()].flatMap((group) => {
    const onCalendar = group.filter((o) => next.has(o.id));
    if (onCalendar.length) return onCalendar;
    // Nothing upcoming (or unknown): keep the ids the calendar could open,
    // which drops recurrence-split and second-minted copies.
    const openable = group.filter((o) => o.id === baseSeriesId(o.agenda.calendarSeriesId || o.id));
    return openable.length ? openable : group;
  });

  const sameName = new Map();
  for (const o of options) {
    const k = o.label.toLowerCase();
    sameName.set(k, [...(sameName.get(k) || []), o]);
  }

  const described = options
    .map(({ agenda, ...o }) => {
      const twins = sameName.get(o.label.toLowerCase());
      if (twins.length === 1) return { ...o, detail: null };
      const created = agenda.createdAt?.toDate?.();
      const parts = [];
      if (twins.some((x) => x.organizationId !== o.organizationId)) {
        parts.push((orgs || []).find((g) => g.id === o.organizationId)?.name || o.organizationId || "no organization");
      }
      if (next.has(o.id)) parts.push(`next ${format(next.get(o.id), "EEE, MMM d, h:mm a")}`);
      else if (upcoming) parts.push("no upcoming meeting");
      if (created) parts.push(`created ${format(created, "MMM d, yyyy")}`);
      return { ...o, detail: parts.join(" · ") || "created date unknown" };
    });

  // Two same-name agendas can also share a date; fall back to the id.
  const text = (o) => `${o.label.toLowerCase()}|${o.detail}`;
  const count = new Map();
  for (const o of described) count.set(text(o), (count.get(text(o)) || 0) + 1);
  return described
    .map((o) => (count.get(text(o)) > 1 ? { ...o, detail: `${o.detail} · id …${o.id.slice(-6)}` } : o))
    .sort((x, y) => x.label.localeCompare(y.label));
}
