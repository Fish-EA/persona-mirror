import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.mjs";

function makeDb() {
  const state = { admins: [], people: [], audits: [], writes: 0, rateCount: 0 };
  const db = {
    state,
    prepare(sql) {
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        async first() {
          if (sql.includes("SELECT 1 AS ok")) return { ok: 1 };
          if (sql.includes("SELECT id FROM admin_users WHERE role = 'owner'")) {
            return state.admins.find((row) => row.role === "owner" && row.is_active === 1) || null;
          }
          if (sql.includes("SELECT id, email, role, auth_provider, is_active FROM admin_users")) {
            return state.admins.find((row) => row.email.toLowerCase() === String(params[0]).toLowerCase()) || null;
          }
          if (sql.includes("INSERT INTO api_rate_limits")) {
            state.rateCount += 1;
            return { request_count: state.rateCount };
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM people")) return { results: [...state.people] };
          return { results: [] };
        },
        async run() {
          if (sql.startsWith("INSERT OR IGNORE INTO admin_users")) {
            if (!state.admins.some((row) => row.email.toLowerCase() === String(params[1]).toLowerCase())) {
              state.admins.push({
                id: params[0],
                email: params[1],
                role: "owner",
                auth_provider: "cloudflare_access",
                is_active: 1,
              });
            }
          } else if (sql.startsWith("UPDATE admin_users SET last_login_at")) {
            state.writes += 1;
          } else if (sql.startsWith("INSERT INTO people")) {
            state.people.push({
              id: params[0],
              display_name: params[1],
              notes: params[2],
              created_at: params[3],
              updated_at: params[4],
            });
          } else if (sql.startsWith("INSERT INTO audit_log")) {
            state.audits.push({ id: params[0], actor_id: params[1], action: "person.create", target_id: params[2] });
          }
          return { success: true };
        },
      };
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
  };
  return db;
}

const envFor = (DB) => ({
  DB,
  ADMIN_OWNER_EMAIL: "owner@example.com",
  ADMIN_EMAIL_ALLOWLIST: "owner@example.com",
});

const ownerContext = {
  access: { getIdentity: async () => ({ email: "owner@example.com" }) },
};

test("health endpoint is read-only and does not disclose storage credentials", async () => {
  const DB = makeDb();
  const response = await worker.fetch(
    new Request("https://dev.example.test/healthz"),
    { ...envFor(DB), STORAGE_PROVIDER: "tigris", STORAGE_BUCKET: "persona-mirror-dev",
      STORAGE_ACCESS_KEY_ID: "never-return-this", STORAGE_SECRET_ACCESS_KEY: "also-secret" },
    {},
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.database, "connected");
  assert.equal(body.objectStorage.configured, true);
  assert.ok(!JSON.stringify(body).includes("never-return-this"));
  assert.ok(!JSON.stringify(body).includes("also-secret"));
});

test("admin identity endpoint is closed without Cloudflare Access", async () => {
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/me"),
    envFor(makeDb()),
    {},
  );
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "cloudflare_access_required");
});

test("admin API requires explicit allowlist configuration", async () => {
  const DB = makeDb();
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/me"),
    { DB, ADMIN_OWNER_EMAIL: "owner@example.com" },
    ownerContext,
  );
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "admin_access_not_configured");
});

test("owner can bootstrap, list people, and create a person through protected API", async () => {
  const DB = makeDb();
  const env = envFor(DB);

  let response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/me"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).admin.role, "owner");

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people"),
    env,
    ownerContext,
  );
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).people, []);

  response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": "https://dev.example.test" },
      body: JSON.stringify({ displayName: "测试档案", notes: "只用于 API 测试" }),
    }),
    env,
    ownerContext,
  );
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.person.displayName, "测试档案");
  assert.equal(DB.state.people.length, 1);
  assert.equal(DB.state.audits.length, 1);
});

test("admin mutations reject cross-origin requests", async () => {
  const DB = makeDb();
  const response = await worker.fetch(
    new Request("https://dev.example.test/api/admin/people", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": "https://attacker.example" },
      body: JSON.stringify({ displayName: "不应创建" }),
    }),
    envFor(DB),
    ownerContext,
  );
  assert.equal(response.status, 403);
  assert.equal(DB.state.people.length, 0);
});

test("public AI, sharing, and storage APIs stay unavailable", async () => {
  const paths = ["/api/chat", "/api/share", "/api/storage/upload", "/api/storage/download"];
  for (const pathname of paths) {
    const response = await worker.fetch(
      new Request("https://dev.example.test" + pathname),
      envFor(makeDb()),
      ownerContext,
    );
    assert.equal(response.status, 404);
  }
});
