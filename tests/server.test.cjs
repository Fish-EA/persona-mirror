"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}

function startMockUpstream() {
  const records = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch (e) { body = null; }
      records.push({ method: req.method, url: req.url, headers: req.headers, body });
      const send = (status, obj) => {
        const buf = Buffer.from(JSON.stringify(obj), "utf8");
        res.writeHead(status, { "Content-Type": "application/json", "Content-Length": buf.length });
        res.end(buf);
      };
      if (req.method !== "POST") return send(405, { error: { message: "method" } });

      if (req.url.endsWith("/chat/completions")) {
        if (!req.headers.authorization) return send(401, { error: { message: "missing bearer token" } });
        if (body && body.model === "bad-model") return send(401, { error: { message: "invalid api key for bad-model" } });
        if (body && body.model === "compat-model" && ("temperature" in body || "max_tokens" in body)) {
          return send(400, { error: { message: "Unsupported parameter: 'temperature' is not supported with this model.", type: "invalid_request_error" } });
        }
        return send(200, {
          id: "mock",
          choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({ mock: "openai", model: body.model, echo: body.messages && body.messages[1] ? body.messages[1].content.slice(0, 40) : "" }) } }],
        });
      }

      if (req.url.endsWith("/v1/messages")) {
        if (req.headers["x-api-key"] !== "ak-test") return send(401, { error: { message: "bad anthropic key" } });
        return send(200, { id: "mock", type: "message", role: "assistant", content: [{ type: "thinking", thinking: "hidden" }, { type: "text", text: "ANTHROPIC_OK" }] });
      }

      if (req.url.includes(":generateContent")) {
        if (req.headers["x-goog-api-key"] !== "gk-test") return send(401, { error: { message: "bad gemini key" } });
        return send(200, { candidates: [{ content: { role: "model", parts: [{ text: "GEMINI_" }, { text: "OK" }] } }] });
      }

      return send(404, { error: { message: "unknown mock route " + req.url } });
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, url: "http://127.0.0.1:" + server.address().port, records }));
  });
}

async function startApp(env) {
  const port = await getFreePort();
  const childEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith("SOULPRINT_") && k !== "PORT" && k !== "HOST") childEnv[k] = v;
  }
  Object.assign(childEnv, env || {}, { PORT: String(port), HOST: "127.0.0.1", NO_OPEN: "1" });
  const child = spawn(process.execPath, ["server.mjs", "--no-open"], {
    cwd: ROOT,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => { log += d.toString(); });
  child.stderr.on("data", (d) => { log += d.toString(); });
  const url = "http://127.0.0.1:" + port;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error("server exited early: " + log);
    try {
      const r = await fetch(url + "/api/health");
      if (r.ok) return { url, child, getLog: () => log };
    } catch (e) { /* not up yet */ }
    await sleep(80);
  }
  child.kill();
  throw new Error("server did not start: " + log);
}

