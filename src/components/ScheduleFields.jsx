// src/components/ScheduleFields.jsx
//
// Date, time and duration inputs for the meeting dialogs. Each field is a
// summary row that expands in place (a month calendar, a grid of 15-minute
// start times, a row of length chips) instead of the MUI picker popovers,
// whose scrolling columns and year dropdowns made a date hard to pick.

import { useState } from "react";
import { Box, ButtonBase, Collapse, Typography } from "@mui/material";
import { DateCalendar } from "@mui/x-date-pickers/DateCalendar";
import { addMinutes, format, startOfDay } from "date-fns";
import { CalendarDays, ChevronDown, Clock, Timer } from "lucide-react";

import t from "../theme/tokens.js";

function SummaryRow({ icon: Icon, label, value, open, onToggle, disabled }) {
  return (
    <ButtonBase
      onClick={onToggle}
      disabled={disabled}
      aria-expanded={open}
      sx={{
        width: "100%",
        justifyContent: "flex-start",
        gap: 1.5,
        px: 1.75,
        py: 1.25,
        borderRadius: open ? "10px 10px 0 0" : "10px",
        border: `1px solid ${open ? t.copperLight : t.cream3}`,
        borderBottomColor: open ? t.cream3 : undefined,
        bgcolor: open ? t.cream : "#fff",
        textAlign: "left",
        transition: "background-color 120ms, border-color 120ms",
        "&:hover": { bgcolor: t.cream, borderColor: t.copperLight },
      }}
    >
      <Box
        sx={{
          width: 32, height: 32, borderRadius: "8px", flexShrink: 0,
          display: "grid", placeItems: "center",
          bgcolor: t.copperFaint, color: t.copper,
        }}
      >
        <Icon size={17} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: t.ink3 }}>
          {label}
        </Typography>
        <Typography sx={{ fontSize: 15, fontWeight: 600, color: t.ink }}>{value}</Typography>
      </Box>
      <Box sx={{ color: t.ink3, display: "flex", transition: "transform 160ms", transform: open ? "rotate(180deg)" : "none" }}>
        <ChevronDown size={18} />
      </Box>
    </ButtonBase>
  );
}

function Panel({ open, children }) {
  return (
    <Collapse in={open} timeout={180} unmountOnExit>
      <Box sx={{ border: `1px solid ${t.copperLight}`, borderTop: 0, borderRadius: "0 0 10px 10px", bgcolor: "#fff", p: 1.5 }}>
        {children}
      </Box>
    </Collapse>
  );
}

// A month calendar that opens under the summary row. Picking a day closes it.
export function ExpandingDateField({ label, value, onChange, disablePast = false }) {
  const [open, setOpen] = useState(false);
  const valid = value && !isNaN(value);
  return (
    <Box>
      <SummaryRow
        icon={CalendarDays}
        label={label}
        value={valid ? format(value, "EEEE, MMMM d, yyyy") : "Pick a date"}
        open={open}
        onToggle={() => setOpen((o) => !o)}
      />
      <Panel open={open}>
        <DateCalendar
          value={valid ? value : null}
          onChange={(d, state) => {
            if (!d) return;
            // Keep the time of day; only the date changes here.
            const next = new Date(d);
            if (valid) next.setHours(value.getHours(), value.getMinutes(), 0, 0);
            onChange(next);
            if (state !== "partial") setOpen(false);
          }}
          disablePast={disablePast}
          views={["day"]}
          showDaysOutsideCurrentMonth
          sx={{
            width: "100%",
            maxWidth: 360,
            mx: "auto",
            height: "auto",
            "& .MuiPickersCalendarHeader-label": { fontFamily: t.serif, fontSize: 17, fontWeight: 600, color: t.ink },
            "& .MuiDayCalendar-weekDayLabel": { color: t.ink3, fontWeight: 600 },
            "& .MuiPickersDay-root": { fontSize: 14, color: t.ink, fontWeight: 500 },
            "& .MuiPickersDay-dayOutsideMonth": { color: t.ink3, opacity: 0.5 },
            "& .MuiPickersDay-root.Mui-disabled:not(.Mui-selected)": { color: t.cream3 },
            "& .MuiPickersDay-today:not(.Mui-selected)": { borderColor: t.copper, color: t.copper },
            "& .MuiPickersDay-root:hover": { bgcolor: t.copperFaint },
            "& .MuiPickersDay-root.Mui-selected, & .MuiPickersDay-root.Mui-selected:hover, & .MuiPickersDay-root.Mui-selected:focus": {
              bgcolor: t.copper, color: "#fff",
            },
          }}
        />
      </Panel>
    </Box>
  );
}

const FIRST_HOUR = 7;
const LAST_HOUR = 18;

function hourLabel(h) {
  return format(new Date(2000, 0, 1, h), "h a");
}

