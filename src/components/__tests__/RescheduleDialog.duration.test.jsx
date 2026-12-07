// RescheduleDialog: the meeting length can be changed while rescheduling,
// and the date is picked from an inline calendar that expands in place.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";

const rescheduleMeetingMock = vi.fn();
vi.mock("../../lib/meetingsApi.js", () => ({
  rescheduleMeeting: (vars) => rescheduleMeetingMock(vars),
}));
vi.mock("../../contexts/AuthContext.jsx", () => ({ useAuth: () => ({ user: { uid: "u1" } }) }));
vi.mock("../../firebase.js", () => ({ db: {} }));
const updateDocMock = vi.fn();
vi.mock("firebase/firestore", () => ({
  doc: vi.fn(() => "docref"),
  serverTimestamp: vi.fn(),
  updateDoc: (...a) => updateDocMock(...a),
}));
vi.mock("@tanstack/react-query", async () => {
  const { useState } = await import("react");
  return {
    useQueryClient: () => ({ invalidateQueries: vi.fn() }),
    useMutation: ({ mutationFn, onSuccess }) => {
      const [isPending, setPending] = useState(false);
      return {
        isPending,
        mutate: async (vars) => { setPending(true); await mutationFn(vars); setPending(false); onSuccess?.(); },
      };
    },
  };
});

const { default: RescheduleDialog } = await import("../RescheduleDialog.jsx");

// Monday 2026-12-07 10:00–11:00 local, weekly series.
const MEETING = {
  event_id: "ev_20261207T180000Z",
  series_id: "ev",
  type: "recurring",
  title: "GV - Weekly",
  date: new Date(2026, 11, 7, 10, 0).toISOString(),
  end_date: new Date(2026, 11, 7, 11, 0).toISOString(),
  org_id: "golden-vision",
};

function renderDialog(props = {}) {
  return render(
    <LocalizationProvider dateAdapter={AdapterDateFns}>
      <RescheduleDialog meeting={MEETING} agenda={{ id: "ev" }} onClose={vi.fn()} onSuccess={vi.fn()} {...props} />
    </LocalizationProvider>
  );
}

vi.setConfig({ testTimeout: 30000 });

beforeEach(() => {
  rescheduleMeetingMock.mockReset().mockResolvedValue({ success: true });
  updateDocMock.mockReset().mockResolvedValue();
});

describe("RescheduleDialog length", () => {
  it("defaults to the meeting's current length", async () => {
    renderDialog();
    expect(screen.getByText("1 hr", { selector: "button" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByText("Reschedule", { selector: "button" }));
    await waitFor(() => expect(rescheduleMeetingMock).toHaveBeenCalled());
    expect(rescheduleMeetingMock.mock.calls[0][0].durationMinutes).toBe(60);
  });

  it("sends the new length for the entire series and writes it to the agenda", async () => {
    renderDialog();
    fireEvent.click(screen.getByText("Entire series").closest("button"));
    fireEvent.click(screen.getByText("30 min", { selector: "button" }));
    expect(screen.getByText(/Length changes from 1 hr to 30 min/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Reschedule", { selector: "button" }));
    await waitFor(() => expect(rescheduleMeetingMock).toHaveBeenCalled());
    const vars = rescheduleMeetingMock.mock.calls[0][0];
    expect(vars).toMatchObject({ mode: "series", eventId: "ev", durationMinutes: 30, newTime: "10:00" });
    await waitFor(() => expect(updateDocMock).toHaveBeenCalled());
    expect(updateDocMock.mock.calls[0][1].durationMinutes).toBe(30);
  });

  it("a one-meeting length change does not touch the series agenda's length", async () => {
    renderDialog();
    fireEvent.click(screen.getByText("30 min", { selector: "button" }));
    fireEvent.click(screen.getByText("Reschedule", { selector: "button" }));
    await waitFor(() => expect(updateDocMock).toHaveBeenCalled());
    expect(rescheduleMeetingMock.mock.calls[0][0]).toMatchObject({ mode: "instance", durationMinutes: 30 });
    expect(updateDocMock.mock.calls[0][1]).not.toHaveProperty("durationMinutes");
  });

  it("keeps an off-list length selectable", () => {
    renderDialog({ meeting: { ...MEETING, end_date: new Date(2026, 11, 7, 10, 50).toISOString() } });
    expect(screen.getByText("50 min", { selector: "button" })).toHaveAttribute("aria-checked", "true");
  });
});

describe("RescheduleDialog date and time", () => {
  it("picks a date from the expanding calendar", async () => {
    renderDialog();
    // Text queries: role queries over the open calendar are too slow in jsdom
    // (see dev/sessions/v0_4_21_Andrew_TEST_TIMEOUTS).
    fireEvent.click(screen.getByText("New date").closest("button"));
    fireEvent.click(await screen.findByText("9", { selector: "button" }));
    fireEvent.click(screen.getByText("Reschedule", { selector: "button" }));
    await waitFor(() => expect(rescheduleMeetingMock).toHaveBeenCalled());
    expect(rescheduleMeetingMock.mock.calls[0][0]).toMatchObject({ newDate: "2026-12-09", newTime: "10:00" });
  });

  it("picks a start time from the grid", async () => {
    renderDialog();
    fireEvent.click(screen.getByText("New time").closest("button"));
    fireEvent.click(await screen.findByText("2:30", { selector: "button" }));
    fireEvent.click(screen.getByText("Reschedule", { selector: "button" }));
    await waitFor(() => expect(rescheduleMeetingMock).toHaveBeenCalled());
    expect(rescheduleMeetingMock.mock.calls[0][0].newTime).toBe("14:30");
  });
});
