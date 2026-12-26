import { getStorageStatus } from "./storage/provider.mjs";

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // This is the only implemented endpoint in the first deployment.
    // It reports service status only and never returns account or personal data.
    if (url.pathname === "/healthz" && request.method === "GET") {
      try {
        if (!env.DB) return json({ ok: false, database: "not_bound" }, 503);
        await env.DB.prepare("SELECT 1 AS ok").first();
        return json({
          ok: true,
          service: "persona-mirror-dev",
          database: "connected",
          objectStorage: getStorageStatus(env),
          privateApi: "not_enabled_until_authentication_is_configured",
        });
      } catch {
        return json({ ok: false, database: "unavailable" }, 503);
      }
    }

    // All other routes remain unavailable until authentication and authorization are complete.
    return json({ ok: false, error: "not_found" }, 404);
  },
};
