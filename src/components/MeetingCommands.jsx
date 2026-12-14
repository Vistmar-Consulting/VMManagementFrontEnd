// Puts window.vmMeetings on the page while an active user is signed in, so an
// assistant working in the signed-in tab can move one meeting with
// preview() then apply(). See lib/meetingCommands.js.

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useAuth } from "../contexts/AuthContext.jsx";
import { createMeetingCommands } from "../lib/meetingCommands.js";

export default function MeetingCommands() {
  const { user, profile } = useAuth();
  const queryClient = useQueryClient();
  const uid = profile?.active === true ? user?.uid : null;

  useEffect(() => {
    if (!uid) return undefined;
    window.vmMeetings = createMeetingCommands({
      uid,
      // Same refresh as RescheduleDialog.
      onMoved: () => {
        queryClient.invalidateQueries({ queryKey: ["meetings-list"] });
        queryClient.invalidateQueries({ queryKey: ["agenda-next-occ"] });
      },
    });
    return () => { delete window.vmMeetings; };
  }, [uid, queryClient]);

  return null;
}
