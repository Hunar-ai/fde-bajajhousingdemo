// POST /api/calls — start a Hunar voice call with the section's key (header
// x-section), only for that section's agents and their own fields (checked in
// _guard.js); the raw request body is never forwarded.
import { HUNAR_BASE, keyFor, sectionOf } from "./_keys.js";
import { bad, callBody, clientIp, limited, liveAgents, tooMany } from "./_guard.js";

export default {
  async fetch(request) {
    if (request.method !== "POST") {
      return Response.json({ error: "Method not allowed" }, { status: 405 });
    }
    const section = sectionOf(request);
    const k = keyFor(section);
    if (k.error) return Response.json({ error: k.error }, { status: k.status });
    const ip = clientIp(request);
    if (limited(`call:${ip}`, 5, 10 * 60 * 1000)) return tooMany();      // 5 calls / 10 min per IP
    let input;
    try { input = await request.json(); } catch { return bad("Invalid JSON."); }
    try {
      const { body, error } = callBody(input, await liveAgents(section, k.key));
      if (error) return bad(error);
      if (limited(`num:${body.mobile_number}`, 3, 60 * 60 * 1000)) return tooMany(); // 3 calls / hour per number
      const resp = await fetch(`${HUNAR_BASE}/calls/`, {
        method: "POST",
        headers: { "X-API-Key": k.key, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return new Response(await resp.text(), {
        status: resp.status,
        headers: { "Content-Type": "application/json" },
      });
    } catch (err) {
      return Response.json({ error: "Could not reach Hunar. Try again." }, { status: 502 });
    }
  },
};
