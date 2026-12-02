// GET /api/call-status?id=<callId> — a call's status and result with the
// section's key (header x-section), only for calls made by that section's
// agents, and only the fields the page shows.
import { HUNAR_BASE, keyFor, sectionOf } from "./_keys.js";
import { UUID, bad, clientIp, limited, liveAgents, pickCall, tooMany } from "./_guard.js";

export default {
  async fetch(request) {
    if (request.method !== "GET") {
      return Response.json({ error: "Method not allowed" }, { status: 405 });
    }
    const section = sectionOf(request);
    const k = keyFor(section);
    if (k.error) return Response.json({ error: k.error }, { status: k.status });
    if (limited(`status:${clientIp(request)}`, 120, 60 * 1000)) return tooMany(); // 120 / min per IP
    const id = new URL(request.url).searchParams.get("id") || "";
    if (!UUID.test(id)) return bad("Missing or invalid id");
    try {
      const resp = await fetch(`${HUNAR_BASE}/calls/${encodeURIComponent(id)}/`, {
        headers: { "X-API-Key": k.key },
      });
      if (!resp.ok) return Response.json({ error: "Call not found" }, { status: resp.status === 404 ? 404 : 502 });
      const call = await resp.json();
      const agents = await liveAgents(section, k.key);
      if (!agents.has(String(call.agent_id || ""))) {
        return Response.json({ error: "Call not found" }, { status: 404 });  // not one of this demo's calls
      }
      return Response.json(pickCall(call), { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return Response.json({ error: "Could not reach Hunar. Try again." }, { status: 502 });
    }
  },
};
