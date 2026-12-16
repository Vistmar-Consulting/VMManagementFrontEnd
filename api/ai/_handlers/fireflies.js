// POST /api/ai/fireflies  { operation, variables }
//
// Runs one of the app's fixed Fireflies reads with the server's key. The caller
// names an operation; it cannot send a query. Served by api/ai/dispatch.js so it
// uses no extra serverless function.
//
// Response: { data } exactly as Fireflies returns it, or { error }.

import { requireAuth } from "../../meetings/_lib/auth.js";
import { applyCors } from "../../meetings/_lib/cors.js";

const FIREFLIES_URL = "https://api.fireflies.ai/graphql";

const isCount = (min) => (v) => Number.isInteger(v) && v >= min;
const isId = (v) => typeof v === "string" && v.length > 0 && v.length <= 200;

// `optional` / `required`: the variables an operation accepts, with their check.
export const OPERATIONS = {
  meetingList: {
    optional: { limit: isCount(1), skip: isCount(0) },
    query: `
  query Transcripts($limit: Int, $skip: Int) {
    transcripts(limit: $limit, skip: $skip) {
      id title date duration
      participants
      meeting_attendees { email displayName }
    }
  }
`,
  },
  meetingDetail: {
    required: { transcriptId: isId },
    query: `
  query Transcript($transcriptId: String!) {
    transcript(id: $transcriptId) {
      id title date duration
      summary {
        overview short_overview bullet_gist
        action_items outline shorthand_bullet
        keywords topics_discussed
      }
    }
  }
`,
  },
  transcriptSentences: {
    required: { transcriptId: isId },
    query: `
  query TranscriptSentences($transcriptId: String!) {
    transcript(id: $transcriptId) {
      duration
      sentences {
        index
        speaker_name
        text
        start_time
        end_time
      }
      speakers {
        id
        name
      }
    }
  }
`,
  },
};

// Only the variables the operation declares; anything else is dropped.
function pickVariables({ required = {}, optional = {} }, input) {
  const given = input && typeof input === "object" ? input : {};
  const variables = {};
  for (const [name, valid] of Object.entries({ ...required, ...optional })) {
    const value = given[name];
    if (value == null && !(name in required)) continue;
    if (!valid(value)) return { invalid: name };
    variables[name] = value;
  }
  return { variables };
}

export async function callFireflies(key, query, variables) {
  const res = await fetch(FIREFLIES_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Fireflies API error: ${res.status} — ${body}`);
  }
  const json = await res.json();
  if (json.errors) throw new Error(json.errors[0].message);
  return json.data;
}

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!(await requireAuth(req, res))) return;

  const { operation, variables: input } = req.body || {};
  const op = typeof operation === "string" && Object.prototype.hasOwnProperty.call(OPERATIONS, operation)
    ? OPERATIONS[operation]
    : null;
  if (!op) return res.status(400).json({ error: "Unknown Fireflies operation" });

  const { variables, invalid } = pickVariables(op, input);
  if (invalid) return res.status(400).json({ error: `Invalid value for ${invalid}` });

  const key = process.env.FIREFLIES_API_KEY?.trim();
  if (!key) {
    console.error("POST /api/ai/fireflies: FIREFLIES_API_KEY is not set");
    return res.status(500).json({ error: "FIREFLIES_API_KEY is not set on the server" });
  }

  try {
    return res.status(200).json({ data: await callFireflies(key, op.query, variables) });
  } catch (err) {
    // Fireflies' own text is passed on, so make sure it cannot carry the key.
    const message = String(err?.message || "Fireflies request failed").split(key).join("[hidden]");
    console.error(`POST /api/ai/fireflies (${operation}):`, message);
    return res.status(502).json({ error: message });
  }
}
