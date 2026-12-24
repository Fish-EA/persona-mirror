#!/usr/bin/env node
/*
 * SOULPRINT · 人格拓印机 — zero-dependency local server.
 *
 *   node server.mjs                 → http://127.0.0.1:8787
 *   HOST=0.0.0.0 node server.mjs    → also reachable on your LAN
 *
 * Optional managed-engine env (keeps the key on the server; respondents never see it):
 *   SOULPRINT_FORMAT=openai|anthropic|gemini
 *   SOULPRINT_BASE_URL=https://api.deepseek.com/v1
 *   SOULPRINT_MODEL=deepseek-chat
 *   SOULPRINT_API_KEY=sk-...
 *   SOULPRINT_TEMPERATURE=0.7  SOULPRINT_MAX_TOKENS=6144  SOULPRINT_TIMEOUT_MS=180000
 */
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";

const require = createRequire(import.meta.url);
const engine = require("./public/engine.js");
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY = 2 * 1024 * 1024;
const DEFAULT_PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || "127.0.0.1";
const TIMEOUT_MS = Number(process.env.SOULPRINT_TIMEOUT_MS) || 180000;

const STATIC_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/questions.js": ["questions.js", "text/javascript; charset=utf-8"],
  "/engine.js": ["engine.js", "text/javascript; charset=utf-8"],
  "/voice-studio.js": ["voice-studio.js", "text/javascript; charset=utf-8"],
  "/zip.js": ["zip.js", "text/javascript; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/favicon.svg": ["favicon.svg", "image/svg+xml"],
};

function cleanString(v) {
  return typeof v === "string" ? v.trim() : "";
}

function managedEngine() {
  const format = cleanString(process.env.SOULPRINT_FORMAT) || "openai";
  const baseUrl = cleanString(process.env.SOULPRINT_BASE_URL);
  const model = cleanString(process.env.SOULPRINT_MODEL);
  const apiKey = cleanString(process.env.SOULPRINT_API_KEY);
  if (!baseUrl || !model || !engine.FORMATS.includes(format)) return null;
  if (!apiKey && !engine.isLocalEndpoint(baseUrl)) return null;
  const temperature = Number(process.env.SOULPRINT_TEMPERATURE);
  const maxOutputTokens = Number(process.env.SOULPRINT_MAX_TOKENS);
  return {
    format, baseUrl, model, apiKey,
    temperature: process.env.SOULPRINT_TEMPERATURE !== undefined && Number.isFinite(temperature)
      ? Math.min(2, Math.max(0, temperature)) : undefined,
    maxOutputTokens: process.env.SOULPRINT_MAX_TOKENS !== undefined && Number.isFinite(maxOutputTokens) && maxOutputTokens > 0
      ? Math.min(32768, Math.floor(maxOutputTokens)) : undefined,
  };
}

const MANAGED = managedEngine();

