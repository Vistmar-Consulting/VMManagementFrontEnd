// V2.2.1 — Agenda detail page (Overview view first).
// V2.2.2c — Working view chrome: Action Bar + ContentGrid + Sidebar shells.
//
// Per docs/AGENDA_DETAIL_PAGE_REFERENCE.md §10 port order. Working view body
// (AgendaTopicCard with KPI strip + Mini Project Board) ships in V2.2.2d/e.
// V2.2.2c renders the layout shell + a fully wired Attendees sidebar + a
// placeholder Meeting Focus KPI grid + a working Join Meeting button.
//
// Data: useDoc("agendas/:agendaId") + useDoc("calendar_series/:seriesId")
// + useCollection("agendas/:agendaId/topics"). Topic bodies + Open Floor are
// rich HTML (topic.bodyHtml / agenda.openFloorHtml). The old per-bullet
// talkingPoints/notes/openFloor subscriptions were removed in the v0.2.4
// rich-text cutover (the agenda-level openFloor read that remains only feeds
// the ActionBar Meeting-Prep email). All writes go straight to
// Firestore — no API/Graph mutation in this slice.

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate, Link as RouterLink } from "react-router-dom";
import { useLocalStorage } from "@uidotdev/usehooks";
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import ArrowBack from "@mui/icons-material/ArrowBack";
import ArrowDropDown from "@mui/icons-material/ArrowDropDown";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import Check from "@mui/icons-material/Check";
import ExpandMore from "@mui/icons-material/ExpandMore";
import ForumOutlined from "@mui/icons-material/ForumOutlined";
import HistoryIcon from "@mui/icons-material/History";
import MoreVert from "@mui/icons-material/MoreVert";
import PersonAdd from "@mui/icons-material/PersonAdd";
import ScheduleIcon from "@mui/icons-material/Schedule";

import { DragDropContext, Draggable, Droppable } from "@hello-pangea/dnd";

import AgendaHistoryDialog from "../components/AgendaHistoryDialog.jsx";
import { getContrastText, getTextColor, hexToRgba } from "../theme/pillColors.js";
import SyncMeetingDialog from "../components/SyncMeetingDialog.jsx";
import AgendaChatPanel, { AGENDA_CHAT_WIDTH } from "../components/AgendaChatPanel.jsx";
import CancelAgendaDialog from "../components/CancelAgendaDialog.jsx";
import CancelMeetingDialog from "../components/CancelMeetingDialog.jsx";
import ManageGuestsDialog from "../components/ManageGuestsDialog.jsx";
import MemberAvatar from "../components/MemberAvatar.jsx";
import MiniProjectBoard from "../components/MiniProjectBoard.jsx";
import OrgAssignDialog from "../components/OrgAssignDialog.jsx";
import RescheduleDialog from "../components/RescheduleDialog.jsx";
import ScheduleCreateDialog from "../components/ScheduleCreateDialog.jsx";
import SendInviteDialog from "../components/SendInviteDialog.jsx";
import TopicEditDialog from "../components/TopicEditDialog.jsx";
import { useItems } from "../hooks/useItems.js";
import { usePeople } from "../hooks/usePeople.js";
import { EMPTY_PEOPLE } from "../lib/people.js";
import { tagsForOrg } from "../lib/tagScope.js";
import { agendaTree, removedFromTopic, topicOrgId, topicTree } from "../lib/topicItems.js";
import { addTopic, deleteTopic, editAgenda, editTopic } from "../lib/agendaEdits.js";
import { memberName } from "../lib/boardChat/snapshot.js";
import TaskBoardFilesModal from "../components/TaskBoardFilesModal.jsx";
import TaskBoardModal from "../components/TaskBoardModal.jsx";
import { format, formatDistanceToNow, parseISO, addDays } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { listMeetings } from "../lib/meetingsApi.js";
import {
  arrayRemove,
  arrayUnion,
  doc,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";

import { db } from "../firebase.js";
import { useAuth } from "../contexts/AuthContext.jsx";
import { useCollection } from "../hooks/useCollection.js";
import { useDoc } from "../hooks/useDoc.js";
import { visibleAttendees } from "../lib/meetingHelpers.js";
import { SCORECARD_BY_KEY, countScorecards, countTasksByAssignee } from "../lib/scorecards.js";
import { agendaRoomId } from "../lib/agendaRoom.js";
import { sendMeetingPrep, sendScheduleEmail } from "../lib/meetingsApi.js";
import PastMeetingsCard from "../components/PastMeetingsCard.jsx";

import { EditorFocusProvider, useEditorFocus } from "../components/editor/editorFocus.jsx";
import { LiveblocksRoot, RoomProvider } from "../lib/liveblocks.js";
import { CollabFlushRegistryProvider, useCollabFlushRegistry } from "../components/editor/CollabFlushRegistry.jsx";
import CollabBodyEditor from "../components/editor/CollabBodyEditor.jsx";
import AgendaPresence from "../components/AgendaPresence.jsx";
import PresentationModeToggle from "../components/PresentationModeToggle.jsx";
import { presentationModeSx, presentationClassName } from "../components/editor/caretVisibility.js";
import SharedEditorToolbar from "../components/editor/SharedEditorToolbar.jsx";
import AgendaTOC from "../components/AgendaTOC.jsx";
import { htmlToLines } from "../lib/agendaHtml.js";
import { ChevronDown, GripVertical, Trash2 } from "lucide-react";
import { t } from "../theme/tokens.js";

const inputBase = {
  border: "none",
  borderBottom: "1.5px solid transparent",
  outline: "none",
  background: "transparent",
  width: "100%",
  cursor: "text",
  fontFamily: "inherit",
  fontSize: "inherit",
  color: "inherit",
  transition: "border-color 0.12s",
  "&:focus": { borderBottomColor: t.copper },
};

// Shared visual for every Overview section title — topic headings (editable)
// and the Open Floor toggle header both use this so they look identical.
const sectionTitleSx = {
  fontFamily: t.serif,
  fontSize: 15,
  fontWeight: 700,
  color: t.ink,
  borderBottom: `1.5px solid ${t.copper}`,
  py: "2px",
  mb: "6px", // ~6pt gap between the title and its first line of body text
};

const ANCHOR_SCROLL_MT = 56;

// ─── Hero ──────────────────────────────────────────────────────────────

function ViewToggle({ value, onChange }) {
  const cell = (v, label) => (
    <Box
      onClick={() => onChange(v)}
      sx={{
        px: 2,
        py: 0.6,
        fontSize: 12,
        fontWeight: value === v ? 600 : 500,
        color: value === v ? t.ink : t.ink3,
        background: value === v ? "white" : "transparent",
        boxShadow: value === v ? "0 1px 3px rgba(0,0,0,0.12)" : "none",
        borderRadius: 1.5,
        cursor: "pointer",
        userSelect: "none",
      }}
    >
      {label}
    </Box>
  );
  return (
    <Box sx={{ display: "inline-flex", gap: 0.5, p: 0.5, background: t.cream3, borderRadius: 2 }}>
      {cell("overview", "Overview")}
      {cell("working", "Working")}
    </Box>
  );
}

function AgendaHero({ agenda, agendaId, calendarSeries, orgs, viewMode, setViewMode }) {
  const { user } = useAuth();
  const [titleDraft, setTitleDraft] = useState(agenda?.title || "");
  const [orgPickerOpen, setOrgPickerOpen] = useState(false);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [scheduleCreateOpen, setScheduleCreateOpen] = useState(false);

  // Recurring agendas store a frozen meetingDatetime (the instance they were
  // bound to — reconcile never rolls it forward), so the hero/reschedule must
  // compute the NEXT upcoming occurrence from the live meetings API, the same
  // source the Calendar uses. One-time meetings just use agenda.meetingDatetime.
  const isRecurring = !!calendarSeries?.recurrence;
  // The agenda references a series but it hasn't loaded yet → we don't know if
  // it's recurring, so don't show the (possibly stale) stored date in the
  // meantime. Prevents a flash of a past instance before the series resolves.
  const seriesPending = !!agenda?.calendarSeriesId && !calendarSeries;
  const seriesMatchId = calendarSeries?.googleSeriesEventId || calendarSeries?.id || null;
  const { data: occData } = useQuery({
    queryKey: ["agenda-next-occ", seriesMatchId],
    queryFn: () => listMeetings({ start: new Date().toISOString(), end: addDays(new Date(), 120).toISOString() }),
    enabled: isRecurring && !!seriesMatchId,
    staleTime: 60 * 60_000,
    gcTime: Infinity,
    refetchOnWindowFocus: true,
  });
  const nextOccurrence = useMemo(() => {
    if (!isRecurring || !seriesMatchId) return null;
    const cutoff = Date.now() - 12 * 3600 * 1000; // keep today's meeting visible
    const future = (occData?.meetings || [])
      .filter((m) => (m.series_id || m.event_id) === seriesMatchId && m.date)
      .map((m) => ({ start: new Date(m.date), end: m.end_date ? new Date(m.end_date) : null }))
      .filter((x) => !isNaN(x.start) && x.start.getTime() >= cutoff)
      .sort((a, b) => a.start - b.start);
    return future[0] || null;
  }, [occData, isRecurring, seriesMatchId]);

  // Build a "meeting" object in the same shape RescheduleDialog expects
  // (originally consumed the Calendar popover's API rows). The dialog reads
  // event_id / series_id / m365EventId / date / end_date / type / org_id and
  // (V2.1.1) dual-writes the new meetingDatetime to the agenda doc after the
  // API succeeds — `agenda` prop passes through for the Firestore write.
  const rescheduleMeeting = useMemo(() => {
    if (!agenda) return null;
    // Prefer the next live occurrence for recurring meetings (the stored
    // meetingDatetime is a frozen past instance); fall back to the stored one.
    const storedDt = agenda.meetingDatetime?.toDate ? agenda.meetingDatetime.toDate() : null;
    const dt = (isRecurring && nextOccurrence?.start) ? nextOccurrence.start : storedDt;
    const endDt = (isRecurring && nextOccurrence?.end)
      ? nextOccurrence.end
      : (dt && agenda.durationMinutes ? new Date(dt.getTime() + agenda.durationMinutes * 60000) : null);
    return {
      event_id: agenda.googleEventId || null,
      series_id: calendarSeries?.googleSeriesEventId || null,
      m365EventId: agenda.graphEventId || calendarSeries?.graphEventId || null,
      iCalUID: agenda.iCalUID || null,
      date: dt ? dt.toISOString() : null,
      end_date: endDt ? endDt.toISOString() : null,
      type: calendarSeries?.recurrence ? "recurring" : "single",
      title: agenda.title || calendarSeries?.title || "",
      teams_url: agenda.teamsUrl || calendarSeries?.teamsUrl || null,
      attendees: agenda.attendees || [],
      org_id: agenda.organizationId || calendarSeries?.organizationId || "unspecified",
    };
  }, [agenda, calendarSeries, isRecurring, nextOccurrence]);

  // Boundness uses the same canonical signal as the action bar, cancel, and
  // manage-guests dialogs (agenda.graphEventId || calendarSeries.graphSeriesEventId).
  // The Hero previously gated on calendarSeries.graphEventId — a field the
  // create path never writes and reconcile only writes when an m365EventId is
  // present (rare under the Google-primary architecture). That made bound
  // recurring agendas fall through to the "schedule" (mint-new) flow, risking a
  // duplicate calendar event on click. RescheduleDialog reschedules via
  // series_id / event_id (Google ids), not m365EventId, so this is purely a
  // boundness gate.
  const isBound = !!(agenda?.graphEventId || calendarSeries?.graphSeriesEventId);
  const canReschedule = !!(isBound && rescheduleMeeting?.date);
  // Only offer the create (mint-new-event) flow for genuinely unbound agendas —
  // never for a bound one, or we'd mint a duplicate event.
  const canScheduleCreate = !isBound;
  const teamsUrl = agenda?.teamsUrl || calendarSeries?.teamsUrl || null;

  useEffect(() => {
    setTitleDraft(agenda?.title || "");
  }, [agenda?.title]);

  // Read precedence: calendar_series (canonical for bound agendas) →
  // agenda doc (covers unbound agendas where the user assigned an org
  // before scheduling). The picker still writes to calendar_series for
  // bound agendas, but for unbound it writes to agenda (no series doc
  // exists yet — ScheduleCreateDialog mints it on first save).
  const seriesOrgId = calendarSeries?.organizationId || agenda?.organizationId || null;
  const seriesId = calendarSeries?.id || agenda?.calendarSeriesId || agendaId;
  const orgName = useMemo(() => {
    if (!seriesOrgId) return null;
    return (orgs || []).find((o) => o.id === seriesOrgId)?.name || seriesOrgId;
  }, [orgs, seriesOrgId]);
  const orgAccent = useMemo(() => {
    if (!seriesOrgId) return null;
    return (orgs || []).find((o) => o.id === seriesOrgId)?.accentColor || null;
  }, [orgs, seriesOrgId]);

  const persistTitle = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === agenda?.title) return;
    await editAgenda(agendaId, { title: trimmed }, user?.uid);
  };

  // Display the next upcoming occurrence for recurring meetings; the stored
  // meetingDatetime (a frozen past instance) only drives one-time meetings.
  // For recurring meetings ONLY use the live next occurrence — never the stored
  // (frozen, often past) meetingDatetime, so the hero never flashes a stale
  // date. While the series doc or the occurrence query is still loading, show a
  // loading placeholder rather than the stored date. One-time meetings use stored.
  const occLoading = seriesPending || (isRecurring && occData === undefined);
  const meetingDt = (seriesPending || isRecurring)
    ? (nextOccurrence?.start || null)
    : (agenda?.meetingDatetime?.toDate ? agenda.meetingDatetime.toDate() : null);
  return (
    <Box sx={{ py: 5, px: 4, textAlign: "center" }}>
      <TextField
        value={titleDraft}
        onChange={(e) => setTitleDraft(e.target.value)}
        onBlur={persistTitle}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        fullWidth
        variant="standard"
        placeholder="Untitled Meeting"
        InputProps={{ disableUnderline: true, sx: { fontFamily: t.serif, fontSize: { xs: 24, sm: 28 }, fontWeight: 500, color: t.ink, textAlign: "center" } }}
        inputProps={{ style: { textAlign: "center" } }}
        sx={{ maxWidth: 720, mx: "auto", display: "block" }}
      />

      <Tooltip title={canReschedule ? "Click to reschedule" : canScheduleCreate ? "Click to schedule this meeting" : ""}>
        <Box
          onClick={
            canReschedule
              ? () => setRescheduleOpen(true)
              : canScheduleCreate
                ? () => setScheduleCreateOpen(true)
                : undefined
          }
          sx={{
            display: "inline-flex",
            justifyContent: "center",
            alignItems: "center",
            gap: 1,
            mt: 1.5,
            mx: "auto",
            px: 1.5,
            py: 0.5,
            borderRadius: 1,
            color: t.ink3,
            cursor: canReschedule || canScheduleCreate ? "pointer" : "default",
            transition: "background 0.15s, border-color 0.15s",
            border: canScheduleCreate ? `1px dashed ${t.copper}` : "1px solid transparent",
            background: canScheduleCreate ? t.copperFaint : "transparent",
            "&:hover":
              canReschedule
                ? { background: t.cream2, borderColor: t.cream3 }
                : canScheduleCreate
                  ? { background: "rgba(184,115,51,0.15)", borderColor: t.copper }
                  : {},
          }}
        >
          <ScheduleIcon sx={{ fontSize: 16, color: canScheduleCreate ? t.copper : "inherit" }} />
          <Typography sx={{ fontSize: 14, color: canScheduleCreate ? t.copper : t.ink3, fontWeight: canScheduleCreate ? 600 : 400 }}>
            {meetingDt
              ? format(meetingDt, "EEEE, MMMM d 'at' h:mm a")
              : occLoading
                ? "Loading next date…"
                : canScheduleCreate
                  ? "Schedule this meeting"
                  : isRecurring
                    ? "No upcoming instances"
                    : "Date not set"}
          </Typography>
          {/* Cadence label removed — the hero shows only the actual upcoming
              meeting schedule (date/time), not the recurrence cadence. */}
        </Box>
      </Tooltip>

      {teamsUrl && (
        <Box sx={{ display: "flex", justifyContent: "center", mt: 1.25 }}>
          <Box
            component="a"
            href={teamsUrl}
            target="_blank"
            rel="noopener noreferrer"
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: 0.75,
              px: 1.5,
              py: 0.6,
              borderRadius: 1,
              border: "1px solid #e0e0f0",
              color: "#5059C9",
              fontSize: 13,
              fontWeight: 600,
              textDecoration: "none",
              transition: "background 0.15s, border-color 0.15s",
              "&:hover": { background: "#f3f4fb", borderColor: "#5059C9" },
            }}
          >
            <TeamsLogo size={16} />
            Join Meeting
          </Box>
        </Box>
      )}

      {/* View toggle sits under the schedule — title → schedule → toggle forms a
          centered column of the meeting's interactive controls. */}
      <Box sx={{ display: "flex", justifyContent: "center", mt: 1.5 }}>
        <ViewToggle value={viewMode} onChange={setViewMode} />
      </Box>

      {/* Organization row removed from the hero (org is set via the
          calendar_series; the Working hero stays clean). OrgAssignDialog
          retained below but no longer triggered from the hero. */}

      {orgPickerOpen && seriesId && (
        <OrgAssignDialog
          seriesId={seriesId}
          currentOrgId={seriesOrgId}
          orgs={orgs}
          onClose={() => setOrgPickerOpen(false)}
        />
      )}

      {rescheduleOpen && rescheduleMeeting && (
        <RescheduleDialog
          meeting={rescheduleMeeting}
          agenda={{ id: agendaId, ...agenda }}
          onClose={() => setRescheduleOpen(false)}
          onSuccess={() => setRescheduleOpen(false)}
        />
      )}

      {scheduleCreateOpen && (
        <ScheduleCreateDialog
          agenda={agenda}
          agendaId={agendaId}
          calendarSeries={calendarSeries}
          orgs={orgs}
          onClose={() => setScheduleCreateOpen(false)}
        />
      )}
    </Box>
  );
}

