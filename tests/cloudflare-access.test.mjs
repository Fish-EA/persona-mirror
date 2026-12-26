import test from "node:test";
import assert from "node:assert/strict";
import { authenticateAdmin, getAdminEmailConfiguration } from "../src/auth/cloudflare-access.mjs";

function makeDb(initialRows = []) {
  const rows = [...initialRows];
  const db = {
    rows,
    prepare(sql) {
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        async first() {
          if (sql.includes("role = 'owner'")) {
            return rows.find((row) => row.role === "owner" && row.is_active === 1) || null;
          }
          if (sql.includes("WHERE email =")) {
            return rows.find((row) => row.email.toLowerCase() === String(params[0]).toLowerCase()) || null;
          }
          return null;
        },
        async run() {
          if (sql.startsWith("INSERT OR IGNORE INTO admin_users")) {
            const [, email, ,] = params;
            if (!rows.some((row) => row.email.toLowerCase() === email.toLowerCase())) {
              rows.push({
                id: params[0],
                email,
                role: "owner",
                auth_provider: "cloudflare_access",
                is_active: 1,
              });
            }
            return { success: true };
          }
          if (sql.startsWith("UPDATE admin_users SET last_login_at")) {
            return { success: true };
          }
          return { success: true };
        },
      };
    },
  };
  return db;
}

const accessContext = (email) => ({
  access: { getIdentity: async () => ({ email }) },
});
const envFor = (DB) => ({
  DB,
  ADMIN_OWNER_EMAIL: "owner@example.com",
  ADMIN_EMAIL_ALLOWLIST: "owner@example.com, editor@example.com",
});

test("admin email configuration requires an explicit owner", () => {
  assert.equal(getAdminEmailConfiguration({ ADMIN_EMAIL_ALLOWLIST: "owner@example.com" }).configured, false);
  const config = getAdminEmailConfiguration({
    ADMIN_OWNER_EMAIL: "Owner@Example.com",
    ADMIN_EMAIL_ALLOWLIST: "owner@example.com, editor@example.com",
  });
  assert.equal(config.configured, true);
  assert.ok(config.allowlist.has("owner@example.com"));
});

test("admin routes reject requests without Cloudflare Access identity", async () => {
  const result = await authenticateAdmin({}, envFor(makeDb()));
  assert.deepEqual(result, { ok: false, status: 401, error: "cloudflare_access_required" });
});

test("admin APIs remain closed until email allowlist and owner are configured", async () => {
  const result = await authenticateAdmin(accessContext("owner@example.com"), {
    DB: makeDb(),
    ADMIN_EMAIL_ALLOWLIST: "owner@example.com",
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
  assert.equal(result.error, "admin_access_not_configured");
});

test("the configured owner is bootstrapped once through Cloudflare Access", async () => {
  const DB = makeDb();
  const result = await authenticateAdmin(accessContext("OWNER@example.com"), envFor(DB));
  assert.equal(result.ok, true);
  assert.equal(result.admin.email, "owner@example.com");
  assert.equal(result.admin.role, "owner");
  assert.equal(DB.rows.length, 1);
});

test("a different allowlisted email cannot self-promote to owner", async () => {
  const DB = makeDb();
  const result = await authenticateAdmin(accessContext("editor@example.com"), envFor(DB));
  assert.equal(result.ok, false);
  assert.equal(result.status, 403);
  assert.equal(result.error, "admin_not_provisioned");
  assert.equal(DB.rows.length, 0);
});

test("disabled or non-allowlisted administrators are rejected", async () => {
  const DB = makeDb([{
    id: "admin-1",
    email: "owner@example.com",
    role: "owner",
    auth_provider: "cloudflare_access",
    is_active: 0,
  }]);
  const result = await authenticateAdmin(accessContext("owner@example.com"), envFor(DB));
  assert.equal(result.ok, false);
  assert.equal(result.error, "admin_not_provisioned");

  const other = await authenticateAdmin(accessContext("intruder@example.com"), envFor(makeDb()));
  assert.equal(other.ok, false);
  assert.equal(other.status, 403);
});
