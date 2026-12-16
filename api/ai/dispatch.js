// api/ai/dispatch.js
//
// Single catch-all for every /api/ai/* route. Vercel counts one Serverless
// Function per file under api/, and the Hobby plan caps a deployment at 12.
// Adding api/content/clients.js (Studio proxy) made 13, so EVERY deployment
// from 2026-07-27 onward built fine and then died at "Deploying outputs..."
// with: "No more than 12 Serverless Functions can be added to a Deployment on
// the Hobby plan." Production froze on the Jul 27 build for a month.
//
// Collapsing generate/prepare/refine into this one dispatcher takes the count
// 13 -> 11, which restores deploys and leaves room for the next Studio route.
// Board Chat's /api/ai/chat route (chat) was added as a fourth handler here for
// the same reason: a new route is a new entry in ROUTES, not a new function file.
//
// The real handlers live in ./_handlers/. A directory whose name starts with
// "_" is NOT treated as a function by Vercel, so they add nothing to the count.
//
// URLs are unchanged — /api/ai/prepare, /api/ai/refine, /api/ai/generate (and
// the new /api/ai/chat and /api/ai/sync-board) all still resolve here and dispatch to the same code as before. No frontend
// change; src/lib/aiAgenda.js keeps calling the same paths.
//
// WHY A STATIC FILENAME + AN EXPLICIT REWRITE, NOT api/ai/[action].js:
// the dynamic-segment version deployed and showed up in the build output as
// `λ api/ai/[action]`, but Vercel never registered a route for it in this
// (non-Next.js) project — every /api/ai/* request fell through to the SPA
// catch-all in vercel.json and returned index.html with a 200. Statically
// named function files route reliably, so this file is static and
// vercel.json rewrites /api/ai/:action onto it (that rewrite MUST stay
// ordered before the /(.*) SPA catch-all, or the SPA swallows it again).

import chat, { makeChatHandler } from "./_handlers/chat.js";
import { AGENDA_CHAT_SYSTEM_PROMPT, AGENDA_CHAT_TOOLS } from "./_handlers/agendaChatTools.js";
import briefMeetings from "./_handlers/briefMeetings.js";
import fireflies from "./_handlers/fireflies.js";
import generate from "./_handlers/generate.js";
import prepare from "./_handlers/prepare.js";
import refine from "./_handlers/refine.js";
import syncBoard from "./_handlers/syncBoard.js";

// maxDuration must live on the function file itself, not the handlers. The
// three original handlers previously declared 300 and the longest (prepare)
// genuinely needs it; chat shares the same ceiling.
export const config = { maxDuration: 300 };

// Agenda Chat (agenda page) shares Board Chat's handler with its own prompt + tools.
const agendaChat = makeChatHandler({ system: AGENDA_CHAT_SYSTEM_PROMPT, tools: AGENDA_CHAT_TOOLS });

const ROUTES = { chat, fireflies, generate, prepare, refine, "sync-board": syncBoard, "agenda-chat": agendaChat, "brief-meetings": briefMeetings };

export default async function handler(req, res) {
  // Vercel populates req.query.action from the [action] path segment.
  const action = String(req.query?.action || "");
  const route = Object.prototype.hasOwnProperty.call(ROUTES, action) ? ROUTES[action] : null;
  if (!route) {
    return res.status(404).json({ error: `Unknown AI route: ${action || "(none)"}` });
  }
  // Each handler still does its own applyCors + requireAuth, exactly as when
  // it was its own function — nothing about the request contract changed.
  return route(req, res);
}
