// Requested by, Follow-up owner and Source link for one item, shown at the
// top of the Notes modal. Both people fields hold a person id as assigneeIds
// do (lib/people.js): the uid of anyone who has signed in, else their
// lowercased email. Each change saves at once through updateItem; a save
// that fails is shown here and the field goes back to the stored value.
import { useEffect, useState } from "react";
import { Alert, Autocomplete, IconButton, Stack, TextField, Tooltip } from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";

import { updateItem } from "../lib/itemWrites.js";
import { EMPTY_PEOPLE, personName } from "../lib/people.js";
import { isWebLink } from "../utils/webLink.js";

function PersonField({ label, value, choices, people, onChange }) {
  // A saved id that is no longer offered (a contact removed from the
  // directory) still shows, by name if known, else as the stored id.
  const current = value ? (people.byId[value] || { id: value, displayName: value }) : null;
  const options = current && !choices.some((p) => p.id === current.id) ? [current, ...choices] : choices;
  return (
    <Autocomplete
      size="small"
      sx={{ flex: 1, minWidth: 0 }}
      options={options}
      value={current}
      getOptionLabel={(p) => personName(p)}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      onChange={(_e, p) => onChange(p ? p.id : null)}
      renderInput={(params) => <TextField {...params} label={label} />}
    />
  );
}

export default function ItemDetailsFields({ item, people = EMPTY_PEOPLE }) {
  const [link, setLink] = useState(item.sourceLink || "");
  const [saveError, setSaveError] = useState(null);
  useEffect(() => setLink(item.sourceLink || ""), [item.id, item.sourceLink]);
  useEffect(() => setSaveError(null), [item.id]);

  const choices = people.choicesFor(item.organizationId);
  const save = async (patch) => {
    setSaveError(null);
    try {
      await updateItem(item.id, patch);
    } catch (err) {
      setSaveError(`Not saved: ${err?.message || "the change was refused"}`);
      if ("sourceLink" in patch) setLink(item.sourceLink || "");
    }
  };
  const trimmed = link.trim();
  const linkError = trimmed !== "" && !isWebLink(trimmed);

  const saveLink = () => {
    if (linkError || trimmed === (item.sourceLink || "")) return;
    save({ sourceLink: trimmed || null });
  };

  return (
    <Stack spacing={1.5} sx={{ px: 3, pt: 2, pb: 2, borderBottom: 1, borderColor: "divider" }}>
      <Stack direction="row" spacing={1.5}>
        <PersonField
          label="Requested by"
          value={item.requestedBy || null}
          choices={choices}
          people={people}
          onChange={(id) => save({ requestedBy: id })}
        />
        <PersonField
          label="Follow-up owner"
          value={item.followUpOwnerId || null}
          choices={choices}
          people={people}
          onChange={(id) => save({ followUpOwnerId: id })}
        />
      </Stack>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        <TextField
          size="small"
          fullWidth
          label="Source link"
          placeholder="https://… (meeting, email or document this came from)"
          value={link}
          error={linkError}
          helperText={linkError ? "A web link starting with http:// or https://" : " "}
          onChange={(e) => setLink(e.target.value)}
          onBlur={saveLink}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveLink(); } }}
        />
        {item.sourceLink && isWebLink(item.sourceLink) && (
          <Tooltip title="Open source link">
            <IconButton
              size="small"
              sx={{ mt: 0.5 }}
              component="a"
              href={item.sourceLink}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open source link"
            >
              <OpenInNewIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      </Stack>
      {saveError && <Alert severity="error" onClose={() => setSaveError(null)}>{saveError}</Alert>}
    </Stack>
  );
}
