// Both dialogs that create a meeting must pass the chosen length to
// createMeeting, not only save it on the agenda.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";

const createMeetingMock = vi.fn();
const addDocMock = vi.fn();
const updateDocMock = vi.fn();

vi.mock("../../lib/meetingsApi.js", () => ({ createMeeting: (a) => createMeetingMock(a) }));
vi.mock("../../hooks/useOrgMembers.js", () => ({
  useOrgMembers: (slug) => ({
    data: slug === "vistamar" ? [{ id: "a", name: "Andy Deemer", email: "adeemer@vistamarconsulting.com" }] : [],
  }),
}));
vi.mock("../../contexts/AuthContext.jsx", () => ({ useAuth: () => ({ user: { uid: "u1" } }) }));
vi.mock("../../firebase.js", () => ({ db: {} }));
vi.mock("firebase/firestore", () => ({
  addDoc: (...a) => addDocMock(...a),
  updateDoc: (...a) => updateDocMock(...a),
  setDoc: vi.fn(async () => {}),
  collection: vi.fn(),
  doc: vi.fn(),
  serverTimestamp: vi.fn(),
}));
vi.mock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));

const { default: NewMeetingDialog } = await import("../NewMeetingDialog.jsx");
const { default: ScheduleCreateDialog } = await import("../ScheduleCreateDialog.jsx");

// Full dialog renders with x-date-pickers are slow in jsdom.
vi.setConfig({ testTimeout: 30000 });

const wrap = (ui) => render(<LocalizationProvider dateAdapter={AdapterDateFns}>{ui}</LocalizationProvider>);

function openNewMeeting() {
  wrap(<NewMeetingDialog orgs={[{ id: "vistamar", name: "Vistamar", type: "internal" }]} users={[]} onClose={vi.fn()} />);
  fireEvent.change(screen.getByLabelText(/Meeting title/), { target: { value: "Standup" } });
  fireEvent.mouseDown(screen.getByLabelText(/Organization/));
  fireEvent.click(screen.getByText("Vistamar", { selector: "li" }));
  const teammate = screen.getByPlaceholderText("Add Vistamar teammate…");
  fireEvent.mouseDown(teammate);
  fireEvent.keyDown(teammate, { key: "ArrowDown" });
  fireEvent.keyDown(teammate, { key: "Enter" });
  fireEvent.click(screen.getAllByText("Add", { selector: "button" })[0]);
  return { lengthLabel: "Duration (min)", submit: /^Create/ };
}

function openSchedule() {
  wrap(
    <ScheduleCreateDialog
      agenda={{ title: "Standup", organizationId: "vistamar", attendees: [{ email: "a@example.com", name: "A" }] }}
      agendaId="agenda-1"
      orgs={[]}
      onClose={vi.fn()}
    />,
  );
  return { lengthLabel: "Duration (minutes)", submit: /^Schedule$/ };
}

beforeEach(() => {
  createMeetingMock.mockReset().mockResolvedValue({ eventId: "g1", m365EventId: "m1" });
  addDocMock.mockReset().mockResolvedValue({ id: "agenda-1" });
  updateDocMock.mockReset().mockResolvedValue();
});

describe.each([
  ["NewMeetingDialog", openNewMeeting],
  ["ScheduleCreateDialog", openSchedule],
])("%s length", (_, open) => {
  it.each([["One-time", false], ["Weekly", true]])("sends the chosen length for a %s meeting", async (frequency, recurring) => {
    const { lengthLabel, submit } = open();
    fireEvent.click(screen.getByText(frequency));
    fireEvent.change(screen.getByLabelText(lengthLabel), { target: { value: "30" } });
    fireEvent.click(screen.getByText(submit, { selector: "button" }));
    await waitFor(() => expect(createMeetingMock).toHaveBeenCalled());
    const sent = createMeetingMock.mock.calls[0][0];
    expect(sent.durationMinutes).toBe(30);
    expect(Boolean(sent.cadence)).toBe(recurring);
  });

  it("sends one hour when the length is left alone", async () => {
    const { submit } = open();
    fireEvent.click(screen.getByText(submit, { selector: "button" }));
    await waitFor(() => expect(createMeetingMock).toHaveBeenCalled());
    expect(createMeetingMock.mock.calls[0][0].durationMinutes).toBe(60);
  });
});
