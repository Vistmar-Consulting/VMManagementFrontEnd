// Settings → AI Integration (admin-only). Authors + stores the prompts that
// drive AI features. Slice 1: the "Meeting Agenda Gen" prompt, with a Default
// that all orgs inherit and per-org overrides. No LLM here — storage + editing.
//
// Store: aiPrompts/default + aiPrompts/{orgSlug}. An org doc is created only on
// override; absence of its meetingAgendaGen field = inherits Default.
import { useEffect, useMemo, useState } from "react";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { doc, setDoc, updateDoc, deleteField, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase.js";
import { getContrastText } from "../theme/pillColors.js";
import { useDoc } from "../hooks/useDoc.js";
import { useCollection } from "../hooks/useCollection.js";
import { useAuth } from "../contexts/AuthContext.jsx";

// Starter prompt seeded into aiPrompts/default the first time it's saved, so
// there's real text to iterate. The true content gets refined in a later slice
// (see dev/Features/AI Prompt Management/prompts/refresh-agenda.v0.md).
const SEED_MEETING_AGENDA_GEN = `You generate the next Vistamar Consulting client meeting agenda, reconciling the current agenda with what's happened across the client since the meeting last occurred into a SHORT, concise agenda — never a multi-page document.

Meeting style: {{meetingStyle}}  (working | executive)
- executive: higher-level initiatives, decisions, approvals, and progress — not day-to-day mechanics.
- working: granular content/SEO/web deliverables and the next concrete step per item.

For each topic, give a clear title and a few tight bullets capturing what's on the table now. Lead with what's most decision-ready or time-sensitive, and drop a topic entirely if nothing is live on it. A human reviews every proposal before it's applied — never fabricate or assume facts the inputs don't support.`;

const VARIABLES_HINT = "Available variables: {{meetingStyle}} (working | executive). More are added as the engine defines its inputs.";

// Human-readable explanation of what the Meeting Agenda Gen engine actually
// does — the parts that live in the code (inputs, window, guardrails), NOT in
// the editable prompt below. Keep this in sync with src/lib/aiAgenda.js
// (assembleGenInputs) + api/ai/prepare.js (buildSystem). Organized by
// component so it's easy to refine: ask Claude Code to update a row when the
// engine changes.
const HOW_IT_WORKS = [
  {
    group: "What it reads",
    items: [
      ["Current agenda", "The meeting's existing topics and Open Floor — the starting point it moves forward."],
      ["Meeting transcripts", "Every Fireflies meeting since this meeting last occurred — this client's meetings plus internal Vistamar meetings (auto-detected by who attended). What was said, plus each meeting's attendee names so tasks can say who raised them."],
      ["Other client agendas", "The current content of the client's other meeting agendas, whatever stage they're in. What's planned across the org."],
      ["Project Board", "The client's tasks created or updated in the window — with status and brand-new flags. Task state."],
      ["Your note", "The optional “Additional context” you type when you click Generate (e.g. “these two articles are published”)."],
      ["Client SOPs", "Category descriptions guide topic categorization. For deeper who-to-contact context in the agenda draft, tick “Include full Client SOPs” in the AI Gen modal (larger input, somewhat slower). AI-suggested tasks always use the full SOPs."],
    ],
  },
  {
    group: "What it categorizes",
    items: [
      ["Topic categories + tags", "Each generated topic gets the 1–3 most relevant categories + tags, so its Working-view mini-board surfaces the org's related tasks. A client's meeting only sees the shared tags and that client's own; another client's tag is never applied."],
      ["New tags", "The AI can coin a new specific tag when nothing fits — shown flagged “new” in the review so you approve it. A coined tag belongs to the client whose meeting coined it (a Client Tag). It never coins a tag for urgency or a blocked state (“urgent”, “blocked”) — those are statuses."],
      ["Task owners", "An “Owner:” in a proposed task is matched to the Vistamar team or that client's contacts (Client Settings) — never another client's contact, and never seo@ or other bot accounts."],
      ["in-meeting tag", "Every task Sync Meeting or Board Sync creates gets the shared tag “in-meeting” (created automatically if missing), whatever else the reviewer picks, so meeting-sourced tasks can be filtered. The AI never proposes or coins that tag itself."],
    ],
  },
  {
    group: "How it scopes & frames",
    items: [
      ["The window", "“Since this meeting last occurred” — anchored to the meeting's most recent past occurrence. Falls back to the last ~21 days if the meeting isn't mapped to Fireflies yet."],
      ["Model", "Claude Opus 5.5 in fast mode. If it is rate-limited, overloaded or unreachable, the sync retries automatically on standard-speed Opus 5.5, then Sonnet 5.5. A client meeting sync measured ~36s (Unio Biweekly, Oct 2026)."],
      ["Meeting style", "Working vs Executive, set per meeting and remembered. Working = granular deliverables + next steps; Executive = higher-level initiatives, decisions, progress. Fills {{meetingStyle}} in the prompt."],
    ],
  },
  {
    group: "Guardrails (always on)",
    items: [
      ["Internal / client boundary", "Internal Vistamar meetings are for the assistant's awareness only — their mechanics and candor are never surfaced into a client-facing agenda. Vistamar always reads as strong and prepared."],
      ["Org coherence", "It won't duplicate or contradict what's already on the client's other agendas, and it surfaces cross-meeting dependencies."],
      ["No invoicing topics", "Topics whose primary purpose is invoicing, billing, or payment status are never created or retained on a client agenda — that belongs on the private Project Board."],
      ["Topic titles are frozen", "Existing topic titles are never renamed. The AI may only set a title on a brand-new topic; continuing topics keep their current title exactly."],
      ["Concise output", "A short, tight agenda — never a multi-page document."],
      ["Tables kept", "A table already in a topic body or Open Floor stays a table with the same columns — the AI updates cell text in place, adds a row only for a new item and removes one only for a dropped item. Sync Meeting, Refine and Generate never create a new table; Agenda Chat creates one only when you ask for it (or paste tab- or pipe-separated data)."],
      ["Colors kept", "Text color and highlight already in a topic body or Open Floor stay on the words they mark. The AI never adds a color of its own."],
      ["Status moves", "Proposed moves on existing tasks only target Assigned, In Progress, Blocked, Review or Done. Work that is blocked or waiting on someone moves to Blocked. A move to Done records the completion date; a task already Done keeps its first date."],
      ["Sync ledger", "Each Sync Meeting apply records which meetings it used, per org, so Board Sync never re-creates tasks from them."],
      ["Why a task exists", "Every new task, status move and note on an existing task is written as a Note on that task, labeled “Sync Meeting” or “Board Sync”: why it exists (what was said, the decision or problem behind it), which meeting and date it came from, and who discussed it. Names come from the action items and attendee list — when the record doesn't say who raised it, the owner is named; names are never invented. The task description stays a one-line statement of the work. Notes are authored by whoever clicked Apply."],
    ],
  },
  {
    group: "Bullet format (always on)",
    items: [
      ["Pattern", "Each bullet in a topic body follows: item text — Person, Status (M/D). The em-dash and what follows are only added when relevant — bare bullets are fine."],
      ["Person", "Owner name is included when ownership is non-obvious. Exception: content-social topics — owner name is always omitted there."],
      ["Status", "Included only when it meaningfully qualifies the item: canonical words (In Review, Blocked, Done) or content workflow phases (outline, draft, published, etc.)."],
      ["Date", "Only when a specific date was explicitly discussed in the meeting. Short M/D format in parens, always last."],
    ],
  },
  {
    group: "Safe to run",
    items: [
      ["Review before apply", "Nothing changes until you click Apply on the proposal. Applying saves the current agenda to version history first, so it's always revertible. The review shows the exact Note each task, move and note will get."],
      ["Edit before you apply", "The review shows the proposed agenda as a redline against the agenda before the sync: struck-through text is removed, highlighted text is added. The Edit tab lets you change any topic's text, Open Floor and new topics' titles before Apply; continuing topics keep their titles, and a new topic needs a title. Refine works on your edited version, and editing pauses while Refine runs. Discard asks before throwing away your edits. The redline and editing never call the AI."],
      ["Topics are never deleted by a sync", "Apply updates continuing topics and Open Floor in place and writes their new text straight into the live editor, so everyone sees it at once. A topic the AI leaves out is listed as a suggested removal and kept unless you tick its Delete box. Apply refuses if the live editor isn't connected."],
      ["Admin-only", "The AI Gen button appears only for admins."],
    ],
  },
  {
    group: "Board Sync (Task Board · Andy only)",
    items: [
      ["What it does", "One run proposes new tasks, status moves and notes for every org's board from the same sources as Sync Meeting. It never touches an agenda."],
      ["What counts as new", "Fireflies meetings from the last 30 days not yet used for that org, tracked by a shared per-org ledger. Only meetings from before the ledger started are backfilled, and only if they predate that org's last Sync Meeting."],
      ["Which org a meeting belongs to", "A title mapped to an agenda wins over who attended; otherwise attendees decide. Meetings that can't be matched are counted as unclassified, and ambiguous titles are reported rather than guessed."],
      ["Touch Base", "Meetings mapped to the master (Touch Base) agenda feed every org's run; each org takes only its own parts. These are backfilled only by the Touch Base agenda's last sync."],
      ["Internal meetings", "Internal Vistamar meetings (platform, business development) feed every client's run too; each client takes only the work assigned to it, checked against its existing tasks. An internal meeting the master Touch Base agenda already synced counts as done for every client."],
      ["Context only", "Meetings already used for that org are read for moves, notes and duplicate checks, but never create tasks."],
      ["Notes and tags", "Same as Sync Meeting: every created task gets the in-meeting tag, and every create, move and note becomes a Note labeled “Board Sync” saying why, which meeting and date, and who discussed it."],
      ["One call per org", "Orgs run in parallel; orgs with nothing new are skipped unless ticked. Review is grouped by org, and orgs that have finished can be applied while others are still running."],
      ["Apply and retry", "Apply is one atomic write with a log entry. A failed org can be retried, and its meetings stay unused until it succeeds."],
      ["Access", "Only adeemer@vistamarconsulting.com — the button is hidden for everyone else and the server refuses other accounts."],
    ],
  },
];

export default function AIIntegration() {
  const { user } = useAuth();
  const { data: orgs } = useCollection("organizations");

  // scope: "default" or an org slug (org.id)
  const [scope, setScope] = useState("default");
  const isDefault = scope === "default";

  const { data: defaultDoc, loading: defaultLoading } = useDoc("aiPrompts/default");
  const { data: orgDoc } = useDoc(isDefault ? null : `aiPrompts/${scope}`);

  const defaultPrompt = defaultDoc?.meetingAgendaGen?.prompt ?? "";
  const orgHasOverride = !isDefault && !!orgDoc?.meetingAgendaGen;
  const orgPrompt = orgDoc?.meetingAgendaGen?.prompt ?? "";

  // Seed the Default editor with the starter when the doc doesn't exist yet.
  const defaultMissing = !defaultLoading && defaultDoc === null;
  const editable = isDefault || orgHasOverride;
  const sourceText = isDefault
    ? (defaultPrompt || (defaultMissing ? SEED_MEETING_AGENDA_GEN : ""))
    : orgHasOverride
      ? orgPrompt
      : defaultPrompt; // inherited, read-only

  // Local draft. Reset only when the scope switches or the underlying source
  // (re)loads — typing changes `draft` only, so onSnapshot won't clobber edits.
  const [draft, setDraft] = useState("");
  useEffect(() => { setDraft(sourceText); }, [scope, sourceText]);

  // Dirty when edited, OR when the Default doc doesn't exist yet (so the first
  // Save can persist the seed without requiring a throwaway edit first).
  const dirty = editable && (draft !== sourceText || (isDefault && defaultMissing));
  const [busy, setBusy] = useState(false);

  const stamp = useMemo(() => () => ({ updatedAt: serverTimestamp(), updatedByUid: user?.uid || null }), [user?.uid]);

  const save = async () => {
    setBusy(true);
    try {
      await setDoc(
        doc(db, "aiPrompts", scope),
        { meetingAgendaGen: { prompt: draft }, ...stamp() },
        { merge: true },
      );
    } finally {
      setBusy(false);
    }
  };

  const createOverride = async () => {
    setBusy(true);
    try {
      await setDoc(
        doc(db, "aiPrompts", scope),
        { meetingAgendaGen: { prompt: defaultPrompt }, ...stamp() },
        { merge: true },
      );
    } finally {
      setBusy(false);
    }
  };

  const resetToDefault = async () => {
    if (!window.confirm("Remove this org's override and go back to the Default prompt?")) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, "aiPrompts", scope), { meetingAgendaGen: deleteField(), ...stamp() });
    } finally {
      setBusy(false);
    }
  };

  const scopeLabel = isDefault ? "Default" : (orgs || []).find((o) => o.id === scope)?.name || scope;

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 600 }}>AI Integration</Typography>
        <Typography variant="body2" color="text.secondary">
          Author the prompts that drive AI features. The <strong>Default</strong> applies to every org; pick an org to override it.
        </Typography>
      </Box>

      {/* How it works — explains the under-the-hood engine (inputs, window,
          guardrails) that lives in code, not in the editable prompt below. */}
      <Accordion defaultExpanded variant="outlined" disableGutters sx={{ "&:before": { display: "none" }, borderRadius: 1 }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Box>
            <Typography sx={{ fontWeight: 600 }}>How Meeting Agenda Gen works</Typography>
            <Typography variant="caption" color="text.secondary">
              What's built into the system. The editable prompt below sets voice, priorities, and emphasis.
            </Typography>
          </Box>
        </AccordionSummary>
        <AccordionDetails sx={{ pt: 0 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Clicking <strong>AI Gen</strong> on a meeting agenda reconciles that meeting with everything happening
            across the client since it last occurred, then proposes a new agenda for you to review.
          </Typography>
          <Stack spacing={2}>
            {HOW_IT_WORKS.map((section) => (
              <Box key={section.group}>
                <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
                  {section.group}
                </Typography>
                <Divider sx={{ mb: 1, mt: 0.25 }} />
                <Stack spacing={1}>
                  {section.items.map(([label, desc]) => (
                    <Box key={label} sx={{ display: "flex", gap: 1.5, alignItems: "baseline" }}>
                      <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 170, flexShrink: 0 }}>
                        {label}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {desc}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              </Box>
            ))}
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 2, fontStyle: "italic" }}>
            To change any of the above (inputs, window, guardrails), ask Claude Code — they live in the codebase, not this prompt.
          </Typography>
        </AccordionDetails>
      </Accordion>

      {/* Scope pills — Default first + default-selected, then one per org */}
      <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", gap: 1 }} useFlexGap>
        <Chip
          label="Default"
          onClick={() => setScope("default")}
          variant={isDefault ? "filled" : "outlined"}
          color={isDefault ? "primary" : "default"}
          size="small"
        />
        {[...(orgs || [])]
          .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999))
          .map((org) => (
            <Chip
              key={org.id}
              label={org.name}
              onClick={() => setScope(org.id)}
              variant={scope === org.id ? "filled" : "outlined"}
              size="small"
              sx={{ ...(scope === org.id && { bgcolor: org.accentColor || "primary.main", color: org.accentColor ? getContrastText(org.accentColor) : "#fff" }) }}
            />
          ))}
      </Stack>

      {/* Meeting Agenda Gen card */}
      <Paper variant="outlined" sx={{ p: 2.5 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
          <Typography sx={{ fontWeight: 600 }}>Meeting Agenda Gen</Typography>
          <Typography variant="caption" color="text.secondary">
            {isDefault ? "Default" : orgHasOverride ? `${scopeLabel} — override` : `${scopeLabel} — inheriting Default`}
          </Typography>
        </Stack>

        {!isDefault && !orgHasOverride && (
          <Alert severity="info" variant="outlined" sx={{ mb: 1.5 }}>
            This org inherits the Default prompt. Create an override to customize it.
          </Alert>
        )}

        <TextField
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          multiline
          minRows={12}
          fullWidth
          disabled={!editable || busy}
          placeholder="Prompt text…"
          InputProps={{ sx: { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 13, lineHeight: 1.5, alignItems: "flex-start" } }}
        />
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
          {VARIABLES_HINT}
        </Typography>

        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          {editable && (
            <Button variant="contained" size="small" disabled={!dirty || busy} onClick={save}>
              Save
            </Button>
          )}
          {!isDefault && !orgHasOverride && (
            <Button variant="contained" size="small" disabled={busy} onClick={createOverride}>
              Create override
            </Button>
          )}
          {!isDefault && orgHasOverride && (
            <Button variant="outlined" size="small" color="error" disabled={busy} onClick={resetToDefault}>
              Reset to Default
            </Button>
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
