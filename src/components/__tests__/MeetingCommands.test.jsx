// window.vmMeetings exists only while an active user is signed in.

import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";

let authState;
vi.mock("../../contexts/AuthContext.jsx", () => ({ useAuth: () => authState }));
vi.mock("../../lib/meetingCommands.js", () => ({ createMeetingCommands: () => ({ preview() {}, apply() {} }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => null }));

const { default: MeetingCommands } = await import("../MeetingCommands.jsx");

describe("MeetingCommands", () => {
  it("is absent when signed out or inactive, present when active, removed on sign-out", () => {
    authState = { user: null, profile: null };
    const { rerender } = render(<MeetingCommands />);
    expect(window.vmMeetings).toBeUndefined();
    authState = { user: { uid: "u1" }, profile: { active: false } };
    rerender(<MeetingCommands />);
    expect(window.vmMeetings).toBeUndefined();
    authState = { user: { uid: "u1" }, profile: { active: true } };
    rerender(<MeetingCommands />);
    expect(Object.keys(window.vmMeetings)).toEqual(["preview", "apply"]);
    authState = { user: null, profile: null };
    rerender(<MeetingCommands />);
    expect(window.vmMeetings).toBeUndefined();
  });
});
