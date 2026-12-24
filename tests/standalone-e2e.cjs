/*
 * Optional smoke test for the single-file build in true browser-direct mode
 * (file:// page → OpenAI-compatible API with CORS). Requires Edge/Chrome.
 *   node build.mjs && node tests/standalone-e2e.cjs
 */
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
const { spawn, spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const E = require("../public/engine.js");

const ROOT = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (v, m) => { if (!v) throw new Error(m); };
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function findBrowser() {
  return [
    process.env.BROWSER_PATH,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean).find((p) => fs.existsSync(p));
}
const RESULT = {
  name: "直连测试",
  tagline: "单文件版也能直接调用模型。",
  keywords: ["直连", "单文件"],
  system_prompt: "你是「直连测试」，这是一个用于验证 file:// 直连模式的示例人格。",
  compact_prompt: "你是直连测试，一个简洁的示例人格。",
  voice_samples: ["在的", "怎么了"],
};

async function main() {
  const browserPath = findBrowser();
  assert(browserPath, "No Edge/Chrome found");
  const distFile = path.join(ROOT, "dist", "soulprint.html");
  assert(fs.existsSync(distFile), "dist/soulprint.html missing — run node build.mjs first");
  const records = [];
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const headers = {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Allow-Private-Network": "true",
      };
      if (req.method === "OPTIONS") { res.writeHead(204, headers); res.end(); return; }
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch (e) { /* ignore */ }
      records.push({ url: req.url, headers: req.headers, body });
      const send = (status, obj) => { const buf = Buffer.from(JSON.stringify(obj), "utf8"); res.writeHead(status, Object.assign({ "Content-Length": buf.length }, headers)); res.end(buf); };
      if (!req.url.endsWith("/chat/completions")) return send(404, { error: { message: "not found" } });
      if (req.headers.authorization !== "Bearer sk-direct-secret") return send(401, { error: { message: "bad key" } });
      const sys = String(body.messages && body.messages[0] && body.messages[0].content || "");
      if (sys.includes("人格拓印师")) {
        await sleep(400);
        return send(200, { choices: [{ message: { role: "assistant", content: JSON.stringify(RESULT) } }] });
      }
      return send(200, { choices: [{ message: { role: "assistant", content: "OK" } }] });
    });
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const upstreamUrl = "http://127.0.0.1:" + upstream.address().port;
  const cdpPort = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "soulprint-direct-"));
  const browser = spawn(browserPath, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--disable-background-networking",
    "--user-data-dir=" + profile, "--window-size=1280,1000", "--remote-debugging-port=" + cdpPort,
    pathToFileURL(distFile).href,
  ], { stdio: "ignore" });
  let ws;
  try {
    let page;
    for (let i = 0; i < 100 && !page; i++) {
      try {
        const list = await (await fetch("http://127.0.0.1:" + cdpPort + "/json/list")).json();
        page = list.find((t) => t.type === "page");
      } catch (e) { /* booting */ }
      if (!page) await sleep(100);
    }
    assert(page, "page target not found");
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
    let seq = 0;
    const pending = new Map();
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result); }
    });
    const send = (method, params) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params: params || {} })); });
    const evalJs = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error("page JS error: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
      return r.result ? r.result.value : undefined;
    };
    const waitFor = async (expr, timeout, label) => {
      const start = Date.now();
      while (Date.now() - start < timeout) { if (await evalJs(expr)) return; await sleep(100); }
      throw new Error("timeout waiting for " + label);
    };
    await send("Runtime.enable");
    await waitFor("document.readyState === 'complete' && !!window.__SOULPRINT__ && !!document.querySelector('.landing-main')", 10000, "standalone landing");
    assert((await evalJs("window.__SOULPRINT__.state.proxy")) === false, "standalone should not detect proxy");
    assert((await evalJs("document.querySelector('.engine-chip').textContent")).includes("接入 AI 引擎"), "engine chip should ask for config");

    await evalJs("window.__SOULPRINT__.openDrawer()");
    await waitFor("document.getElementById('engine-drawer').classList.contains('open')", 2000, "drawer");
    const set = (sel, val, ev) => evalJs("(() => { const el = document.querySelector(" + JSON.stringify(sel) + "); el.value = " + JSON.stringify(val) + "; el.dispatchEvent(new Event(" + JSON.stringify(ev || "input") + ", { bubbles: true })); })()");
    await set("#ai-preset", "custom", "change");
    await set("#ai-base", upstreamUrl + "/v1");
    await set("#ai-model", "mock-direct");
    await set("#ai-key", "sk-direct-secret");
    await evalJs("document.getElementById('ai-test').click()");
    await waitFor("(() => { const s = document.getElementById('engine-test-status'); return !s.hidden && (s.classList.contains('success') || s.classList.contains('error')); })()", 10000, "test status result");
    const testStatus = await evalJs("document.getElementById('engine-test-status').innerText");
    assert(testStatus.includes("连接成功"), "direct browser fetch test failed: " + testStatus);
    console.log("  ✓ file:// direct connection test succeeded (CORS upstream)");
    await evalJs("document.getElementById('ai-save').click()");

    // Inject a valid set of answers, then exercise the real generation path (review button → callDirect → result).
    const answers = {};
    E.getQuestions("quick").forEach((q, i) => {
      if (q.type === "scale") answers[q.id] = (i % 5) + 1;
      else if (q.type === "multi") answers[q.id] = q.options.slice(0, Math.min(2, q.maxSelect));
      else if (q.type === "single") answers[q.id] = q.options[i % q.options.length];
      else answers[q.id] = q.id === "name" ? "直连测试" : "加餐一句：在的。";
    });
    await evalJs("(() => { const s = window.__SOULPRINT__.state; s.mode = 'quick'; s.answers = " + JSON.stringify(answers) + "; s.portrait = 'faithful'; s.screen = 'review'; window.__SOULPRINT__.render(); })()");
    await waitFor("!!document.querySelector('[data-action=generate]')", 3000, "generate button");
    await evalJs("document.querySelector('[data-action=generate]').click()");
    await waitFor("!!document.querySelector('.generating-page')", 3000, "generating page");
    await waitFor("!!document.querySelector('.result-page')", 10000, "result via direct mode");
    assert((await evalJs("document.querySelector('.result-title-row h1').textContent.trim()")) === "直连测试", "result name mismatch");
    const genReq = records.find((r) => String(r.body.messages && r.body.messages[0] && r.body.messages[0].content || "").includes("人格拓印师"));
    assert(genReq, "direct generation request not seen by mock");
    assert(String(genReq.headers.origin || "").startsWith("file://") || genReq.headers.origin === "null", "expected file:// origin, got " + genReq.headers.origin);
    assert(Array.isArray(genReq.body.messages) && genReq.body.messages.length === 2, "unexpected direct request shape");
    assert((await evalJs("document.body.innerText.includes('sk-direct-secret')")) === false, "key leaked into DOM text");
    console.log("  ✓ standalone generation succeeded · request carried origin " + genReq.headers.origin);
    console.log("\nSTANDALONE E2E PASS");
  } finally {
    try { if (ws) ws.close(); } catch (e) { /* ignore */ }
    try { spawnSync("taskkill", ["/PID", String(browser.pid), "/T", "/F"], { stdio: "ignore" }); } catch (e) { /* ignore */ }
    await new Promise((r) => upstream.close(r));
    await sleep(250);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (e) { /* ignore */ }
  }
}
main().catch((err) => { console.error("\nSTANDALONE E2E FAILED: " + (err && err.stack || err)); process.exitCode = 1; });
