// V2.2.2e — MiniProjectBoard inside an AgendaTopicCard.
//
// Per docs/AGENDA_DETAIL_PAGE_REFERENCE.md §4.4. A miniature version of the
// main Task Board scoped to one topic. The card passes the topic's items
// (lib/topicItems.js: its categories and tags, minus items removed from the
// card); a row's ⋮ Remove from topic takes it off this card only, and the
// Removed list under the board puts it back.
// Reuses src/components/TaskBoardRow so inline editing (priority, status,
// assignees, due date, etc.) comes for free.
//
// Groups: Active (statusId 1,2,4,6,8) / Completed (5) / Archive (7).
// Active default expanded; Completed expanded only when non-empty; Archive
// always collapsed by default.

import { useMemo, useRef, useState } from "react";
import {
  Box,
  Button,
  Collapse,
  Typography,
} from "@mui/material";
import ExpandMore from "@mui/icons-material/ExpandMore";
import {
  collection,
  deleteDoc,
  doc,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";
import { generateKeyBetween } from "fractional-indexing";

import { db } from "../firebase.js";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext.jsx";
import { boardItemPath } from "../lib/boardFocus.js";
import TaskBoardRow from "./TaskBoardRow.jsx";
import { filterMiniBoard } from "../lib/miniBoardFilter.js";
import { deleteItemCascade, updateItem } from "../lib/itemWrites.js";
import { EMPTY_PEOPLE } from "../lib/people.js";

const ACTIVE_STATUSES = new Set([1, 2, 4, 6, 8]);
const COMPLETED_STATUS = 5;
const ARCHIVE_STATUS = 7;

const GROUP_DEFS = [
  { key: "active", label: "Active", color: "#376fd0" },
  { key: "completed", label: "Completed", color: "#2e7d32" },
  { key: "archive", label: "Archive", color: "#9e9e9e" },
];

function classify(item) {
  if (item.statusId === COMPLETED_STATUS) return "completed";
  if (item.statusId === ARCHIVE_STATUS) return "archive";
  if (ACTIVE_STATUSES.has(item.statusId)) return "active";
  return "active";
}

function GroupHeader({ color, label, count, expanded, onToggle }) {
  return (
    <Box
      onClick={onToggle}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 0.8,
        py: 0.5,
        px: 1,
        cursor: "pointer",
        background: `${color}0D`,
        borderLeft: `3px solid ${color}`,
        borderRadius: 0.5,
        mb: 0.5,
        userSelect: "none",
      }}
    >
      <ExpandMore
        sx={{
          fontSize: 16,
          color,
          transition: "transform 0.15s",
          transform: expanded ? "rotate(0deg)" : "rotate(-90deg)",
        }}
      />
      <Typography sx={{ fontSize: 10, fontWeight: 700, letterSpacing: 1.2, textTransform: "uppercase", color }}>
        {label}
      </Typography>
      <Typography sx={{ fontSize: 10, color, opacity: 0.7, ml: 0.3 }}>
        ({count})
      </Typography>
    </Box>
  );
}

// Removed from this card: each with Restore.
function RemovedList({ items, allItems, onRestore }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  const ref = (it) => {
    const own = `${it.parentId ? "SI" : "I"}-${it.itemNumber ?? "?"}`;
    const parent = it.parentId && allItems.find((p) => p.id === it.parentId);
    return parent ? `I-${parent.itemNumber ?? "?"}/${own}` : own;
  };
  return (
    <Box sx={{ mt: 0.5 }}>
      <Typography
        component="button"
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        sx={{ fontSize: 11, color: "#6b6b8a", background: "none", border: 0, p: 0, cursor: "pointer", "&:hover": { textDecoration: "underline" } }}
      >
        {`${items.length} removed from this topic · ${open ? "Hide" : "Show"}`}
      </Typography>
      <Collapse in={open} unmountOnExit>
        <Box sx={{ mt: 0.5, pl: 1, borderLeft: "2px solid #e8e4dd" }}>
          {items.map((it) => (
            <Box key={it.id} sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.25 }}>
              <Typography sx={{ fontSize: 11, color: "#6b6b8a", flexShrink: 0 }}>{ref(it)}</Typography>
              <Typography noWrap sx={{ fontSize: 12, flex: 1, minWidth: 0 }}>{it.title || "Untitled"}</Typography>
              <Button size="small" onClick={() => onRestore(it)} sx={{ fontSize: 11, minWidth: 0, py: 0 }}>
                Restore
              </Button>
            </Box>
          ))}
        </Box>
      </Collapse>
    </Box>
  );
}

