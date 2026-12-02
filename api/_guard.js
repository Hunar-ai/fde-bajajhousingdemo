// Server-side checks for the public demo API (files starting with "_" are
// not routes on Vercel). The page has no real login, so the server decides
// what may be sent to Hunar with a section's API key:
//   * only that section's live agents -- the same list /api/agents shows on
//     the page (every non-archived agent on the key) -- and, per agent, only
//     the custom variables that agent declares,
//   * only the fields the page sends, each checked and rebuilt from scratch;
//     the raw request body is never forwarded,
//   * a per-IP (and per-number) rate limit, so the keys can't be used to
//     dial at scale. The limit lives in each function instance's memory:
//     enough to stop scripted abuse of a demo, not a hard global quota.
import { HUNAR_BASE } from "./_keys.js";

const hits = new Map(); // bucket -> [timestamps]

export function clientIp(request) {
  const fwd = request.headers.get("x-forwarded-for") || "";
  return fwd.split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
}

// true when `key` has made `max` requests within `windowMs`
export function limited(key, max, windowMs) {
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) { hits.set(key, recent); return true; }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return false;
}

export const tooMany = () =>
  Response.json({ error: "Too many requests. Please wait a few minutes and try again." }, { status: 429 });
export const bad = (error) => Response.json({ error }, { status: 400 });

// ---- the section's agents (cached briefly; this is what the page lists) ----
const cache = new Map(); // section -> { at, agents: Map(id -> Set(variable names)) }

export async function liveAgents(section, key) {
  const hit = cache.get(section);
  if (hit && Date.now() - hit.at < 60 * 1000) return hit.agents;
  const agents = new Map();
  for (let page = 1; page <= 10; page++) {
    const resp = await fetch(`${HUNAR_BASE}/agents/?page_size=200&page=${page}`, { headers: { "X-API-Key": key } });
    if (!resp.ok) throw new Error(`Hunar agents ${resp.status}`);
    const data = await resp.json();
    for (const a of data.results || []) {
      if (a.status === "ARCHIVED") continue;
      agents.set(String(a.id), new Set((a.custom_variables || []).map(String)));
    }
    if (!data.next) break;
  }
  cache.set(section, { at: Date.now(), agents });
  return agents;
}

const NAME = /^[\p{L}\p{M} .'-]{1,60}$/u;
const MOBILE = /^(\d{10}|\+\d{8,15})$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The one call body this page may send, rebuilt field by field.
export function callBody(input, agents) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "Invalid request." };
  const allowed = new Set(["agent_id", "callee_name", "mobile_number", "custom_data"]);
  if (Object.keys(input).some((k) => !allowed.has(k))) return { error: "Unexpected field in request." };
  const agent = String(input.agent_id || "");
  const vars = agents.get(agent);
  if (!vars) return { error: "Unknown agent." };
  const name = String(input.callee_name || "").trim();
  if (!NAME.test(name)) return { error: "Enter a valid first name." };
  const mobile = String(input.mobile_number || "").trim();
  if (!MOBILE.test(mobile)) return { error: "Enter a valid mobile number." };
  const body = { agent_id: agent, callee_name: name, mobile_number: mobile };
  const cd = input.custom_data;
  if (cd !== undefined) {
    if (!cd || typeof cd !== "object" || Array.isArray(cd)) return { error: "Invalid call details." };
    const out = {};
    for (const [k, v] of Object.entries(cd)) {
      if (!vars.has(k)) return { error: `"${k}" is not a field of this agent.` };
      const s = String(v ?? "").trim();
      if (s.length > 500) return { error: `"${k}" is too long.` };
      if (s) out[k] = s;
    }
    if (Object.keys(out).length) body.custom_data = out;
  }
  return { body };
}

// What the page needs from a call record -- nothing else is passed back.
const CALL_FIELDS = ["id", "status", "lifecycle_status", "engagement_status", "started_at", "ended_at",
  "duration_seconds", "user_speech_duration", "answered_by", "call_ended_by", "language",
  "recording_url", "result", "callee_name", "mobile_number"];
export const pickCall = (c) => Object.fromEntries(CALL_FIELDS.filter((k) => k in c).map((k) => [k, c[k]]));
