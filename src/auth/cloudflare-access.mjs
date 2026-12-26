/**
 * Admin authentication for the Cloudflare Worker.
 *
 * Cloudflare Access performs the interactive sign-in and supplies ctx.access.
 * The Worker only trusts that runtime-provided identity object; it does not
 * trust caller-supplied email headers or an unverified JWT payload.
 *
 * ADMIN_OWNER_EMAIL bootstraps the single initial owner on the first
 * authenticated request. ADMIN_EMAIL_ALLOWLIST is an additional exact-match
 * allowlist. Both must be configured before any admin API is usable.
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeAdminEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function getAdminEmailConfiguration(env = {}) {
  const ownerEmail = normalizeAdminEmail(env.ADMIN_OWNER_EMAIL);
  const allowlist = new Set(
    String(env.ADMIN_EMAIL_ALLOWLIST || "")
      .split(/[\s,;]+/)
      .map(normalizeAdminEmail)
      .filter((email) => EMAIL_RE.test(email)),
  );
  if (EMAIL_RE.test(ownerEmail)) allowlist.add(ownerEmail);

  return {
    configured: EMAIL_RE.test(ownerEmail) && allowlist.has(ownerEmail),
    ownerEmail,
    allowlist,
  };
}

function adminRow(row) {
  if (!row || row.is_active !== 1) return null;
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    authProvider: row.auth_provider,
  };
}

export async function authenticateAdmin(ctx, env = {}) {
  if (!env.DB) {
    return { ok: false, status: 503, error: "database_unavailable" };
  }

  const config = getAdminEmailConfiguration(env);
  if (!config.configured) {
    return { ok: false, status: 503, error: "admin_access_not_configured" };
  }

  if (!ctx?.access || typeof ctx.access.getIdentity !== "function") {
    return { ok: false, status: 401, error: "cloudflare_access_required" };
  }

  let identity;
  try {
    identity = await ctx.access.getIdentity();
  } catch {
    return { ok: false, status: 401, error: "cloudflare_access_identity_unavailable" };
  }

  const email = normalizeAdminEmail(identity?.email);
  if (!EMAIL_RE.test(email) || !config.allowlist.has(email)) {
    return { ok: false, status: 403, error: "admin_email_not_allowed" };
  }

  let row = await env.DB.prepare(
    "SELECT id, email, role, auth_provider, is_active FROM admin_users WHERE email = ? COLLATE NOCASE LIMIT 1",
  ).bind(email).first();

  if (!row && email === config.ownerEmail) {
    // Bootstrap is deliberately limited to the configured owner and only
    // while no active owner exists. Access policy must also be restricted.
    const activeOwner = await env.DB.prepare(
      "SELECT id FROM admin_users WHERE role = 'owner' AND is_active = 1 LIMIT 1",
    ).first();

    if (!activeOwner) {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      await env.DB.prepare(
        "INSERT OR IGNORE INTO admin_users (id, email, password_hash, role, is_active, auth_provider, last_login_at) VALUES (?, ?, 'cloudflare_access_only:v1', 'owner', 1, 'cloudflare_access', ?)",
      ).bind(id, email, now).run();

      row = await env.DB.prepare(
        "SELECT id, email, role, auth_provider, is_active FROM admin_users WHERE email = ? COLLATE NOCASE LIMIT 1",
      ).bind(email).first();
    }
  }

  const admin = adminRow(row);
  if (!admin) {
    return { ok: false, status: 403, error: "admin_not_provisioned" };
  }

  await env.DB.prepare(
    "UPDATE admin_users SET last_login_at = ? WHERE id = ? AND is_active = 1",
  ).bind(new Date().toISOString(), admin.id).run();

  return { ok: true, admin };
}