export default function MiniProjectBoard({
  topic,
  agendaId,
  organizationId,
  items,
  // The topic's items (lib/topicItems.js topicTree) and those removed from it.
  parents: matchedItems,
  subitemsByParent,
  removedItems = [],
  onRemoveFromTopic,
  onRestoreToTopic,
  people = EMPTY_PEOPLE,
  categories,
  tags,
  onOpenComments,
  onOpenFiles,
  getCommentCount,
  getFileCount,
  // Uids of the attendee selected in the sidebar ([] when they have no
  // account), or null when no attendee is selected.
  assigneeFilterIds = null,
  // Key of the Meeting Focus scorecard selected in the sidebar, or null.
  scorecardKey = null,
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const openInBoard = (item) => navigate(boardItemPath(item.id));
  const topicCatIds = topic?.categoryIds || [];
  const topicTagIds = topic?.tagIds || [];

  // The item the user just created, so only its row opens into title edit.
  const [newItemId, setNewItemId] = useState(null);

  // Items created or edited while the current filter is on. Kept in view even
  // when they don't match (a new item starts Assigned; a status change moves
  // an item out of the selected card), until the filter changes.
  const [keptIds, setKeptIds] = useState(() => new Set());
  const keepInView = (id) => setKeptIds((s) => (s.has(id) ? s : new Set(s).add(id)));

  const filtered = useMemo(
    () => filterMiniBoard(matchedItems, subitemsByParent, {
      assigneeIds: assigneeFilterIds,
      scorecardKey,
      keepIds: keptIds,
    }),
    [matchedItems, subitemsByParent, assigneeFilterIds, scorecardKey, keptIds],
  );

  // Explicit per-row open/closed choices. Rows with a matching subitem open
  // by default while a sidebar filter is on; an explicit collapse wins
  // until the filter changes (same rule as the Task Board). Groups follow the
  // same rule under a Meeting Focus filter: those with rows open, and Active
  // always, since it holds + New Item.
  const [expandedSubitems, setExpandedSubitems] = useState({});
  const [focusGroupChoice, setFocusGroupChoice] = useState({});
  const filterKey = `${assigneeFilterIds?.join(",") ?? "-"}|${scorecardKey || ""}`;
  const [expansionFilterKey, setExpansionFilterKey] = useState(filterKey);
  if (expansionFilterKey !== filterKey) {
    setExpansionFilterKey(filterKey);
    setExpandedSubitems((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v)));
    setFocusGroupChoice({});
    setKeptIds(new Set());
  }
  const setItemExpanded = (itemId, value) =>
    setExpandedSubitems((s) => ({ ...s, [itemId]: value }));
  const isItemExpanded = (itemId) =>
    expandedSubitems[itemId] ?? filtered.forceExpandedIds.has(itemId);

  const grouped = useMemo(() => {
    const out = { active: [], completed: [], archive: [] };
    for (const it of filtered.parents) {
      out[classify(it)].push(it);
    }
    for (const key of Object.keys(out)) {
      out[key].sort((a, b) => (a.order || "").localeCompare(b.order || ""));
    }
    return out;
  }, [filtered]);

  const [expanded, setExpanded] = useState({
    active: true,
    completed: grouped.completed.length > 0,
    archive: false,
  });

  const handleUpdate = async (itemId, patch) => {
    if (assigneeFilterIds || scorecardKey) keepInView(itemId);
    const prev = (items || []).find((it) => it.id === itemId);
    await updateItem(itemId, patch, { prevStatusId: prev?.statusId });
  };

  // Cascading delete, as on the Task Board: a task's subtasks go with it
  // (every one, including any removed from this card).
  const handleRequestDelete = async (item) => {
    const subIds = item.parentId ? [] : (items || []).filter((it) => it.parentId === item.id).map((it) => it.id);
    const also = subIds.length ? ` and its ${subIds.length} subtask${subIds.length === 1 ? "" : "s"}` : "";
    if (!window.confirm(`Delete "${item.title || "Untitled"}"${also}?`)) return;
    await deleteItemCascade(item.id, subIds);
  };

  const handleNewSettled = () => setNewItemId(null);

  // Set while a subitem is being created, so a double click adds one, not two.
  const addingSubitemRef = useRef(false);

  // A just-created subitem left untitled is dropped: the user backed out.
  const handleDiscardNew = (item) => {
    setNewItemId(null);
    return deleteDoc(doc(db, "items", item.id));
  };

  // Add subitem under a parent. Same per-parent SI counter pattern as
  // TaskBoard.handleAddSubitem so SI-1, SI-2, ... stay unique within the
  // parent. Auto-expands the parent so the new row is visible.
  const handleAddSubitem = async (parentItem) => {
    if (addingSubitemRef.current) return;
    addingSubitemRef.current = true;
    try {
      const newItemRef = doc(collection(db, "items"));
      setNewItemId(newItemRef.id);
      keepInView(newItemRef.id);
      const parentRef = doc(db, "items", parentItem.id);
      await runTransaction(db, async (tx) => {
        const parentSnap = await tx.get(parentRef);
        const next = parentSnap.data()?.nextSubitemNumber ?? 1;
        tx.set(newItemRef, {
          organizationId: parentItem.organizationId,
          parentId: parentItem.id,
          hasChildren: false,
          type: "task",
          title: "",
          description: "",
          statusId: 1,
          priorityId: null,
          categoryId: null,
          tagIds: [],
          dueDate: null,
          completedAt: null,
          // Created under the attendee filter → assigned to that attendee.
          assigneeIds: assigneeFilterIds ?? [],
          itemNumber: next,
          createdBy: user?.uid || null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          order: generateKeyBetween(null, null),
        });
        tx.update(parentRef, {
          nextSubitemNumber: next + 1,
          hasChildren: true,
          updatedAt: serverTimestamp(),
        });
      });
      setItemExpanded(parentItem.id, true);
    } finally {
      addingSubitemRef.current = false;
    }
  };

  const handleAddItem = async () => {
    if (!organizationId) {
      // eslint-disable-next-line no-alert
      alert("This meeting isn't assigned to an organization yet — set one on the calendar series before adding items.");
      return;
    }
    if (topicCatIds.length === 0) {
      // eslint-disable-next-line no-alert
      alert("Pick a category for this topic first (⋮ menu → Edit). New items need a category so they show up here.");
      return;
    }
    const orgRef = doc(db, "organizations", organizationId);
    const newItemRef = doc(collection(db, "items"));
    setNewItemId(newItemRef.id);
    keepInView(newItemRef.id);
    // From the unfiltered items: the attendee filter may hide the true last one.
    const lastOrder = matchedItems
      .filter((it) => classify(it) === "active")
      .reduce((max, it) => ((it.order || "") > max ? it.order : max), "");
    const order = generateKeyBetween(lastOrder || null, null);
    await runTransaction(db, async (tx) => {
      const orgSnap = await tx.get(orgRef);
      const next = orgSnap.data()?.nextItemNumber ?? 1;
      tx.set(newItemRef, {
        organizationId,
        parentId: null,
        hasChildren: false,
        type: "task",
        title: "",
        description: "",
        statusId: 1,
        priorityId: null,
        categoryId: topicCatIds[0],
        tagIds: topicTagIds,
        dueDate: null,
        completedAt: null,
        assigneeIds: assigneeFilterIds ?? [],
        itemNumber: next,
        createdBy: user?.uid || null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        order,
      });
      tx.update(orgRef, { nextItemNumber: next + 1 });
    });
  };

  if (topicCatIds.length === 0 && topicTagIds.length === 0) {
    return (
      <Box
        sx={{
          py: 2,
          my: 1,
          border: "1px dashed #e8e4dd",
          borderRadius: 1,
          textAlign: "center",
          color: "#6b6b8a",
          fontSize: 12,
          fontStyle: "italic",
        }}
      >
        Pick categories or tags from the ⋮ menu to see items here.
      </Box>
    );
  }

  return (
    <Box sx={{ my: 1 }}>
      {GROUP_DEFS.map(({ key, label, color }) => {
        const items = grouped[key];
        // Archive group hidden entirely when empty (matches Console).
        if (key === "archive" && items.length === 0) return null;
        const isExpanded = scorecardKey
          ? focusGroupChoice[key] ?? (items.length > 0 || key === "active")
          : !!expanded[key];
        const toggleGroup = scorecardKey
          ? () => setFocusGroupChoice((s) => ({ ...s, [key]: !isExpanded }))
          : () => setExpanded((s) => ({ ...s, [key]: !s[key] }));
        return (
          <Box key={key} sx={{ mb: 1 }}>
            <GroupHeader
              color={color}
              label={label}
              count={items.length}
              expanded={isExpanded}
              onToggle={toggleGroup}
            />
            <Collapse in={isExpanded} timeout="auto" unmountOnExit>
              <Box sx={{ pl: 0.5 }}>
                {items.length === 0 && (
                  <Typography sx={{ fontSize: 11, color: "#6b6b8a", fontStyle: "italic", py: 0.8, pl: 1 }}>
                    No {label.toLowerCase()} items.
                  </Typography>
                )}
                {items.map((item) => {
                  const subs = filtered.subitemsByParent[item.id] || [];
                  return (
                    <TaskBoardRow
                      key={item.id}
                      item={item}
                      subitems={subs}
                      dimmed={filtered.dimmedIds.has(item.id)}
                      expanded={isItemExpanded(item.id)}
                      onSetExpanded={(v) => setItemExpanded(item.id, v)}
                      people={people}
                      categories={categories || []}
                      tags={tags || []}
                      compact
                      onUpdate={handleUpdate}
                      onRequestDelete={handleRequestDelete}
                      onAddSubitem={handleAddSubitem}
                      newItemId={newItemId}
                      onDiscardNew={handleDiscardNew}
                      onNewSettled={handleNewSettled}
                      onOpenComments={onOpenComments}
                      onOpenFiles={onOpenFiles}
                      onOpenInBoard={openInBoard}
                      onRemoveFromTopic={onRemoveFromTopic}
                      getCommentCount={getCommentCount}
                      getFileCount={getFileCount}
                    />
                  );
                })}
                {key === "active" && (
                  <Box
                    onClick={handleAddItem}
                    sx={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 0.5,
                      px: 1.5,
                      py: 0.5,
                      mt: 0.5,
                      borderRadius: 1,
                      border: "1px dashed #cfcfcf",
                      cursor: "pointer",
                      color: "#376fd0",
                      fontSize: 11,
                      fontWeight: 600,
                      transition: "background 0.15s",
                      "&:hover": { background: "#f3f6fb" },
                    }}
                  >
                    + New Item
                  </Box>
                )}
              </Box>
            </Collapse>
          </Box>
        );
      })}
      <RemovedList items={removedItems} allItems={items || []} onRestore={onRestoreToTopic} />
    </Box>
  );
}