// ─── Overview topic ────────────────────────────────────────────────────

export function OverviewTopic({ topic, agendaId, dragHandleProps, collapsed, onToggleCollapsed }) {
  const { user } = useAuth();
  const focus = useEditorFocus();
  const bodyRef = useRef(null);
  const [name, setName] = useState(topic.name || "");

  // A collapsed body is out of sight, so the shared toolbar must stop
  // targeting it — otherwise a toolbar click edits text nobody can see.
  useEffect(() => {
    if (!collapsed) return;
    const active = focus?.activeEditor;
    if (active && !active.isDestroyed && bodyRef.current?.contains(active.view.dom)) {
      focus.setActiveEditor(null);
    }
  }, [collapsed, focus]);

  useEffect(() => setName(topic.name || ""), [topic.name]);

  const persistName = async () => {
    const trimmed = name.trim() || "New Topic";
    if (trimmed === topic.name) return;
    await editTopic(agendaId, topic.id, { name: trimmed }, user?.uid);
  };

  const handleDelete = async () => {
    if (!window.confirm(`Delete topic "${topic.name || "Untitled"}"? This removes the whole topic and its notes.`)) return;
    await deleteTopic(agendaId, topic.id, user?.uid);
  };

  return (
    <Box
      sx={{
        position: "relative",
        mb: 2.5,
        "&:hover .topic-del, &:hover .topic-collapse": { opacity: 0.55 },
        // Declared after the row-hover rule at equal specificity so it wins.
        "& .topic-del:hover, & .topic-collapse:hover, & .topic-collapse:focus-visible": { opacity: 1 },
      }}
    >
      {/* Delete — right gutter, revealed on row hover (mirrors the drag grip). */}
      <Box
        className="topic-del"
        onClick={handleDelete}
        sx={{
          position: "absolute",
          right: "-22px",
          top: "3px",
          display: "flex",
          alignItems: "center",
          color: "#c62828",
          opacity: 0,
          transition: "opacity 0.12s",
          cursor: "pointer",
        }}
        aria-label="Delete topic"
        title="Delete topic"
      >
        <Trash2 size={15} />
      </Box>
      {/* Drag handle — only the grip drags, so the heading + body stay freely
          editable. Lives in the left gutter, revealed on row hover. */}
      <Box
        {...dragHandleProps}
        className="topic-grip"
        sx={{
          position: "absolute",
          left: "-22px",
          top: "3px",
          display: "flex",
          alignItems: "center",
          color: t.ink3,
          opacity: 0,
          transition: "opacity 0.12s",
          cursor: "grab",
          "&:active": { cursor: "grabbing" },
        }}
        aria-label="Drag to reorder topic"
      >
        <GripVertical size={16} />
      </Box>
      <Box sx={{ display: "flex", alignItems: "center", ...sectionTitleSx }}>
        <Box
          component="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={persistName}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          placeholder="New Topic"
          sx={{ ...inputBase, ...sectionTitleSx, borderBottom: "none", py: 0, mb: 0, flex: 1 }}
        />
        {/* Collapse — this viewer's window only. Hover-revealed while expanded;
            always shown while collapsed so the folded state stays visible. */}
        <Box
          component="button"
          type="button"
          className="topic-collapse"
          onClick={onToggleCollapsed}
          aria-expanded={!collapsed}
          aria-controls={`topic-body-${topic.id}`}
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${topic.name || "Untitled"}`}
          title={collapsed ? "Expand topic" : "Collapse topic"}
          sx={{
            display: "flex",
            alignItems: "center",
            flexShrink: 0,
            border: "none",
            background: "none",
            p: 0,
            ml: 1,
            color: t.ink3,
            cursor: "pointer",
            opacity: collapsed ? 0.55 : 0,
            transition: "opacity 0.12s",
          }}
        >
          <ChevronDown
            size={16}
            style={{ transform: collapsed ? "rotate(-90deg)" : "none", transition: "transform 0.12s" }}
          />
        </Box>
      </Box>
      {/* Hidden, not unmounted: remounting a collab editor re-runs the seed
          election and Liveblocks room join. */}
      <Box id={`topic-body-${topic.id}`} ref={bodyRef} sx={{ display: collapsed ? "none" : "block" }}>
        <CollabBodyEditor
          mode="shared"
          valueHtml={topic.bodyHtml || ""}
          fragmentKey={topic.id}
          placeholder="Add talking points…"
          onChangeHtml={(html) => editTopic(agendaId, topic.id, { bodyHtml: html }, user?.uid)}
        />
      </Box>
    </Box>
  );
}

// ─── Open Floor ────────────────────────────────────────────────────────

// Collapsible like an Overview topic, and collapsed by default. The header is
// the toggle; the body is hidden, not unmounted, for the same collab-editor
// reason as OverviewTopic.
export function OpenFloorSection({ agendaId, agenda, collapsed, onToggleCollapsed }) {
  const { user } = useAuth();
  const focus = useEditorFocus();
  const bodyRef = useRef(null);

  // Same rule as OverviewTopic: a hidden body must not stay the shared
  // toolbar's target.
  useEffect(() => {
    if (!collapsed) return;
    const active = focus?.activeEditor;
    if (active && !active.isDestroyed && bodyRef.current?.contains(active.view.dom)) {
      focus.setActiveEditor(null);
    }
  }, [collapsed, focus]);

  return (
    <Box id="open-floor" sx={{ mt: 2.5, scrollMarginTop: `${ANCHOR_SCROLL_MT}px` }}>
      <Box
        component="button"
        type="button"
        onClick={onToggleCollapsed}
        aria-expanded={!collapsed}
        aria-controls="open-floor-body"
        aria-label={`${collapsed ? "Expand" : "Collapse"} Open Floor`}
        title={collapsed ? "Expand Open Floor" : "Collapse Open Floor"}
        sx={{
          ...sectionTitleSx,
          display: "flex",
          alignItems: "center",
          width: "100%",
          borderTop: "none",
          borderLeft: "none",
          borderRight: "none",
          background: "none",
          px: 0,
          textAlign: "left",
          cursor: "pointer",
          "& .open-floor-chevron": { opacity: 0.55, transition: "opacity 0.12s" },
          "&:hover .open-floor-chevron, &:focus-visible .open-floor-chevron": { opacity: 1 },
        }}
      >
        <Box component="span" sx={{ flex: 1 }}>Open Floor</Box>
        <Box component="span" className="open-floor-chevron" sx={{ display: "flex", color: t.ink3, ml: 1 }}>
          <ChevronDown
            size={16}
            style={{ transform: collapsed ? "rotate(-90deg)" : "none", transition: "transform 0.12s" }}
          />
        </Box>
      </Box>
      <Box id="open-floor-body" ref={bodyRef} sx={{ display: collapsed ? "none" : "block" }}>
        <CollabBodyEditor
          mode="shared"
          valueHtml={agenda?.openFloorHtml || ""}
          fragmentKey="openFloor"
          placeholder="Add open-floor items…"
          onChangeHtml={(html) => editAgenda(agendaId, { openFloorHtml: html }, user?.uid)}
        />
      </Box>
    </Box>
  );
}

// ─── Attendee chip strip (read-only in Overview) ───────────────────────

// ─── Add Topic button ──────────────────────────────────────────────────

function AddTopicButton({ agendaId, lastSortOrder }) {
  const { user } = useAuth();
  const handleAdd = async () => {
    await addTopic(agendaId, { name: "New Topic", sortOrder: (lastSortOrder ?? 0) + 1 }, user?.uid);
  };
  return (
    <Box
      onClick={handleAdd}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.5,
        px: 2,
        py: 0.8,
        border: `1.5px dashed ${t.cream3}`,
        borderRadius: 1.5,
        cursor: "pointer",
        color: t.copper,
        fontSize: 12,
        fontWeight: 600,
        transition: "background 0.15s, border-color 0.15s",
        "&:hover": { background: t.copperFaint, borderColor: t.copper },
      }}
    >
      ＋ Add Topic
    </Box>
  );
}

// ─── Working view — Action Bar (§4.1) ──────────────────────────────────

function TeamsLogo({ size = 18 }) {
  return (
    <Box sx={{ width: size, height: size, borderRadius: "3px", background: "#5059C9", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      <Typography sx={{ fontSize: size * 0.55, fontWeight: 700, color: "white", lineHeight: 1 }}>T</Typography>
    </Box>
  );
}

function ActionBar({ agenda, agendaId, calendarSeries, topics }) {
  const { user } = useAuth();
  const teamsUrl = agenda?.teamsUrl || calendarSeries?.teamsUrl || null;
  const [sendMenuEl, setSendMenuEl] = useState(null);
  const [busy, setBusy] = useState(null); // null | "concluding" | "sending-prep"
  const [feedback, setFeedback] = useState(null); // { kind: 'success' | 'error', msg: string }
  const [sendInviteOpen, setSendInviteOpen] = useState(false);
  const [cancelMeetingOpen, setCancelMeetingOpen] = useState(false);
  const [cancelAgendaOpen, setCancelAgendaOpen] = useState(false);

  const isConcluded = agenda?.status === "concluded";
  const isBound = !!(agenda?.graphEventId || calendarSeries?.graphSeriesEventId);

  // Diff between current attendees and lastSentAttendees drives the
  // "Send Meeting Invite" button's primary/secondary styling. Diff is
  // computed on visible attendees only — silent proxies are always equal
  // so they never trigger a phantom diff.
  //
  // Legacy agendas (reconciled in before V2.2.2b.4) have no
  // lastSentAttendees field. Treating undefined as [] would mark every
  // existing attendee as "to invite" and re-fan an .ics blast on first
  // click — explicitly against the staged-invite contract. Gate the diff
  // on lastSentAttendees being present; until the user makes the first
  // edit (which now seeds it via ScheduleCreate or the Send action), the
  // button stays cold.
  const inviteDiff = useMemo(() => {
    if (agenda?.lastSentAttendees === undefined) {
      return { added: 0, removed: 0, hasDiff: false, missingBaseline: true };
    }
    const cur = visibleAttendees(agenda?.attendees);
    const last = visibleAttendees(agenda?.lastSentAttendees);
    const lastSet = new Set(last.map((a) => a.email?.toLowerCase()));
    const curSet = new Set(cur.map((a) => a.email?.toLowerCase()));
    let added = 0, removed = 0;
    for (const e of curSet) if (!lastSet.has(e)) added += 1;
    for (const e of lastSet) if (!curSet.has(e)) removed += 1;
    return { added, removed, hasDiff: added + removed > 0, missingBaseline: false };
  }, [agenda?.attendees, agenda?.lastSentAttendees]);

  const handleConclude = async () => {
    if (isConcluded) return;
    if (!window.confirm("Conclude this agenda? Topics and notes stay visible but the agenda's status flips to read-only.")) return;
    setBusy("concluding");
    try {
      await updateDoc(doc(db, "agendas", agendaId), {
        status: "concluded",
        concludedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        updatedByUid: user?.uid || null,
      });
      setFeedback({ kind: "success", msg: "Agenda concluded." });
    } catch (err) {
      setFeedback({ kind: "error", msg: err.message || "Conclude failed." });
    } finally {
      setBusy(null);
    }
  };

  const formattedDate = () => {
    const dt = agenda?.meetingDatetime?.toDate ? agenda.meetingDatetime.toDate() : null;
    return dt ? format(dt, "EEEE, MMMM d 'at' h:mm a") : "Date TBD";
  };

  const handleSendSchedule = async () => {
    setSendMenuEl(null);
    setBusy("sending-schedule");
    try {
      const result = await sendScheduleEmail({
        title: agenda?.title || "(untitled)",
        dateFormatted: formattedDate(),
        teamsUrl: teamsUrl || null,
        isReschedule: false,
        attendees: visibleAttendees(agenda?.attendees).map((a) => ({
          email: a.email,
          name: a.name || a.email,
        })),
      });
      setFeedback({
        kind: result?.failed > 0 ? "error" : "success",
        msg: `Schedule notification sent — ${result?.sent ?? 0} sent, ${result?.failed ?? 0} failed.`,
      });
    } catch (err) {
      setFeedback({ kind: "error", msg: err.message || "Send Schedule notification failed." });
    } finally {
      setBusy(null);
    }
  };

  const handleSendPrep = async () => {
    setSendMenuEl(null);
    setBusy("sending-prep");
    try {
      const dt = agenda?.meetingDatetime?.toDate
        ? agenda.meetingDatetime.toDate()
        : null;
      const result = await sendMeetingPrep({
        title: agenda?.title || "(untitled)",
        dateFormatted: dt ? format(dt, "EEEE, MMMM d 'at' h:mm a") : "Date TBD",
        topics: (topics || []).map((tp) => ({ Topic_Name: tp.name })),
        openFloor: htmlToLines(agenda?.openFloorHtml).map((line) => ({ Discussion_Item: line })),
        attendees: visibleAttendees(agenda?.attendees).map((a) => ({
          email: a.email,
          name: a.name || a.email,
          tasks: [],
        })),
        lastMeetingOverview: null,
      });
      setFeedback({
        kind: result?.failed > 0 ? "error" : "success",
        msg: `Meeting Prep emails sent — ${result?.sent ?? 0} sent, ${result?.failed ?? 0} failed.`,
      });
    } catch (err) {
      setFeedback({ kind: "error", msg: err.message || "Send Meeting Prep failed." });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1.5,
        py: 1.5,
        px: 4,
        borderTop: `1px solid ${t.cream3}`,
        borderBottom: `1px solid ${t.cream3}`,
        background: "white",
        mb: 2,
      }}
    >
      {teamsUrl && (
        <Box
          component="a"
          href={teamsUrl}
          target="_blank"
          rel="noopener noreferrer"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: 1,
            px: 1.5,
            py: 0.8,
            borderRadius: 1,
            border: `1px solid ${t.cream3}`,
            color: "#5059C9",
            fontSize: 13,
            fontWeight: 600,
            textDecoration: "none",
            transition: "background 0.15s, border-color 0.15s",
            "&:hover": { background: "#f3f4fb", borderColor: "#5059C9" },
          }}
        >
          <TeamsLogo />
          Join Meeting
        </Box>
      )}

      <Box sx={{ flex: 1 }} />

      <Tooltip
        title={
          !isBound
            ? "Schedule the meeting first — invites need a calendar event to attach to."
            : inviteDiff.missingBaseline
              ? "Legacy meeting — Graph already has the canonical attendee list. Edit guests via Manage Guests to start tracking changes."
              : inviteDiff.hasDiff
                ? `${inviteDiff.added} to invite, ${inviteDiff.removed} to cancel — click to send.`
                : "Attendees already match the last invite. Use Manage Guests to add or remove people."
        }
      >
        <span>
          <Box
            component="button"
            onClick={() => isBound && inviteDiff.hasDiff && setSendInviteOpen(true)}
            disabled={!isBound || !inviteDiff.hasDiff}
            sx={{
              px: 1.6,
              py: 0.8,
              borderRadius: 1,
              border: `1px solid ${inviteDiff.hasDiff && isBound ? t.copper : t.cream3}`,
              background: inviteDiff.hasDiff && isBound ? t.copper : "transparent",
              color: inviteDiff.hasDiff && isBound ? "#fff" : t.ink3,
              fontSize: 12,
              fontWeight: inviteDiff.hasDiff && isBound ? 600 : 500,
              cursor: inviteDiff.hasDiff && isBound ? "pointer" : "not-allowed",
              transition: "background 0.15s, border-color 0.15s",
              "&:hover": inviteDiff.hasDiff && isBound ? { background: "#a0612b", borderColor: "#a0612b" } : {},
            }}
          >
            Send Meeting Invite
            {inviteDiff.hasDiff && isBound && (
              <Box component="span" sx={{ ml: 0.6, fontSize: 10, opacity: 0.85 }}>
                ({inviteDiff.added + inviteDiff.removed})
              </Box>
            )}
          </Box>
        </span>
      </Tooltip>

      <Box
        component="button"
        onClick={(e) => setSendMenuEl(e.currentTarget)}
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: 0.4,
          px: 1.6,
          py: 0.8,
          borderRadius: 1,
          border: `1px solid ${t.cream3}`,
          background: "transparent",
          color: t.ink2,
          fontSize: 12,
          fontWeight: 500,
          cursor: "pointer",
          transition: "background 0.15s, border-color 0.15s",
          "&:hover": { background: t.cream2, borderColor: t.ink3 },
        }}
      >
        Send <ArrowDropDown sx={{ fontSize: 16 }} />
      </Box>
      <Menu
        anchorEl={sendMenuEl}
        open={Boolean(sendMenuEl)}
        onClose={() => setSendMenuEl(null)}
        slotProps={{ paper: { sx: { mt: 0.5, minWidth: 220 } } }}
      >
        <MenuItem
          onClick={handleSendPrep}
          disabled={busy === "sending-prep"}
          sx={{ fontSize: 13 }}
        >
          {busy === "sending-prep" ? "Sending…" : "Meeting Prep email"}
        </MenuItem>
        <MenuItem
          onClick={handleSendSchedule}
          disabled={busy === "sending-schedule"}
          sx={{ fontSize: 13 }}
        >
          {busy === "sending-schedule" ? "Sending…" : "Schedule notification"}
        </MenuItem>
      </Menu>

      {/* V2.2.2b.6 — two-stage cancel. The single red slot morphs:
            isBound  → "Cancel meeting" (cancels Graph + Google event,
                       clears binding, agenda stays accessible)
            !isBound → "Cancel agenda" (hard-deletes the agenda doc +
                       subcollections, navigates back to /calendar) */}
      <Tooltip
        title={
          isConcluded
            ? "This agenda is concluded."
            : isBound
              ? "Cancel the calendar event. The agenda stays here so you can reschedule or delete it separately."
              : "Permanently delete this agenda and return to the Calendar."
        }
      >
        <span>
          <Box
            component="button"
            onClick={() => isBound ? setCancelMeetingOpen(true) : setCancelAgendaOpen(true)}
            disabled={isConcluded}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: 0.5,
              px: 1.6,
              py: 0.8,
              borderRadius: 1,
              border: `1px solid ${isConcluded ? "#cfcfcf" : "#c62828"}`,
              background: "transparent",
              color: isConcluded ? "#9e9e9e" : "#c62828",
              fontSize: 12,
              fontWeight: 600,
              cursor: isConcluded ? "not-allowed" : "pointer",
              transition: "background 0.15s",
              "&:hover": isConcluded ? {} : { background: "rgba(198,40,40,0.08)" },
            }}
          >
            {isBound ? "Cancel meeting" : "Cancel agenda"}
          </Box>
        </span>
      </Tooltip>

      <Tooltip title={isConcluded ? "This agenda is concluded." : "Conclude this agenda"}>
        <span>
          <Box
            component="button"
            onClick={handleConclude}
            disabled={isConcluded || busy === "concluding"}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: 0.5,
              px: 1.6,
              py: 0.8,
              borderRadius: 1,
              border: `1px solid ${isConcluded ? "#cfcfcf" : "#2e7d32"}`,
              background: isConcluded ? "#f4f4f4" : "transparent",
              color: isConcluded ? "#9e9e9e" : "#2e7d32",
              fontSize: 12,
              fontWeight: 600,
              cursor: isConcluded || busy === "concluding" ? "not-allowed" : "pointer",
              transition: "background 0.15s",
              "&:hover": isConcluded || busy === "concluding" ? {} : { background: "rgba(46,125,50,0.08)" },
            }}
          >
            <Check sx={{ fontSize: 14 }} />
            {busy === "concluding" ? "Concluding…" : isConcluded ? "Concluded" : "Conclude"}
          </Box>
        </span>
      </Tooltip>

      {feedback && (
        <Box
          onClick={() => setFeedback(null)}
          sx={{
            ml: 1,
            px: 1.2,
            py: 0.4,
            borderRadius: 0.8,
            fontSize: 11,
            fontWeight: 500,
            cursor: "pointer",
            background: feedback.kind === "success" ? "#e8f5e9" : "#ffebee",
            color: feedback.kind === "success" ? "#2e7d32" : "#c62828",
            maxWidth: 280,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {feedback.msg}
        </Box>
      )}

      {sendInviteOpen && (
        <SendInviteDialog
          agenda={agenda}
          agendaId={agendaId}
          calendarSeries={calendarSeries}
          onClose={() => setSendInviteOpen(false)}
        />
      )}

      {cancelMeetingOpen && (
        <CancelMeetingDialog
          agenda={agenda}
          agendaId={agendaId}
          calendarSeries={calendarSeries}
          // A recurring agenda's stored meetingDatetime is a frozen past
          // occurrence; "this meeting" means the next live one.
          occurrenceDate={isRecurring ? (nextOccurrence?.start || null) : null}
          onClose={() => setCancelMeetingOpen(false)}
        />
      )}

      {cancelAgendaOpen && (
        <CancelAgendaDialog
          agendaId={agendaId}
          agendaTitle={agenda?.title}
          onClose={() => setCancelAgendaOpen(false)}
        />
      )}
    </Box>
  );
}

// ─── Working view — Sidebar (§4.7-4.9) ─────────────────────────────────

// The Task Board's scorecards, two per row: AI Gen | Assigned, In Progress |
// Blocked, Review | Done, Due This Wk | Overdue.
const FOCUS_CARDS = ["status-8", "status-1", "status-2", "status-9", "status-4", "status-5", "dueThisWk", "overdue"]
  .map((key) => SCORECARD_BY_KEY[key]);

function MeetingFocusPanel({ counts, value, onChange }) {
  return (
    <Box sx={{ background: t.cream, borderRadius: 2, p: 2, mb: 2 }}>
      <Typography sx={{ fontSize: 10, fontWeight: 700, letterSpacing: 1.5, textTransform: "uppercase", color: t.copper, mb: 1 }}>
        Meeting Focus
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
        {FOCUS_CARDS.map(({ key, label, color }) => {
          const active = value === key;
          const count = counts?.[key] ?? 0;
          const isZero = count === 0;
          // A selected card can drop to zero when the attendee changes; it
          // stays clickable so it can be cleared.
          const inert = isZero && !active;
          return (
            <Box
              key={key}
              onClick={inert ? undefined : () => onChange(active ? null : key)}
              sx={{
                p: 1,
                borderRadius: 1,
                background: "white",
                border: active ? `2px solid ${color}` : "1px solid transparent",
                cursor: inert ? "default" : "pointer",
                opacity: inert ? 0.4 : active ? 1 : 0.85,
                transition: "border-color 0.15s, opacity 0.15s",
                "&:hover": inert ? {} : { opacity: 1 },
              }}
            >
              <Typography sx={{ fontSize: 18, fontWeight: 700, color, lineHeight: 1.1 }}>
                {isZero ? "—" : count}
              </Typography>
              <Typography sx={{ fontSize: 10, color: t.ink3, mt: 0.3, textTransform: "uppercase", letterSpacing: 0.6 }}>{label}</Typography>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

function AttendeesPanel({ attendees, userByEmail, taskCounts, value, onChange, onManageGuests }) {
  const display = visibleAttendees(attendees);
  const [clients, vmTeam] = useMemo(() => {
    const c = [];
    const v = [];
    for (const a of display) {
      const isVm = (a.email || "").toLowerCase().endsWith("@vistamarconsulting.com");
      (isVm ? v : c).push(a);
    }
    const byName = (a, b) => (a.name || a.email || "").localeCompare(b.name || b.email || "");
    return [c.sort(byName), v.sort(byName)];
  }, [display]);

  const row = (a, i) => {
    const userRecord = a.email ? userByEmail[a.email.toLowerCase()] : null;
    const userForAvatar = userRecord || { displayName: a.name || a.email, email: a.email };
    const label = a.name || a.email;
    const emailKey = a.email?.toLowerCase() || null;
    const active = value === emailKey;
    const count = taskCounts?.[emailKey] ?? 0;
    return (
      <Box
        key={a.email || i}
        onClick={() => onChange(active ? null : emailKey)}
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1,
          px: 1,
          py: 0.6,
          borderRadius: 1,
          cursor: "pointer",
          background: active ? t.copperFaint : "transparent",
          border: active ? `1px solid ${t.copper}` : "1px solid transparent",
          opacity: count === 0 && !active ? 0.5 : 1,
          transition: "background 0.15s, border-color 0.15s, opacity 0.15s",
          "&:hover": { background: active ? t.copperFaint : t.cream2 },
        }}
      >
        <MemberAvatar user={userForAvatar} size={22} border={false} tooltip={false} />
        <Typography sx={{ flex: 1, fontSize: 12, fontWeight: active ? 600 : 500, color: t.ink2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {label}
        </Typography>
        <Typography sx={{ fontSize: 10, color: t.ink3, ml: 0.5, fontWeight: 600 }}>
          {count || "—"}
        </Typography>
      </Box>
    );
  };

  return (
    <Box sx={{ background: t.cream, borderRadius: 2, p: 2, mb: 2 }}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 1 }}>
        <Typography sx={{ fontSize: 10, fontWeight: 700, letterSpacing: 1.5, textTransform: "uppercase", color: t.copper }}>
          Attendees
        </Typography>
        <Box
          component="button"
          onClick={onManageGuests}
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: 0.4,
            px: 0.8,
            py: 0.3,
            borderRadius: 1,
            border: `1px dashed ${t.cream3}`,
            background: "transparent",
            color: t.copper,
            fontSize: 10,
            fontWeight: 600,
            cursor: "pointer",
            transition: "background 0.15s, border-color 0.15s",
            "&:hover": { background: t.copperFaint, borderColor: t.copper },
          }}
        >
          <PersonAdd sx={{ fontSize: 12 }} /> Manage
        </Box>
      </Box>

      <Box sx={{ display: "flex", flexDirection: "column", gap: 0.3 }}>
        {clients.map(row)}
        {clients.length > 0 && vmTeam.length > 0 && (
          <Divider sx={{ my: 0.6, borderColor: t.cream3 }} />
        )}
        {vmTeam.map(row)}
      </Box>

      {display.length === 0 && (
        <Typography sx={{ fontSize: 11, color: t.ink3, fontStyle: "italic" }}>
          No attendees yet.
        </Typography>
      )}
    </Box>
  );
}

// Header "updated 5 minutes ago" / "synced 1 day ago", with the avatar of who
// did it (none for a sync made before syncs recorded who ran them).
function AgendaStamp({ label, verb, at, user }) {
  const name = user ? memberName(user) : null;
  // Re-render each minute so "… ago" stays true on an agenda nobody is editing.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);
  return (
    <Tooltip title={`${label} ${format(at, "MMM d, yyyy · h:mm a")}${name ? ` by ${name}` : ""}`}>
      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mr: 0.75 }}>
        <Typography variant="caption" sx={{ color: t.ink3 }}>
          {verb} {formatDistanceToNow(at, { addSuffix: true })}
        </Typography>
        {user && <MemberAvatar user={user} size={18} border={false} tooltip={false} />}
      </Stack>
    </Tooltip>
  );
}

function PreparedByPanel() {
  return (
    <Box sx={{ background: t.cream, borderRadius: 2, p: 2 }}>
      <Typography sx={{ fontSize: 10, fontWeight: 700, letterSpacing: 1.5, textTransform: "uppercase", color: t.copper, mb: 0.5 }}>
        Prepared by
      </Typography>
      <Typography sx={{ fontSize: 13, fontWeight: 500, color: t.ink2 }}>Vistamar Consulting</Typography>
      <Typography sx={{ fontSize: 11, color: t.ink3 }}>{format(new Date(), "MMM d 'at' h:mm a")}</Typography>
    </Box>
  );
}

// ─── Working view — Topic KPI scorecard strip (§4.3 item 1) ────────────
//
// 7-cell horizontal strip — Assigned · In Progress · Review · Blocked ·
// Done · Overdue · Due This Wk. Each cell clickable to filter the
// embedded MiniProjectBoard's items. Counts wire to real item data when
// V2.2.2e ports the MiniProjectBoard; until then every cell is "—" and
// non-clickable (opacity 0.4).

const KPI_CELLS = [
  { key: "assigned", label: "Assigned", color: "#376fd0" },
  { key: "inProgress", label: "In Progress", color: "#b87333" },
  { key: "review", label: "Review", color: "#9c6ade" },
  { key: "blocked", label: "Blocked", color: "#e65100" },
  { key: "done", label: "Done", color: "#2e7d32" },
  { key: "overdue", label: "Overdue", color: "#c62828" },
  { key: "dueThisWeek", label: "Due This Wk", color: "#ef6c00" },
];

function TopicKpiStrip({ counts, value, onChange }) {
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: "repeat(7, 1fr)",
        gap: 0.5,
        py: 1,
        mb: 1.5,
        borderBottom: `1px solid ${t.cream2}`,
      }}
    >
      {KPI_CELLS.map(({ key, label, color }) => {
        const active = value === key;
        const count = counts?.[key] ?? 0;
        const isZero = count === 0;
        return (
          <Box
            key={key}
            onClick={isZero ? undefined : () => onChange(active ? null : key)}
            sx={{
              textAlign: "center",
              py: 0.5,
              px: 0.5,
              borderRadius: 0.5,
              borderBottom: active ? `2px solid ${color}` : "2px solid transparent",
              background: active ? t.copperFaint : "transparent",
              cursor: isZero ? "default" : "pointer",
              opacity: isZero ? 0.4 : 1,
              transition: "background 0.15s",
            }}
          >
            <Typography sx={{ fontSize: 16, fontWeight: 700, color, lineHeight: 1.1 }}>
              {isZero ? "—" : count}
            </Typography>
            <Typography sx={{ fontSize: 8.5, color: t.ink3, mt: 0.2, textTransform: "uppercase", letterSpacing: 0.6 }}>
              {label}
            </Typography>
          </Box>
        );
      })}
    </Box>
  );
}

// ─── MiniProjectBoard placeholder ──────────────────────────────────────

function MiniProjectBoardPlaceholder() {
  return (
    <Box
      sx={{
        py: 3,
        my: 1,
        border: `1px dashed ${t.cream3}`,
        borderRadius: 1,
        textAlign: "center",
        color: t.ink3,
      }}
    >
      <Typography sx={{ fontSize: 12, fontWeight: 600, color: t.ink2, mb: 0.3 }}>
        Project Board ships in V2.2.2e
      </Typography>
      <Typography sx={{ fontSize: 10.5 }}>
        Active · Completed · Archive groups, reused from the main Task Board surface
      </Typography>
    </Box>
  );
}

// ─── AgendaTopicCard (§4.3) ────────────────────────────────────────────

export function AgendaTopicCard({
  topic,
  agendaId,
  organizationId,
  items,
  people = EMPTY_PEOPLE,
  categories,
  tags,
  focusFilter,
  attendeeFilter,
  onOpenComments,
  onOpenFiles,
  getCommentCount,
  getFileCount,
}) {
  const { user } = useAuth();
  const [expanded, setExpanded] = useState(false);
  // V2.2.2e.2: when a sidebar filter (Meeting Focus or Attendees) is active,
  // overrides `expanded` based on whether this card has matching items.
  // Null = no override (user's manual choice wins).
  const [filterOverride, setFilterOverride] = useState(null);
  const [menuEl, setMenuEl] = useState(null);
  const [editOpen, setEditOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState(topic.name || "");
  // Per-topic KPI filter — drives Mini Project Board row filtering. Separate
  // from page-level meetingFocusFilter (the sidebar's Meeting Focus panel).
  const [topicKpiFilter, setTopicKpiFilter] = useState(null);

  // The topic's items (lib/topicItems.js) — one source for the KPI strip, the
  // Mini Project Board and the filter coupling below, so they can't diverge.
  // On the master agenda a topic's items are its own organization's.
  const topicOrg = topicOrgId(topic, organizationId);
  const tree = useMemo(() => topicTree(topic, items, organizationId), [topic, items, organizationId]);
  const matchedItems = tree.parents;
  const removedItems = useMemo(() => removedFromTopic(topic, items, organizationId), [topic, items, organizationId]);

  // The topic's tasks and subtasks. The Meeting Focus / Attendees
  // filter-coupling below must see subtasks — Done/Review/overdue work lives
  // mostly at the subitem level, so matching only on parents leaves every
  // card collapsed when a focus cell is clicked.
  const filterScopeItems = useMemo(
    () => tree.parents.flatMap((p) => [p, ...(tree.subitemsByParent[p.id] || [])]),
    [tree],
  );

  const removeFromTopic = (item) => editTopic(agendaId, topic.id, { excludedItemIds: arrayUnion(item.id) }, user?.uid);
  const restoreToTopic = (item) => editTopic(agendaId, topic.id, { excludedItemIds: arrayRemove(item.id) }, user?.uid);

  // Assignee id of the sidebar-selected attendee (uid, or email for a client
  // contact / not-signed-in teammate); also filters the Mini Project Board.
  const attendeeUid = useMemo(
    () => (attendeeFilter ? people.idForEmail(attendeeFilter) : null),
    [attendeeFilter, people],
  );
  const assigneeFilterIds = useMemo(
    () => (attendeeFilter ? (attendeeUid ? [attendeeUid] : []) : null),
    [attendeeFilter, attendeeUid],
  );

  // V2.2.2e.2 filter coupling. Decide whether this card has any items that
  // match the active page-level filter (Meeting Focus from sidebar or
  // Attendees from sidebar). Used to auto-expand/collapse on filter change.
  const hasMatchingForFilter = useMemo(() => {
    if (!focusFilter && !attendeeFilter) return null;
    const focusCard = focusFilter ? SCORECARD_BY_KEY[focusFilter] : null;
    for (const it of filterScopeItems) {
      // attendeeFilter requires the item's assigneeIds to include the attendee.
      if (attendeeFilter && !(attendeeUid && Array.isArray(it.assigneeIds) && it.assigneeIds.includes(attendeeUid))) {
        continue;
      }
      if (!focusCard || focusCard.match(it)) return true;
    }
    return false;
  }, [filterScopeItems, focusFilter, attendeeFilter, attendeeUid]);

  // A filter change opens or closes the card. Under the same filter, data
  // changes only open it: an item edited out of the filter stays in view on the
  // Mini Project Board, so its card must not collapse around it.
  const appliedFilterKeyRef = useRef(null);
  useEffect(() => {
    if (!focusFilter && !attendeeFilter) {
      appliedFilterKeyRef.current = null;
      setFilterOverride(null);
      return;
    }
    const filterKey = `${focusFilter || ""}|${attendeeFilter || ""}`;
    if (appliedFilterKeyRef.current !== filterKey) {
      appliedFilterKeyRef.current = filterKey;
      setFilterOverride(hasMatchingForFilter);
    } else if (hasMatchingForFilter) {
      setFilterOverride(true);
    }
  }, [focusFilter, attendeeFilter, hasMatchingForFilter]);

  const effectiveExpanded = filterOverride !== null ? filterOverride : expanded;

  // Real KPI counts. "Due This Wk" matches the existing TaskBoard
  // Mon-Fri business-week logic loosely (within next 7 days).
  const kpiCounts = useMemo(() => {
    const now = new Date();
    const counts = { assigned: 0, inProgress: 0, review: 0, blocked: 0, done: 0, overdue: 0, dueThisWeek: 0 };
    for (const it of matchedItems) {
      if (it.statusId === 9) counts.blocked += 1;
      if (it.statusId === 1) counts.assigned += 1;
      else if (it.statusId === 2) counts.inProgress += 1;
      else if (it.statusId === 4) counts.review += 1;
      else if (it.statusId === 5) counts.done += 1;
      if (it.dueDate && !(it.statusId === 5 || it.statusId === 7)) {
        const dd = it.dueDate?.toDate ? it.dueDate.toDate() : new Date(it.dueDate);
        if (dd && dd < now) counts.overdue += 1;
        else if (dd && (dd - now) / 86400000 <= 7) counts.dueThisWeek += 1;
      }
    }
    return counts;
  }, [matchedItems]);

  useEffect(() => setNameDraft(topic.name || ""), [topic.name]);

  const persistName = async () => {
    const trimmed = nameDraft.trim() || "New Topic";
    if (trimmed === topic.name) return;
    await editTopic(agendaId, topic.id, { name: trimmed }, user?.uid);
  };

  const handleDelete = async () => {
    setMenuEl(null);
    if (!window.confirm(`Delete topic "${topic.name || "Untitled"}"? Talking points + notes go with it.`)) return;
    // For V2.2.2d we delete just the topic doc; orphaned talkingPoints/notes
    // subcollection docs become unreachable but don't violate rules. A
    // proper cascading delete via writeBatch lands when V2.2.2e ports
    // useItemMutations or when V2.2 enables a cancel-cascade Cloud Function.
    await deleteTopic(agendaId, topic.id, user?.uid);
  };

  return (
    <Box
      sx={{
        background: "white",
        borderRadius: 1.5,
        boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
        borderLeft: `4px solid ${t.copper}`,
        mb: 2,
        overflow: "hidden",
      }}
    >
      {/* Header */}
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1,
          px: 1.5,
          py: 1.2,
          borderBottom: effectiveExpanded ? `1px solid ${t.cream2}` : "none",
          cursor: "pointer",
        }}
        onClick={() => {
          setExpanded((v) => !v);
          setFilterOverride(null);
        }}
      >
        <ExpandMore
          sx={{
            fontSize: 20,
            color: t.ink3,
            transition: "transform 0.15s",
            transform: effectiveExpanded ? "rotate(0deg)" : "rotate(-90deg)",
          }}
        />
        <Box
          component="input"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={persistName}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          placeholder="New Topic"
          sx={{
            ...inputBase,
            fontFamily: t.serif,
            fontSize: 18,
            fontWeight: 500,
            color: t.ink,
            py: "2px",
            flex: 1,
          }}
        />
        <IconButton
          size="small"
          onClick={(e) => {
            e.stopPropagation();
            setMenuEl(e.currentTarget);
          }}
          sx={{ color: t.ink3 }}
          aria-label="Topic menu"
        >
          <MoreVert sx={{ fontSize: 18 }} />
        </IconButton>
        <Menu
          anchorEl={menuEl}
          open={Boolean(menuEl)}
          onClose={() => setMenuEl(null)}
          onClick={(e) => e.stopPropagation()}
        >
          <MenuItem
            onClick={() => {
              setMenuEl(null);
              setEditOpen(true);
            }}
            sx={{ fontSize: 13 }}
          >
            Edit categories &amp; tags
          </MenuItem>
          <MenuItem onClick={handleDelete} sx={{ fontSize: 13, color: "#c62828" }}>
            Delete topic
          </MenuItem>
        </Menu>
      </Box>

      {effectiveExpanded && (
        <Box sx={{ p: 1.8 }}>
          <TopicKpiStrip
            counts={kpiCounts}
            value={topicKpiFilter}
            onChange={setTopicKpiFilter}
          />

          <CollabBodyEditor
            valueHtml={topic.bodyHtml || ""}
            fragmentKey={topic.id}
            placeholder="Add talking points…"
            onChangeHtml={(html) => editTopic(agendaId, topic.id, { bodyHtml: html }, user?.uid)}
          />

          <MiniProjectBoard
            topic={topic}
            agendaId={agendaId}
            organizationId={topicOrg}
            items={items}
            parents={tree.parents}
            subitemsByParent={tree.subitemsByParent}
            removedItems={removedItems}
            onRemoveFromTopic={removeFromTopic}
            onRestoreToTopic={restoreToTopic}
            people={people}
            categories={categories}
            tags={tags}
            onOpenComments={onOpenComments}
            onOpenFiles={onOpenFiles}
            getCommentCount={getCommentCount}
            getFileCount={getFileCount}
            assigneeFilterIds={assigneeFilterIds}
            scorecardKey={focusFilter}
          />
        </Box>
      )}

      {editOpen && (
        <TopicEditDialog
          topic={topic}
          agendaId={agendaId}
          categories={categories}
          // Shared tags and the topic's client's own, plus any it already has.
          tags={(tags || []).filter((tg) => tagsForOrg([tg], topicOrg).length || (topic.tagIds || []).includes(tg.id))}
          onClose={() => setEditOpen(false)}
        />
      )}
    </Box>
  );
}

// (ManageGuestsDialog opens from AttendeesPanel's "Manage" button; rendered
// from the top-level AgendaDetail component so it has access to the agenda
// + calendarSeries + users data hooks without prop drilling.)

// ─── Main page ─────────────────────────────────────────────────────────

// Master Touch Base: org section band rendered above the first topic of each
// org, so the cross-org agenda reads client-by-client with the org's color.
function OrgSectionHeader({ org }) {
  const accent = org?.accentColor || "#888";
  return (
    <Box
      id={org?.id ? `org-${org.id}` : undefined}
      sx={{
        mt: 2.5, mb: 1, px: 1.5, py: 0.6, borderRadius: "8px",
        background: accent, color: getContrastText(accent),
        display: "flex", alignItems: "center", gap: 1,
        scrollMarginTop: `${ANCHOR_SCROLL_MT}px`,
      }}
    >
      <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: 1.4, textTransform: "uppercase" }}>
        {org?.name || "Unassigned"}
      </Typography>
    </Box>
  );
}

// Master Touch Base: "+ New Topic" at the bottom of an org section. Creates a
// topic tagged with that section's org, slotted at the end of the org's group
// (midpoint sortOrder between the group's last topic and the next group's
// first) so it stays within the section.
function AddOrgTopicButton({ agendaId, org, prevSort, nextSort }) {
  const { user } = useAuth();
  const accent = org?.accentColor || t.copper;
  const handleAdd = async (e) => {
    e.stopPropagation();
    const sortOrder = (prevSort != null && nextSort != null)
      ? (prevSort + nextSort) / 2
      : (prevSort ?? 0) + 1;
    await addTopic(agendaId, {
      name: "New Topic",
      bodyHtml: "",
      sortOrder,
      organizationId: org?.id || null,
      categoryIds: [],
      tagIds: [],
    }, user?.uid);
  };
  return (
    <Box
      onClick={handleAdd}
      onMouseDown={(e) => e.stopPropagation()}
      sx={{
        display: "inline-flex", alignItems: "center", gap: 0.5,
        ml: "11px", mt: 0.5, mb: 1.5, px: 1.5, py: 0.6,
        border: `1.5px dashed ${accent}`, borderRadius: 1.5, cursor: "pointer",
        color: getTextColor(accent), fontSize: 11, fontWeight: 600,
        transition: "background 0.15s",
        "&:hover": { background: hexToRgba(accent, 0.08) },
      }}
    >
      ＋ New Topic
    </Box>
  );
}

// Rendered inside RoomProvider+FlushRegistry so useCollabFlushRegistry() gets
// the real registry (AgendaDetail itself renders the providers and would only
// see the no-op fallback if it called the hook directly).
function SyncMeetingHeaderButton({ onOpen }) {
  const { flushAll } = useCollabFlushRegistry();
  return (
    <Button
      size="small"
      startIcon={<AutoAwesomeIcon fontSize="small" />}
      sx={{ color: t.ink3, textTransform: "none" }}
      onClick={async () => { try { await flushAll(); } catch {} onOpen(); }}
    >
      Sync Meeting
    </Button>
  );
}

export default function AgendaDetail() {
  const { agendaId } = useParams();
  // Presentation Mode — local to this viewer, sticky per agenda. Matches the
  // vm- key convention used by vm-calendar-org-filter / vm-board-org-filter.
  const [presentationMode, setPresentationMode] = useLocalStorage(
    `vm-agenda-presentation-mode-${agendaId}`,
    false,
  );
  const navigate = useNavigate();
  const { user, isRoleAdmin } = useAuth();
  const [viewMode, setViewMode] = useState("overview");
  // Working-view filters. Set from Meeting Focus / Attendees clicks; will
  // drive topic-card auto-expand + Mini Project Board row filtering once
  // those land. No-op for V2.2.2c — surfacing the state shape now so
  // V2.2.2d/e wire to the same context.
  const [meetingFocusFilter, setMeetingFocusFilter] = useState(null);
  const [attendeeFilter, setAttendeeFilter] = useState(null);
  const [manageGuestsOpen, setManageGuestsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [syncMeetingOpen, setSyncMeetingOpen] = useState(false);
  // Agenda Chat stays open across agendas and visits, like Board Chat.
  const [agendaChatOpen, setAgendaChatOpen] = useLocalStorage("vm-agenda-chat-open", false);
  // Overview topics this viewer has collapsed. Window-local by design: never
  // persisted, never shared, so topics open expanded on load.
  const [collapsedTopicIds, setCollapsedTopicIds] = useState(() => new Set());
  // Open Floor, by contrast, opens collapsed. Same window-local scope; shared
  // by Overview and Working so switching views keeps this viewer's choice.
  const [openFloorCollapsed, setOpenFloorCollapsed] = useState(true);
  // The route keeps this page mounted across agenda-to-agenda navigation;
  // start each agenda with topics expanded and Open Floor collapsed.
  const [collapsedForAgendaId, setCollapsedForAgendaId] = useState(agendaId);
  if (collapsedForAgendaId !== agendaId) {
    setCollapsedForAgendaId(agendaId);
    setCollapsedTopicIds(new Set());
    setOpenFloorCollapsed(true);
  }

  // Estimated pending timestamps: the header's "updated … ago" doesn't vanish
  // between a save and the server confirming it.
  const { data: agenda, loading: agendaLoading, error: agendaError } = useDoc(
    agendaId ? `agendas/${agendaId}` : null,
    { serverTimestamps: "estimate" },
  );
  const seriesPath = agenda?.calendarSeriesId ? `calendar_series/${agenda.calendarSeriesId}` : null;
  const { data: calendarSeries } = useDoc(seriesPath);

  const topicsConstraints = useMemo(() => [orderBy("sortOrder", "asc")], []);
  const { data: topics } = useCollection(
    agendaId ? `agendas/${agendaId}/topics` : null,
    topicsConstraints
  );

  // Looking up users by email for sidebar avatar coloring + orgs for the
  // hero's org badge + assignment picker.
  const { data: users } = useCollection("users");
  const { data: orgs } = useCollection("organizations");
  const userByEmail = useMemo(() => {
    const m = {};
    for (const u of users || []) {
      if (u.email) m[u.email.toLowerCase()] = u;
    }
    return m;
  }, [users]);
  const userById = useMemo(() => Object.fromEntries((users || []).map((u) => [u.id, u])), [users]);
  // Assignees on the mini boards and the Attendees counts: the team plus
  // client contacts (lib/people.js).
  const people = usePeople(users, orgs);
  // Sync Meeting's owner matching and proposal picker: only people who can be assigned.
  const assignablePeople = useMemo(() => people.list.filter((p) => p.assignable), [people]);

  // V2.2.2e: data sources for the embedded MiniProjectBoard. Items,
  // categories, tags are read once at this level and threaded down to every
  // topic card; each card filters them locally by its categoryIds + tagIds.
  // V1 already wires the items collection for the main Task Board.
  const { data: allItems } = useItems();
  const { data: categories } = useCollection("categories");
  const { data: tags } = useCollection("tags");
  // Notes + Files on mini-board rows: the item whose modal is open (the same
  // modals as the Task Board). Compact rows show no count badges.
  const [notesModalItem, setNotesModalItem] = useState(null);
  const [filesModalItem, setFilesModalItem] = useState(null);
  // organizationId for "+ New Item" — read from the calendar_series doc since
  // that's where reconciliation stamps the resolved Management slug.
  const organizationId = calendarSeries?.organizationId || agenda?.organizationId || null;
  // The Monday Touch Base is the cross-org MASTER agenda — flagged on its
  // calendar_series. Drives master AI Gen + org-grouped/colored topic rendering.
  const isMaster = !!(calendarSeries?.masterAgenda || agenda?.masterAgenda);
  const orgById = useMemo(() => Object.fromEntries((orgs || []).map((o) => [o.id, o])), [orgs]);

  // Every item any topic card shows, once each (lib/topicItems.js), subtasks
  // included — Done/Review/overdue work often lives at the subitem level.
  // Drives the sidebar Meeting Focus + Attendees counts.
  const matchedTree = useMemo(() => agendaTree(topics, allItems, organizationId), [topics, allItems, organizationId]);

  // Meeting Focus sidebar counts — the Task Board's scorecard counts over this
  // agenda's items, narrowed to the selected attendee.
  const meetingFocusCounts = useMemo(() => {
    const id = attendeeFilter ? people.idForEmail(attendeeFilter) : null;
    const matches = attendeeFilter
      ? (it) => Boolean(id) && Array.isArray(it.assigneeIds) && it.assigneeIds.includes(id)
      : undefined;
    return countScorecards(matchedTree.parents, matchedTree.subitemsByParent, matches);
  }, [matchedTree, attendeeFilter, people]);

  // Per-attendee task counts over the same tasks as Meeting Focus, narrowed to
  // the selected Meeting Focus card — so the two panels always agree. Client
  // contacts and not-signed-in teammates are counted by their email id.
  const attendeeTaskCounts = useMemo(() => {
    const byId = countTasksByAssignee(matchedTree.parents, matchedTree.subitemsByParent, meetingFocusFilter);
    const out = {};
    for (const a of visibleAttendees(agenda?.attendees)) {
      const key = a.email?.toLowerCase();
      if (!key) continue;
      out[key] = byId[people.idForEmail(key)] || 0;
    }
    return out;
  }, [matchedTree, meetingFocusFilter, agenda?.attendees, people]);

  if (agendaLoading) {
    return (
      <Box sx={{ p: 6, textAlign: "center" }}>
        <CircularProgress size={20} />
      </Box>
    );
  }

  if (agendaError || !agenda) {
    return (
      <Box sx={{ p: 6, textAlign: "center" }}>
        <Typography sx={{ fontFamily: t.serif, fontSize: 18, color: t.ink, mb: 1 }}>
          Agenda not found
        </Typography>
        <Typography sx={{ fontSize: 13, color: t.ink3, mb: 2 }}>
          {agendaError?.message || `No agenda doc at agendas/${agendaId}`}
        </Typography>
        <Tooltip title="Back to Calendar">
          <IconButton onClick={() => navigate("/calendar")} aria-label="Back to Calendar">
            <ArrowBack />
          </IconButton>
        </Tooltip>
      </Box>
    );
  }

  const lastTopicSort = topics?.length ? topics[topics.length - 1].sortOrder ?? 0 : 0;

  // "All" spans every collapsible section in the Contents box: the topics and
  // Open Floor.
  const allSectionsCollapsed =
    openFloorCollapsed && (topics || []).every((tp) => collapsedTopicIds.has(tp.id));
  const toggleAllSections = () => {
    setCollapsedTopicIds(allSectionsCollapsed ? new Set() : new Set((topics || []).map((tp) => tp.id)));
    setOpenFloorCollapsed(!allSectionsCollapsed);
  };
  const toggleTopicCollapsed = (topicId) =>
    setCollapsedTopicIds((prev) => {
      const next = new Set(prev);
      if (next.has(topicId)) next.delete(topicId);
      else next.add(topicId);
      return next;
    });
  const expandTopic = (topicId) =>
    setCollapsedTopicIds((prev) => {
      if (!prev.has(topicId)) return prev;
      const next = new Set(prev);
      next.delete(topicId);
      return next;
    });

  // Drag-reorder topics. Uses simple numeric midpoint sort orders to match
  // the existing Enter-insert +0.5 pattern from V2.2.1. The Firestore
  // subscription re-orders the list after the write lands.
  const handleTopicDragEnd = async (result) => {
    if (!result?.destination) return;
    const srcIdx = result.source.index;
    const dstIdx = result.destination.index;
    if (srcIdx === dstIdx || !topics) return;
    const moved = topics[srcIdx];
    if (!moved) return;
    const reordered = [...topics];
    reordered.splice(srcIdx, 1);
    reordered.splice(dstIdx, 0, moved);
    const prev = reordered[dstIdx - 1]?.sortOrder;
    const next = reordered[dstIdx + 1]?.sortOrder;
    let newSort;
    if (prev == null && next == null) newSort = 1;
    else if (prev == null) newSort = next - 1;
    else if (next == null) newSort = prev + 1;
    else newSort = (prev + next) / 2;
    await editTopic(agendaId, moved.id, { sortOrder: newSort }, user?.uid);
  };

  return (
    <Box
      className={presentationClassName(presentationMode)}
      sx={{
        maxWidth: 1280,
        mx: "auto",
        pb: 8,
        // The Agenda Chat drawer overlays the right edge; keep the agenda clear of it.
        pr: agendaChatOpen ? { md: `${AGENDA_CHAT_WIDTH}px` } : 0,
        transition: "padding 0.2s",
        ...presentationModeSx,
      }}
    >
      <LiveblocksRoot>
        <RoomProvider id={agendaRoomId(agendaId)} initialPresence={{}}>
          <CollabFlushRegistryProvider>
      <Box sx={{ pt: 2, px: 4, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Tooltip title="Back to Calendar">
          <IconButton
            component={RouterLink}
            to="/calendar"
            size="small"
            sx={{ color: t.ink3, ml: -1 }}
            aria-label="Back to Calendar"
          >
            <ArrowBack fontSize="small" />
          </IconButton>
        </Tooltip>
        <Stack direction="row" alignItems="center" spacing={0.5}>
          {agenda?.lastEditedAt?.toDate && (
            <AgendaStamp label="Last updated" verb="updated" at={agenda.lastEditedAt.toDate()} user={userById[agenda.lastEditedByUid]} />
          )}
          {isRoleAdmin && agenda?.lastUnifiedGenAt?.toDate && (
            <AgendaStamp label="Last synced" verb="synced" at={agenda.lastUnifiedGenAt.toDate()} user={userById[agenda.lastUnifiedGenByUid]} />
          )}
          <AgendaPresence />
          <PresentationModeToggle
            active={presentationMode}
            onToggle={() => setPresentationMode(!presentationMode)}
          />
          <Button
            size="small"
            variant={agendaChatOpen ? "contained" : "text"}
            startIcon={<ForumOutlined fontSize="small" />}
            sx={{ textTransform: "none", ...(agendaChatOpen ? {} : { color: t.ink3 }) }}
            onClick={() => setAgendaChatOpen(!agendaChatOpen)}
          >
            Agenda Chat
          </Button>
          {isRoleAdmin && <SyncMeetingHeaderButton onOpen={() => setSyncMeetingOpen(true)} />}
          <Tooltip title="Version history">
            <IconButton
              onClick={() => setHistoryOpen(true)}
              size="small"
              sx={{ color: t.ink3 }}
              aria-label="Version history"
            >
              <HistoryIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Stack>
      </Box>

      <AgendaHero
        agenda={agenda}
        agendaId={agendaId}
        calendarSeries={calendarSeries}
        orgs={orgs}
        viewMode={viewMode}
        setViewMode={setViewMode}
      />

      {viewMode === "overview" ? (
        <Box sx={{ px: 4 }}>
          {/* The whole agenda reads as one document: a single white card with a
              sticky shared toolbar that acts on whichever body is focused. */}
          <EditorFocusProvider>
            <Box
              sx={{
                background: "#fff",
                border: `1px solid ${t.cream3}`,
                borderRadius: "10px",
                boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
              }}
            >
              <SharedEditorToolbar />
              <Box sx={{ px: 4, pt: 2, pb: 3 }}>
                <AgendaTOC
                  topics={topics}
                  isMaster={isMaster}
                  orgById={orgById}
                  allCollapsed={allSectionsCollapsed}
                  onToggleAll={toggleAllSections}
                  onExpandTopic={expandTopic}
                  onExpandOpenFloor={() => setOpenFloorCollapsed(false)}
                />
                <DragDropContext onDragEnd={handleTopicDragEnd}>
                  <Droppable droppableId="overview-topics">
                    {(droppableProvided) => (
                      <Box ref={droppableProvided.innerRef} {...droppableProvided.droppableProps}>
                        {(topics || []).map((topic, idx) => (
                          <Draggable key={topic.id} draggableId={topic.id} index={idx}>
                            {(dragProvided, snapshot) => (
                              <Box
                                ref={dragProvided.innerRef}
                                {...dragProvided.draggableProps}
                                id={`topic-${topic.id}`}
                                sx={{
                                  background: snapshot.isDragging ? "rgba(184,115,51,0.04)" : "transparent",
                                  borderRadius: 1,
                                  "&:hover .topic-grip": { opacity: 0.55 },
                                  scrollMarginTop: `${ANCHOR_SCROLL_MT}px`,
                                }}
                              >
                                {isMaster && topic.organizationId !== (topics[idx - 1]?.organizationId) && (
                                  <OrgSectionHeader org={orgById[topic.organizationId]} />
                                )}
                                <OverviewTopic
                                  topic={topic}
                                  agendaId={agendaId}
                                  dragHandleProps={dragProvided.dragHandleProps}
                                  collapsed={collapsedTopicIds.has(topic.id)}
                                  onToggleCollapsed={() => toggleTopicCollapsed(topic.id)}
                                />
                                {isMaster && topic.organizationId !== (topics[idx + 1]?.organizationId) && (
                                  <AddOrgTopicButton
                                    agendaId={agendaId}
                                    org={orgById[topic.organizationId]}
                                    prevSort={topic.sortOrder}
                                    nextSort={topics[idx + 1]?.sortOrder}
                                  />
                                )}
                              </Box>
                            )}
                          </Draggable>
                        ))}
                        {droppableProvided.placeholder}
                      </Box>
                    )}
                  </Droppable>
                </DragDropContext>
                {!isMaster && <AddTopicButton agendaId={agendaId} lastSortOrder={lastTopicSort} />}
                <OpenFloorSection
                  agendaId={agendaId}
                  agenda={agenda}
                  collapsed={openFloorCollapsed}
                  onToggleCollapsed={() => setOpenFloorCollapsed((c) => !c)}
                />
              </Box>
            </Box>
          </EditorFocusProvider>
          {agenda?.firefliesTitles?.length > 0 && (
            <PastMeetingsCard firefliesTitles={agenda.firefliesTitles} />
          )}
        </Box>
      ) : (
        <>
          <ActionBar
            agenda={agenda}
            agendaId={agendaId}
            calendarSeries={calendarSeries}
            topics={topics}
          />
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", md: "1fr 320px" },
              gap: 4,
              px: 4,
            }}
          >
            <Box sx={{ minWidth: 0 }}>
              <DragDropContext onDragEnd={handleTopicDragEnd}>
                <Droppable droppableId="working-topics">
                  {(droppableProvided) => (
                    <Box ref={droppableProvided.innerRef} {...droppableProvided.droppableProps}>
                      {(topics || []).map((topic, idx) => (
                        <Draggable key={topic.id} draggableId={topic.id} index={idx}>
                          {(dragProvided, snapshot) => (
                            <Box
                              ref={dragProvided.innerRef}
                              {...dragProvided.draggableProps}
                              {...dragProvided.dragHandleProps}
                              sx={{
                                background: snapshot.isDragging ? "rgba(184,115,51,0.04)" : "transparent",
                                borderRadius: 1.5,
                                ...(isMaster && topic.organizationId && {
                                  borderLeft: `4px solid ${orgById[topic.organizationId]?.accentColor || "#888"}`,
                                  pl: 1,
                                }),
                              }}
                            >
                              {isMaster && topic.organizationId !== (topics[idx - 1]?.organizationId) && (
                                <OrgSectionHeader org={orgById[topic.organizationId]} />
                              )}
                              <AgendaTopicCard
                                topic={topic}
                                agendaId={agendaId}
                                organizationId={organizationId}
                                items={allItems}
                                people={people}
                                categories={categories}
                                tags={tags}
                                focusFilter={meetingFocusFilter}
                                attendeeFilter={attendeeFilter}
                                onOpenComments={setNotesModalItem}
                                onOpenFiles={setFilesModalItem}
                              />
                              {isMaster && topic.organizationId !== (topics[idx + 1]?.organizationId) && (
                                <AddOrgTopicButton
                                  agendaId={agendaId}
                                  org={orgById[topic.organizationId]}
                                  prevSort={topic.sortOrder}
                                  nextSort={topics[idx + 1]?.sortOrder}
                                />
                              )}
                            </Box>
                          )}
                        </Draggable>
                      ))}
                      {droppableProvided.placeholder}
                    </Box>
                  )}
                </Droppable>
              </DragDropContext>
              {!isMaster && (
                <Box sx={{ mt: 2 }}>
                  <AddTopicButton agendaId={agendaId} lastSortOrder={lastTopicSort} />
                </Box>
              )}
              <OpenFloorSection
                agendaId={agendaId}
                agenda={agenda}
                collapsed={openFloorCollapsed}
                onToggleCollapsed={() => setOpenFloorCollapsed((c) => !c)}
              />
              {agenda?.firefliesTitles?.length > 0 && (
                <PastMeetingsCard firefliesTitles={agenda.firefliesTitles} />
              )}
            </Box>
            <Box>
              <MeetingFocusPanel
                counts={meetingFocusCounts}
                value={meetingFocusFilter}
                onChange={setMeetingFocusFilter}
              />
              <AttendeesPanel
                attendees={agenda.attendees}
                userByEmail={userByEmail}
                taskCounts={attendeeTaskCounts}
                value={attendeeFilter}
                onChange={setAttendeeFilter}
                onManageGuests={() => setManageGuestsOpen(true)}
              />
              <PreparedByPanel />
            </Box>
          </Box>
        </>
      )}

      {manageGuestsOpen && (
        <ManageGuestsDialog
          agenda={agenda}
          agendaId={agendaId}
          calendarSeries={calendarSeries}
          users={users}
          onClose={() => setManageGuestsOpen(false)}
        />
      )}

      {historyOpen && (
        <AgendaHistoryDialog agendaId={agendaId} onClose={() => setHistoryOpen(false)} />
      )}
      {syncMeetingOpen && (
        <SyncMeetingDialog
          agendaId={agendaId}
          agenda={agenda}
          topics={topics}
          items={allItems}
          orgSlug={organizationId}
          master={isMaster}
          users={assignablePeople}
          categories={categories}
          tags={tags}
          onClose={() => setSyncMeetingOpen(false)}
        />
      )}
      <TaskBoardModal
        open={Boolean(notesModalItem)}
        onClose={() => setNotesModalItem(null)}
        // The live doc, so the Details fields show edits as they save.
        item={notesModalItem && ((allItems || []).find((it) => it.id === notesModalItem.id) || notesModalItem)}
        users={users}
        people={people}
      />
      <TaskBoardFilesModal
        open={Boolean(filesModalItem)}
        onClose={() => setFilesModalItem(null)}
        item={filesModalItem}
        users={users}
      />
      {user && (
        <AgendaChatPanel
          // One conversation per agenda: remount when the route moves to another.
          key={agendaId}
          open={agendaChatOpen}
          onClose={() => setAgendaChatOpen(false)}
          agendaId={agendaId}
          agenda={agenda}
          topics={topics}
          isMaster={isMaster}
          orgs={orgs || []}
          orgName={orgById[organizationId]?.name || organizationId}
          organizationId={organizationId}
          items={allItems || []}
          people={people}
          categories={categories || []}
          tags={tags || []}
          user={user}
        />
      )}
          </CollabFlushRegistryProvider>
        </RoomProvider>
      </LiveblocksRoot>
    </Box>
  );
}