async function postChat(appUrl, payload) {
  const res = await fetch(appUrl + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  return { status: res.status, json };
}

test("proxy server: static hosting, three provider formats, compat retry, errors", async (t) => {
  const upstream = await startMockUpstream();
  const app = await startApp({});
  t.after(async () => {
    app.child.kill();
    await new Promise((r) => app.child.once("exit", r));
    await new Promise((r) => upstream.server.close(r));
  });

  // static + health
  const html = await (await fetch(app.url + "/")).text();
  assert.ok(html.includes("人格拓印机"));
  assert.ok(html.includes("./engine.js"));
  const qbank = await (await fetch(app.url + "/questions.js")).text();
  assert.ok(qbank.includes("SOULPRINT question bank"));
  assert.ok((await (await fetch(app.url + "/voice-studio.js")).text()).includes("TARGET_SAMPLE_RATE"));
  assert.ok((await (await fetch(app.url + "/zip.js")).text()).includes("makeZip"));
  const health = await (await fetch(app.url + "/api/health")).json();
  assert.deepEqual({ ok: health.ok, app: health.app, proxy: health.proxy }, { ok: true, app: "soulprint", proxy: true });
  assert.equal(health.managedAI.enabled, false);
  assert.equal((await fetch(app.url + "/server.mjs")).status, 404);
  assert.equal((await fetch(app.url + "/..%2fserver.mjs")).status, 404);

  const messages = [{ role: "system", content: "SYS" }, { role: "user", content: "请回复测试内容" }];
  const openAiConfig = { format: "openai", baseUrl: upstream.url + "/v1", model: "mock-model", apiKey: "sk-test-secret" };

  // OpenAI-compatible
  let r = await postChat(app.url, { config: openAiConfig, messages, options: { temperature: 0.7, maxOutputTokens: 1200 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  let parsed = JSON.parse(r.json.text);
  assert.equal(parsed.mock, "openai");
  assert.equal(parsed.model, "mock-model");
  let rec = upstream.records.at(-1);
  assert.equal(rec.url, "/v1/chat/completions");
  assert.equal(rec.headers.authorization, "Bearer sk-test-secret");
  assert.equal(rec.body.temperature, 0.7);
  assert.equal(rec.body.max_tokens, 1200);
  assert.equal(rec.body.messages[0].content, "SYS");

  // compat retry strips temperature / max_tokens after an "unsupported parameter" error
  const before = upstream.records.length;
  r = await postChat(app.url, { config: Object.assign({}, openAiConfig, { model: "compat-model" }), messages, options: { temperature: 0.7, maxOutputTokens: 900 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  const attempts = upstream.records.slice(before);
  assert.equal(attempts.length, 2);
  assert.equal("temperature" in attempts[0].body, true);
  assert.equal("temperature" in attempts[1].body, false);
  assert.equal("max_tokens" in attempts[1].body, false);
  assert.equal(JSON.parse(r.json.text).model, "compat-model");

  // upstream error propagation
  r = await postChat(app.url, { config: Object.assign({}, openAiConfig, { model: "bad-model" }), messages });
  assert.equal(r.status, 502);
  assert.equal(r.json.ok, false);
  assert.match(r.json.error.message, /HTTP 401/);
  assert.match(r.json.error.message, /invalid api key for bad-model/);

  // Anthropic native format
  r = await postChat(app.url, { config: { format: "anthropic", baseUrl: upstream.url, model: "claude-test", apiKey: "ak-test" }, messages, options: { temperature: 0.5, maxOutputTokens: 800 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.text, "ANTHROPIC_OK");
  rec = upstream.records.at(-1);
  assert.equal(rec.url, "/v1/messages");
  assert.equal(rec.headers["x-api-key"], "ak-test");
  assert.equal(rec.headers["anthropic-version"], "2023-06-01");
  assert.equal(rec.body.system, "SYS");
  assert.equal(rec.body.max_tokens, 800);
  assert.deepEqual(rec.body.messages, [{ role: "user", content: "请回复测试内容" }]);

  // Gemini native format
  r = await postChat(app.url, { config: { format: "gemini", baseUrl: upstream.url, model: "gemini-test", apiKey: "gk-test" }, messages, options: { temperature: 0.6, maxOutputTokens: 700 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.text, "GEMINI_OK");
  rec = upstream.records.at(-1);
  assert.equal(rec.url, "/v1beta/models/gemini-test:generateContent");
  assert.equal(rec.headers["x-goog-api-key"], "gk-test");
  assert.equal(rec.body.systemInstruction.parts[0].text, "SYS");
  assert.equal(rec.body.generationConfig.maxOutputTokens, 700);

  // malformed requests
  r = await postChat(app.url, { config: openAiConfig, messages: [] });
  assert.equal(r.status, 400);
  assert.equal(r.json.ok, false);
  r = await postChat(app.url, { config: { format: "openai", baseUrl: upstream.url + "/v1", model: "m" }, messages: "no" });
  assert.equal(r.status, 400);

  // key never appears in server logs
  assert.ok(!app.getLog().includes("sk-test-secret"));
  assert.ok(!app.getLog().includes("ak-test"));
  assert.ok(!app.getLog().includes("gk-test"));
});

test("managed engine: server-side env key overrides client config and stays hidden", async (t) => {
  const upstream = await startMockUpstream();
  const app = await startApp({
    SOULPRINT_FORMAT: "openai",
    SOULPRINT_BASE_URL: upstream.url + "/v1",
    SOULPRINT_MODEL: "managed-model",
    SOULPRINT_API_KEY: "server-secret-key",
    SOULPRINT_TEMPERATURE: "0.3",
    SOULPRINT_MAX_TOKENS: "1234",
  });
  t.after(async () => {
    app.child.kill();
    await new Promise((r) => app.child.once("exit", r));
    await new Promise((r) => upstream.server.close(r));
  });

  const health = await (await fetch(app.url + "/api/health")).json();
  assert.equal(health.managedAI.enabled, true);
  assert.equal(health.managedAI.model, "managed-model");
  assert.ok(!JSON.stringify(health).includes("server-secret-key"));

  const r = await postChat(app.url, {
    config: { format: "openai", baseUrl: "http://127.0.0.1:1/v1", model: "attacker-model", apiKey: "attacker-key" },
    messages: [{ role: "user", content: "hello" }],
    options: { temperature: 1.9, maxOutputTokens: 9999 },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(JSON.parse(r.json.text).model, "managed-model");
  const rec = upstream.records.at(-1);
  assert.equal(rec.headers.authorization, "Bearer server-secret-key");
  assert.equal(rec.body.model, "managed-model");
  assert.equal(rec.body.temperature, 0.3);
  assert.equal(rec.body.max_tokens, 1234);
  assert.ok(!app.getLog().includes("server-secret-key"));
});
