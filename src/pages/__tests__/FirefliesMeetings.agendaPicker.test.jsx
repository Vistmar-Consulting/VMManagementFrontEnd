// The picker must offer the agenda the calendar opens.
//
// Bug: same-name agendas were collapsed to whichever Firestore returned first
// (document-id order), so recordings were linked to the agenda of a series that
// had since been replaced. The stored meetingDatetime cannot settle it: a
// replaced series keeps the future date it had when it was last synced.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const listMeetingsMock = vi.fn();
const updateDocMock = vi.fn();
let collections = {};

vi.mock("../../lib/meetingsApi.js", () => ({ listMeetings: (a) => listMeetingsMock(a) }));
vi.mock("../../hooks/useCollection.js", () => ({ useCollection: (path) => ({ data: collections[path] || [] }) }));
vi.mock("../../contexts/AuthContext.jsx", () => ({ useAuth: () => ({ user: { uid: "u1" } }) }));
vi.mock("../../firebase.js", () => ({ db: {} }));
vi.mock("firebase/firestore", () => ({
  arrayRemove: (v) => ({ remove: v }),
  arrayUnion: (v) => ({ add: v }),
  doc: (_db, _col, id) => id,
  serverTimestamp: () => "now",
  updateDoc: (...a) => updateDocMock(...a),
}));
vi.mock("../../lib/fireflies.js", () => ({
  GQL_MEETING_LIST: "q",
  firefliesQuery: async () => ({ transcripts: [{ id: "rec1", title: "Team Sync recording", date: Date.now() }] }),
}));
vi.mock("../../components/MeetingDetailModal.jsx", () => ({ default: () => null }));

const { default: FirefliesMeetings } = await import("../FirefliesMeetings.jsx");

vi.setConfig({ testTimeout: 30000 });

const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString();
const agenda = (id, extra = {}) => ({
  id, calendarSeriesId: id, title: "Team Sync", organizationId: "acme", meetingDatetime: inDays(20), ...extra,
});
const series = (id) => ({ id, status: "scheduled", organizationId: "acme" });

async function openPicker(client = new QueryClient()) {
  render(
    <QueryClientProvider client={client}>
      <FirefliesMeetings />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText("Map", { selector: "button" }));
  // The list opens on focus; wait for real options, not the loading row.
  await waitFor(() => expect(document.querySelectorAll('[role="option"]').length).toBeGreaterThan(0), { timeout: 5000 });
  return [...document.querySelectorAll('[role="option"]')];
}

beforeEach(() => {
  updateDocMock.mockReset().mockResolvedValue();
  listMeetingsMock.mockReset().mockResolvedValue({ meetings: [{ series_id: "bbb", event_id: "bbb_1", date: inDays(3) }] });
  collections = { agendas: [agenda("aaa"), agenda("bbb")], calendar_series: [series("aaa"), series("bbb")] };
});

describe("Fireflies agenda picker", () => {
  it("links to the agenda the calendar opens, not the replaced series' agenda", async () => {
    const options = await openPicker();
    expect(options.map((o) => o.textContent)).toEqual(["Team Sync"]);
    fireEvent.click(options[0]);
    await waitFor(() => expect(updateDocMock).toHaveBeenCalled());
    expect(updateDocMock.mock.calls[0][0]).toBe("bbb");
    expect(updateDocMock.mock.calls[0][1].firefliesTitles).toEqual({ add: "Team Sync recording" });
  });

  it("shows both agendas, told apart, when both are on the calendar", async () => {
    listMeetingsMock.mockResolvedValue({
      meetings: [
        { series_id: "aaa", event_id: "aaa_1", date: inDays(2) },
        { series_id: "bbb", event_id: "bbb_1", date: inDays(3) },
      ],
    });
    const texts = (await openPicker()).map((o) => o.textContent);
    expect(texts).toHaveLength(2);
    expect(new Set(texts).size).toBe(2);
    texts.forEach((x) => expect(x).toMatch(/^Team Sync.*next /));
  });

  it("offers nothing until the calendar answers", async () => {
    listMeetingsMock.mockReturnValue(new Promise(() => {}));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <FirefliesMeetings />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText("Map", { selector: "button" }));
    expect(await screen.findByText("Checking the calendar…")).toBeInTheDocument();
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
  });

  it("lists both and says so when the calendar cannot be read, rather than guessing", async () => {
    listMeetingsMock.mockRejectedValue(new Error("calendar down"));
    const options = await openPicker();
    expect(options).toHaveLength(2);
    expect(screen.getByText(/could not be checked/i)).toBeInTheDocument();
  });

  // Visit once while only "aaa" is on the calendar, then replace the series.
  async function visitThenReplace() {
    const client = new QueryClient();
    listMeetingsMock.mockResolvedValue({ meetings: [{ series_id: "aaa", event_id: "aaa_1", date: inDays(3) }] });
    await openPicker(client);
    cleanup();
    await client.invalidateQueries({ queryKey: ["meetings-list"] });
    return client;
  }

  it("waits for the new calendar list instead of deciding from the old one", async () => {
    const client = await visitThenReplace();
    let answer;
    listMeetingsMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    render(
      <QueryClientProvider client={client}>
        <FirefliesMeetings />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText("Map", { selector: "button" }));
    expect(await screen.findByText("Checking the calendar…")).toBeInTheDocument();
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
    answer({ meetings: [{ series_id: "bbb", event_id: "bbb_1", date: inDays(3) }] });
    await waitFor(() => expect(document.querySelectorAll('[role="option"]')).toHaveLength(1), { timeout: 5000 });
    fireEvent.click(document.querySelector('[role="option"]'));
    await waitFor(() => expect(updateDocMock).toHaveBeenCalled());
    expect(updateDocMock.mock.calls[0][0]).toBe("bbb");
  });

  it("stops trusting the old list when the refresh fails", async () => {
    const client = await visitThenReplace();
    listMeetingsMock.mockRejectedValue(new Error("calendar down"));
    expect(await openPicker(client)).toHaveLength(2);
    expect(screen.getByText(/could not be checked/i)).toBeInTheDocument();
  });

  it("waits for the calendar after Refresh is pressed, even when the list is recent", async () => {
    await openPicker();
    listMeetingsMock.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByTestId("RefreshIcon").closest("button"));
    expect(await screen.findByText("Checking the calendar…")).toBeInTheDocument();
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
  });
});