function sendJson(res, status, payload, extraHeaders) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(status, Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  }, extraHeaders || {}));
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    req.on("data", (chunk) => {
      length += chunk.length;
      if (length > MAX_BODY) {
        const err = new Error("请求体过大");
        err.statusCode = 413;
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sanitizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 20) {
    throw Object.assign(new Error("messages 必须是非空数组（最多 20 条）"), { statusCode: 400 });
  }
  return messages.map((m) => {
    if (!m || !["system", "user", "assistant"].includes(m.role) || typeof m.content !== "string") {
      throw Object.assign(new Error("messages 格式不正确"), { statusCode: 400 });
    }
    return { role: m.role, content: m.content.slice(0, 120000) };
  });
}

function sanitizeOptions(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  let temperature;
  if (typeof o.temperature === "number" && Number.isFinite(o.temperature)) {
    temperature = Math.min(2, Math.max(0, o.temperature));
  }
  let maxOutputTokens;
  if (typeof o.maxOutputTokens === "number" && Number.isFinite(o.maxOutputTokens)) {
    maxOutputTokens = Math.min(32768, Math.max(1, Math.floor(o.maxOutputTokens)));
  }
  return { temperature, maxOutputTokens, compat: !!o.compat };
}

async function callUpstream(config, messages, options) {
  const built = engine.buildProviderRequest(config.format, config, messages, options);
  let response;
  try {
    response = await fetch(built.url, {
      method: "POST",
      headers: built.headers,
      body: JSON.stringify(built.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "follow",
    });
  } catch (err) {
    if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
      return { ok: false, error: `AI 服务响应超时（${Math.round(TIMEOUT_MS / 1000)} 秒）。请稍后重试，或换一个更快的模型。`, status: 0 };
    }
    const cause = err && err.cause && (err.cause.code || err.cause.message) ? `（${err.cause.code || err.cause.message}）` : "";
    return { ok: false, error: `无法连接 AI 服务${cause}。请检查 Base URL、网络或代理设置。`, status: 0 };
  }

  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch (e) { data = raw; }

  if (!response.ok) {
    const message = engine.extractProviderError(config.format, data, response.status);
    if (!options.compat && engine.isUnsupportedParamError(message)) {
      return callUpstream(config, messages, Object.assign({}, options, { compat: true }));
    }
    return { ok: false, error: `AI 服务返回 HTTP ${response.status}：${message}`, status: response.status };
  }

  const text = engine.extractProviderText(config.format, data);
  if (!text || !text.trim()) {
    const message = engine.extractProviderError(config.format, data, response.status);
    return { ok: false, error: `AI 服务没有返回文本内容：${message}`, status: response.status };
  }
  return { ok: true, text };
}

async function handleChat(req, res) {
  let payload;
  try {
    const raw = await readBody(req);
    payload = JSON.parse(raw);
  } catch (err) {
    const code = err.statusCode || 400;
    sendJson(res, code, { ok: false, error: { message: err.statusCode ? err.message : "请求不是合法 JSON" } });
    return;
  }
  if (!payload || typeof payload !== "object") {
    sendJson(res, 400, { ok: false, error: { message: "请求格式不正确" } });
    return;
  }

  let messages;
  try {
    messages = sanitizeMessages(payload.messages);
  } catch (err) {
    sendJson(res, 400, { ok: false, error: { message: err.message } });
    return;
  }

  let config;
  if (MANAGED) {
    config = MANAGED;
  } else {
    const c = payload.config && typeof payload.config === "object" ? payload.config : {};
    config = {
      format: cleanString(c.format) || "openai",
      baseUrl: cleanString(c.baseUrl),
      model: cleanString(c.model),
      apiKey: cleanString(c.apiKey),
    };
    if (!engine.FORMATS.includes(config.format) || !config.baseUrl || !config.model) {
      sendJson(res, 400, { ok: false, error: { message: "AI 引擎配置不完整：需要接口类型、Base URL 和模型名称。" } });
      return;
    }
  }

  const options = sanitizeOptions(payload.options);
  if (MANAGED) {
    // In managed mode the operator decides generation parameters via env, not the browser.
    options.temperature = MANAGED.temperature !== undefined ? MANAGED.temperature : 0.7;
    options.maxOutputTokens = MANAGED.maxOutputTokens !== undefined ? MANAGED.maxOutputTokens : 6144;
  }
  let result;
  try {
    result = await callUpstream(config, messages, options);
  } catch (err) {
    sendJson(res, 400, { ok: false, error: { message: err.message || "构建 AI 请求失败" } });
    return;
  }
  if (!result.ok) {
    sendJson(res, 502, { ok: false, error: { message: result.error, status: result.status || 0 } });
    return;
  }
  sendJson(res, 200, { ok: true, text: result.text });
}

async function serveStatic(req, res, pathname) {
  if (pathname === "/favicon.ico") {
    res.writeHead(204);
    res.end();
    return;
  }
  const entry = STATIC_FILES[pathname];
  if (!entry) {
    const body = Buffer.from("404 · Not found", "utf8");
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": body.length });
    res.end(body);
    return;
  }
  try {
    const body = await fs.readFile(path.join(PUBLIC_DIR, entry[0]));
    res.writeHead(200, {
      "Content-Type": entry[1],
      "Content-Length": body.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch (err) {
    const body = Buffer.from("静态文件缺失：" + entry[0], "utf8");
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": body.length });
    res.end(body);
  }
}

async function handler(req, res) {
  const started = Date.now();
  let pathname = "/";
  try {
    const url = new URL(req.url || "/", "http://localhost");
    pathname = url.pathname;
  } catch (e) {
    sendJson(res, 400, { ok: false, error: { message: "请求地址不合法" } });
    return;
  }

  if (pathname === "/api/health") {
    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, error: { message: "只支持 GET" } });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      app: "soulprint",
      proxy: true,
      version: engine.VERSION,
      managedAI: MANAGED ? { enabled: true, model: MANAGED.model, format: MANAGED.format } : { enabled: false },
    });
    return;
  }

  if (pathname === "/api/chat") {
    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: { message: "只支持 POST" } });
      return;
    }
    await handleChat(req, res);
    console.log(`[api] POST /api/chat -> ${res.statusCode} (${Date.now() - started}ms)`);
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("405 · Method not allowed");
    return;
  }
  await serveStatic(req, res, pathname);
}

const server = http.createServer((req, res) => {
  handler(req, res).catch((err) => {
    console.error("[server] unexpected error:", err && err.message ? err.message : err);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: { message: "服务器内部错误" } });
    else res.end();
  });
});

function openBrowser(url) {
  if (process.env.NO_OPEN === "1" || process.argv.includes("--no-open")) return;
  try {
    let child;
    if (process.platform === "win32") {
      child = spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true });
    } else if (process.platform === "darwin") {
      child = spawn("open", [url], { detached: true, stdio: "ignore" });
    } else {
      child = spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
    }
    child.on("error", () => {});
    child.unref();
  } catch (e) { /* opening the browser is best-effort */ }
}

function listen(port, remainingTries) {
  const onError = (err) => {
    server.removeListener("listening", onListening);
    if (err && err.code === "EADDRINUSE" && remainingTries > 0) {
      listen(port + 1, remainingTries - 1);
      return;
    }
    console.error("无法启动服务：" + (err && err.message ? err.message : err));
    process.exitCode = 1;
  };
  const onListening = () => {
    server.removeListener("error", onError);
    server.on("error", (err) => console.error("[server] " + (err && err.message ? err.message : err)));
    const actual = server.address().port;
    const shownHost = HOST === "0.0.0.0" || HOST === "::" ? "127.0.0.1" : HOST;
    const url = `http://${shownHost}:${actual}`;
    console.log("");
    console.log("  ◉  SOULPRINT · 人格拓印机");
    console.log("  ─────────────────────────────────────");
    console.log("  本机打开： " + url);
    if (HOST === "0.0.0.0" || HOST === "::") {
      console.log("  局域网：   用本机局域网 IP 替换 127.0.0.1（端口 " + actual + "）");
    }
    console.log("  AI 引擎：  " + (MANAGED ? `站点托管 · ${MANAGED.model}（密钥只在服务端）` : "由页面右上角「AI 引擎」配置，密钥只在浏览器会话中"));
    console.log("  停止服务： Ctrl + C");
    console.log("");
    if (process.env.NO_OPEN !== "1" && !process.argv.includes("--no-open")) openBrowser(url);
  };
  server.once("error", onError);
  server.once("listening", onListening);
  server.listen(port, HOST);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  listen(DEFAULT_PORT, 10);
}

export { handler, server };
