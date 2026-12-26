import { authenticateAdmin } from "./auth/cloudflare-access.mjs";
import { getStorageStatus } from "./storage/provider.mjs";

const BASE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

function json(payload, status = 200, extraHeaders = {}) {
  const headers = new Headers(BASE_HEADERS);
  for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value);
  return new Response(JSON.stringify(payload), { status, headers });
}

function notFound() {
  return json({ ok: false, error: "not_found" }, 404);
}

async function consumeWriteLimit(DB, adminId) {
  const now = new Date().toISOString();
  const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const row = await DB.prepare(`
    INSERT INTO api_rate_limits (rate_key, window_started_at, request_count, updated_at)
    VALUES (?, ?, 1, ?)
    ON CONFLICT(rate_key) DO UPDATE SET
      request_count = CASE
        WHEN api_rate_limits.window_started_at <= ? THEN 1
        ELSE api_rate_limits.request_count + 1
      END,
      window_started_at = CASE
        WHEN api_rate_limits.window_started_at <= ? THEN excluded.window_started_at
        ELSE api_rate_limits.window_started_at
      END,
      updated_at = excluded.updated_at
    RETURNING request_count
  `).bind("admin-write:" + adminId, now, now, cutoff, cutoff).first();

  return Number(row?.request_count || 0) <= 40;
}

async function readJsonBody(request, maxBytes = 8192) {
  const contentType = request.headers.get("content-type") || "";
  if (!/^application\/json(?:\s*;|\s*$)/i.test(contentType)) {
    return { ok: false, status: 415, error: "application_json_required" };
  }

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, status: 413, error: "request_body_too_large" };
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    return { ok: false, status: 413, error: "request_body_too_large" };
  }

  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, status: 400, error: "invalid_json_object" };
    }
    return { ok: true, value };
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }
}

function isSameOriginMutation(request, url) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (origin && origin !== url.origin) return false;
  if (fetchSite === "cross-site") return false;
  return true;
}

async function handleAdmin(request, env, ctx, url) {
  // Cloudflare Access authentication and an application-level exact email
  // allowlist are both required. No management route is available by default.
  const auth = await authenticateAdmin(ctx, env);
  if (!auth.ok) {
    const status = auth.status === 503 ? 503 : auth.status;
    return json({ ok: false, error: auth.error }, status);
  }
  const admin = auth.admin;
  const path = url.pathname;

  if (path === "/api/admin/me" && request.method === "GET") {
    return json({ ok: true, admin });
  }

  if (path === "/api/admin/people" && request.method === "GET") {
    try {
      const result = await env.DB.prepare(
        "SELECT id, display_name, notes, created_at, updated_at FROM people WHERE archived_at IS NULL ORDER BY updated_at DESC LIMIT 100",
      ).all();
      return json({ ok: true, people: result.results || [] });
    } catch {
      return json({ ok: false, error: "database_unavailable" }, 503);
    }
  }

  if (path === "/api/admin/people" && request.method === "POST") {
    if (!isSameOriginMutation(request, url)) {
      return json({ ok: false, error: "cross_origin_request_blocked" }, 403);
    }

    const body = await readJsonBody(request);
    if (!body.ok) return json({ ok: false, error: body.error }, body.status);

    const displayName = typeof body.value.displayName === "string"
      ? body.value.displayName.trim()
      : "";
    const notes = typeof body.value.notes === "string" ? body.value.notes.trim() : "";

    if (!displayName || displayName.length > 80) {
      return json({ ok: false, error: "display_name_must_be_1_to_80_characters" }, 400);
    }
    if (notes.length > 1500) {
      return json({ ok: false, error: "notes_too_long" }, 400);
    }

    try {
      if (!await consumeWriteLimit(env.DB, admin.id)) {
        return json({ ok: false, error: "write_rate_limit_exceeded" }, 429);
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO people (id, display_name, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        ).bind(id, displayName, notes, now, now),
        env.DB.prepare(
          "INSERT INTO audit_log (id, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, 'person.create', 'person', ?, ?, ?)",
        ).bind(crypto.randomUUID(), admin.id, id, JSON.stringify({ displayNameLength: displayName.length }), now),
      ]);

      return json({
        ok: true,
        person: { id, displayName, notes, createdAt: now, updatedAt: now },
      }, 201);
    } catch {
      return json({ ok: false, error: "database_write_failed" }, 503);
    }
  }

  return notFound();
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/healthz" && request.method === "GET") {
      try {
        if (!env.DB) return json({ ok: false, database: "not_bound" }, 503);
        await env.DB.prepare("SELECT 1 AS ok").first();
        return json({
          ok: true,
          service: "persona-mirror-dev",
          database: "connected",
          objectStorage: getStorageStatus(env),
          adminApi: env.ADMIN_OWNER_EMAIL && env.ADMIN_EMAIL_ALLOWLIST
            ? "cloudflare_access_and_email_allowlist_required"
            : "disabled_until_admin_allowlist_is_configured",
        });
      } catch {
        return json({ ok: false, database: "unavailable" }, 503);
      }
    }

    if (url.pathname === "/api/admin" || url.pathname.startsWith("/api/admin/")) {
      if (request.method !== "GET" && request.method !== "POST") {
        return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
      }
      return handleAdmin(request, env, ctx, url);
    }

    // All public sharing, AI, and object-storage routes remain disabled.
    return notFound();
  },
};