// Start times in 15-minute steps, one row per hour (7 AM–6 PM, plus the
// current value's hour if it falls outside that range).
export function ExpandingTimeField({ label, value, onChange, endMinutes }) {
  const [open, setOpen] = useState(false);
  const valid = value && !isNaN(value);
  const hours = [];
  for (let h = FIRST_HOUR; h <= LAST_HOUR; h++) hours.push(h);
  if (valid && !hours.includes(value.getHours())) {
    hours.push(value.getHours());
    hours.sort((a, b) => a - b);
  }
  const summary = valid
    ? (endMinutes ? `${format(value, "h:mm a")} – ${format(addMinutes(value, endMinutes), "h:mm a")}` : format(value, "h:mm a"))
    : "Pick a time";

  return (
    <Box>
      <SummaryRow icon={Clock} label={label} value={summary} open={open} onToggle={() => setOpen((o) => !o)} />
      <Panel open={open}>
        <Box sx={{ display: "grid", gridTemplateColumns: "52px repeat(4, 1fr)", gap: 0.75, alignItems: "center" }}>
          {hours.map((h) => (
            <Box key={h} sx={{ display: "contents" }}>
              <Typography sx={{ fontSize: 12, fontWeight: 600, color: t.ink3, textAlign: "right", pr: 0.5 }}>
                {hourLabel(h)}
              </Typography>
              {[0, 15, 30, 45].map((m) => {
                const selected = valid && value.getHours() === h && value.getMinutes() === m;
                return (
                  <ButtonBase
                    key={m}
                    onClick={() => {
                      const next = valid ? new Date(value) : startOfDay(new Date());
                      next.setHours(h, m, 0, 0);
                      onChange(next);
                      setOpen(false);
                    }}
                    aria-pressed={selected}
                    sx={{
                      py: 0.6, borderRadius: "6px", fontSize: 13, fontWeight: selected ? 700 : 500,
                      color: selected ? "#fff" : t.ink2,
                      bgcolor: selected ? t.copper : t.cream,
                      "&:hover": { bgcolor: selected ? t.copper : t.copperFaint, color: selected ? "#fff" : t.copper },
                    }}
                  >
                    {format(new Date(2000, 0, 1, h, m), "h:mm")}
                  </ButtonBase>
                );
              })}
            </Box>
          ))}
        </Box>
      </Panel>
    </Box>
  );
}

const DURATIONS = [15, 30, 45, 60, 90, 120];

export function durationLabel(min) {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

// Meeting length as a row of chips. A length not in the list (e.g. 50 min
// from an Outlook-created invite) is shown as its own chip so it stays
// selectable.
export function DurationChips({ value, onChange }) {
  const options = DURATIONS.includes(value) ? DURATIONS : [...DURATIONS, value].sort((a, b) => a - b);
  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
        <Box sx={{ color: t.copper, display: "flex" }}><Timer size={15} /></Box>
        <Typography sx={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: t.ink3 }}>
          Length
        </Typography>
      </Box>
      <Box role="radiogroup" aria-label="Meeting length" sx={{ display: "flex", flexWrap: "wrap", gap: 0.75 }}>
        {options.map((min) => {
          const selected = min === value;
          return (
            <ButtonBase
              key={min}
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(min)}
              sx={{
                px: 1.5, py: 0.75, borderRadius: "999px", fontSize: 13, fontWeight: selected ? 700 : 500,
                border: `1px solid ${selected ? t.copper : t.cream3}`,
                color: selected ? "#fff" : t.ink2,
                bgcolor: selected ? t.copper : "#fff",
                transition: "background-color 120ms, border-color 120ms",
                "&:hover": { borderColor: t.copper, bgcolor: selected ? t.copper : t.copperFaint },
              }}
            >
              {durationLabel(min)}
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}

// A row of equal-width options, one selected (scope, repeat cadence).
export function SegmentedChoice({ label, value, onChange, options }) {
  return (
    <Box>
      <Typography sx={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: t.ink3, mb: 0.75 }}>
        {label}
      </Typography>
      <Box
        role="radiogroup"
        aria-label={label}
        sx={{ display: "flex", p: 0.5, gap: 0.5, borderRadius: "10px", bgcolor: t.cream2 }}
      >
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <ButtonBase
              key={o.value}
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(o.value)}
              sx={{
                flex: 1, flexDirection: "column", py: 0.9, px: 1, borderRadius: "7px",
                bgcolor: selected ? "#fff" : "transparent",
                boxShadow: selected ? "0 1px 3px rgba(26,26,46,0.12)" : "none",
                color: selected ? t.ink : t.ink3,
                transition: "background-color 120ms, box-shadow 120ms",
                "&:hover": { color: t.ink },
              }}
            >
              <Typography sx={{ fontSize: 13, fontWeight: selected ? 700 : 500, color: "inherit" }}>{o.label}</Typography>
              {o.hint && <Typography sx={{ fontSize: 11, color: selected ? t.copper : t.ink3 }}>{o.hint}</Typography>}
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}
