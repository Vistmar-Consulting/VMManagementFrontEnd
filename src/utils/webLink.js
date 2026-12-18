// True for an absolute http(s) URL — the only kind the Source link field
// stores, so the link can never run script (javascript:) when clicked.
export function isWebLink(value) {
  try {
    const url = new URL(String(value || "").trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
