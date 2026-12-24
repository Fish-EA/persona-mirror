/*
 * ATiLink-百宝箱 integration smoke test (optional; only runs when E:\ATiLink exists).
 * Starts ATiLink's real Python Handler on a spare port, opens its real panel HTML in headless Edge,
 * switches to 百宝箱 → 声音采样, records with a fake microphone inside the iframe,
 * exports through the ATiLink save API, and verifies the ZIP written to ATiLink/state/voice_packs.
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn, spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const ATILINK = process.env.ATILINK_DIR || "E:\\ATiLink";
const SHOTS = path.join(ROOT, "screenshots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const assertEqual = (a, b, msg) => { if (a !== b) throw new Error((msg || "assertEqual") + ": " + JSON.stringify(a) + " !== " + JSON.stringify(b)); };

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

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id) {
        const p = this.pending.get(msg.id); if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error))); else p.resolve(msg.result);
      } else {
        const arr = this.listeners.get(msg.method) || [];
        for (const fn of arr) fn(msg.params);
      }
    });
  }
  send(method, params) {
    const id = ++this.id;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params: params || {} })); });
  }
  on(method, fn) { if (!this.listeners.has(method)) this.listeners.set(method, []); this.listeners.get(method).push(fn); }
}
async function connectCdp(port) {
  for (let i = 0; i < 120; i++) {
    try {
      const list = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
      const page = list.find((t) => t.type === "page");
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
        return new CDP(ws);
      }
    } catch (e) { /* booting */ }
    await sleep(100);
  }
  throw new Error("CDP target not found");
}
function readStoredZip(buf) {
  const files = {};
  let p = 0;
  while (p + 4 <= buf.length && buf.readUInt32LE(p) === 0x04034b50) {
    const size = buf.readUInt32LE(p + 18);
    const nameLen = buf.readUInt16LE(p + 26);
    const extraLen = buf.readUInt16LE(p + 28);
    const name = buf.slice(p + 30, p + 30 + nameLen).toString("utf8");
    const start = p + 30 + nameLen + extraLen;
    files[name] = buf.slice(start, start + size);
    p = start + size;
  }
  return files;
}

async function main() {
  if (!fs.existsSync(ATILINK) || !fs.existsSync(path.join(ATILINK, "runtime", "python", "python.exe"))) {
    console.log("ATILINK E2E SKIP: E:\\ATiLink not found on this machine");
    return;
  }
  const browserPath = findBrowser();
  assert(browserPath, "No Edge/Chrome found");
  fs.mkdirSync(SHOTS, { recursive: true });
  const py = path.join(ATILINK, "runtime", "python", "python.exe");
  const panel = path.join(ATILINK, "panel");
  const token = JSON.parse(fs.readFileSync(path.join(panel, "config.json"), "utf8")).token;
  const port = await freePort();
  const pyCode = "import sys; sys.path.insert(0, r'" + panel + "'); import server; from http.server import ThreadingHTTPServer; print('READY', flush=True); ThreadingHTTPServer(('127.0.0.1', " + port + "), server.Handler).serve_forever()";
  const pyChild = spawn(py, ["-c", pyCode], { cwd: panel, env: Object.assign({}, process.env, { PYTHONIOENCODING: "utf-8" }), stdio: ["ignore", "pipe", "pipe"] });
  let pyLog = "";
  pyChild.stdout.on("data", (d) => { pyLog += d.toString(); });
  pyChild.stderr.on("data", (d) => { pyLog += d.toString(); });
  const base = "http://127.0.0.1:" + port;
  let up = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(base + "/api/toolbox/voice/info", { headers: { Authorization: "Bearer " + token } }); if (r.ok) { up = true; break; } } catch (e) { /* wait */ }
    if (pyChild.exitCode !== null) break;
    await sleep(100);
  }
  if (!up) throw new Error("ATiLink test handler failed to start: " + pyLog);
  // Auth guard
  assertEqual((await fetch(base + "/api/toolbox/voice/info")).status, 401, "voice API should require auth");
  assertEqual((await fetch(base + "/toolbox/voice/")).status, 401, "embedded page should require auth");

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "atilink-voice-e2e-"));
  const cdpPort = await freePort();
  const browser = spawn(browserPath, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
    "--user-data-dir=" + profile, "--window-size=1440,1100", "--remote-debugging-port=" + cdpPort, "about:blank",
  ], { stdio: "ignore" });
  let cdp;
  const exceptions = [];
  const savedFiles = [];
  let savedFilePath = null;
  const steps = [];
  const step = (s) => { steps.push(s); console.log("  ✓ " + s); };
  try {
    cdp = await connectCdp(cdpPort);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
    cdp.on("Runtime.exceptionThrown", (p) => {
      const d = p.exceptionDetails || {};
      if (String(d.url || "").includes("/toolbox/voice/")) exceptions.push(d.text || "iframe exception");
    });
    const evalJs = async (expression) => {
      const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error("page JS error: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
      return r.result ? r.result.value : undefined;
    };
    const waitFor = async (expr, timeout, label) => {
      const start = Date.now();
      while (Date.now() - start < timeout) { if (await evalJs(expr)) return; await sleep(120); }
      throw new Error("Timed out waiting for " + label);
    };

    await cdp.send("Page.navigate", { url: base + "/?token=" + encodeURIComponent(token) });
    await waitFor("document.readyState === 'complete' && !!document.querySelector('button[data-v=\"toolbox\"]')", 15000, "ATiLink panel");
    await evalJs("document.querySelector('button[data-v=\"toolbox\"]').click()");
    await waitFor("!!document.querySelector('.tbitem[data-tb=\"voice\"]') && !!document.querySelector('#tb-voice iframe')", 6000, "toolbox voice item");
    assert((await evalJs("document.querySelector('.tbitem[data-tb=\"voice\"]').innerText")).includes("声音采样"), "voice tool item missing label");
    await evalJs("document.querySelector('.tbitem[data-tb=\"voice\"]').click()");
    await waitFor("(() => { const f = document.getElementById('voiceToolFrame'); const w = f && f.contentWindow; const d = w && w.document; return !!(w && w.__SOULPRINT__ && w.__SOULPRINT__.state.screen === 'voice' && d && d.querySelectorAll('.prompt-item').length === 28); })()", 15000, "embedded voice studio in iframe");
    assert((await evalJs("(() => { const d = document.getElementById('voiceToolFrame').contentDocument; return getComputedStyle(d.querySelector('.topbar')).display === 'none' && !!d.querySelector('.voice-page'); })()")), "embedded mode should hide topbar and render voice page");
    const frameOrigin = await evalJs("document.getElementById('voiceToolFrame').contentWindow.location.origin");
    assertEqual(frameOrigin, base, "iframe should be same-origin ATiLink");
    step("ATiLink panel → 百宝箱 → 声音采样 iframe loads in embedded mode (28 prompts)");

    // Set speaker inside iframe
    await evalJs("(() => { const d = document.getElementById('voiceToolFrame').contentDocument; const el = d.querySelector('#voice-speaker'); el.value = '百宝箱测试'; el.dispatchEvent(new Event('input', { bubbles: true })); })()");
    // Record using fake microphone
    await evalJs("document.getElementById('voiceToolFrame').contentDocument.querySelector('[data-action=\"voice-record\"]').click()");
    await waitFor("document.getElementById('voiceToolFrame').contentWindow.__SOULPRINT__.voiceRuntime.recording === true", 8000, "embedded recording started");
    await sleep(2300);
    await evalJs("document.getElementById('voiceToolFrame').contentDocument.querySelector('[data-action=\"voice-stop\"]').click()");
    await waitFor("(() => { const w = document.getElementById('voiceToolFrame').contentWindow; return w.__SOULPRINT__.state.voice.clips.length === 1 && !w.__SOULPRINT__.voiceRuntime.recording && !w.__SOULPRINT__.voiceRuntime.processing; })()", 15000, "embedded recording saved");
    const rec = await evalJs("(() => { const c = document.getElementById('voiceToolFrame').contentWindow.__SOULPRINT__.state.voice.clips[0]; return { source: c.source, ext: c.ext, duration: c.durationSec, promptId: c.promptId }; })()");
    assertEqual(rec.source, "recorded", "clip should come from mic");
    assertEqual(rec.ext, "wav", "clip should be WAV");
    assert(rec.duration > 1.5, "recorded clip too short: " + rec.duration);
    step("microphone recording works inside ATiLink WebView2-compatible iframe (fake mic → 24 kHz WAV)");

    // Export through ATiLink native save endpoint (no browser download)
    await evalJs("document.getElementById('voiceToolFrame').contentDocument.getElementById('toast-region').innerHTML = ''");
    await evalJs("window.scrollTo(0, 0); document.getElementById('voiceToolFrame').contentWindow.scrollTo(0, 0)");
    await sleep(450);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(SHOTS, "atilink-voice-desktop.png"), Buffer.from(shot.data, "base64"));
    await evalJs("document.getElementById('voiceToolFrame').contentDocument.querySelector('[data-action=\"voice-export\"]').click()");
    for (let i = 0; i < 120; i++) {
      const st = await evalJs("(() => { const w = document.getElementById('voiceToolFrame').contentWindow; return { saved: !!w.__SOULPRINT__.state.voice.lastSaved, busy: w.__SOULPRINT__.voiceRuntime.exporting, toast: document.getElementById('voiceToolFrame').contentDocument.getElementById('toast-region').innerText }; })()");
      if (st.saved && !st.busy) break;
      if (!st.busy && /失败|错误/.test(st.toast)) throw new Error("embedded save failed: " + st.toast);
      await sleep(120);
    }
    const saved = await evalJs("document.getElementById('voiceToolFrame').contentWindow.__SOULPRINT__.state.voice.lastSaved");
    assert(saved && saved.ok && saved.name && saved.file, "save API returned no file info: " + JSON.stringify(saved));
    assert(/^声音样本-百宝箱测试-\d{8}-\d{4}\.zip$/.test(saved.name), "unexpected saved filename: " + saved.name);
    assert(saved.file.startsWith(path.join(ATILINK, "state", "voice_packs")), "unexpected save dir: " + saved.file);
    assert(fs.existsSync(saved.file) && fs.statSync(saved.file).size > 10000, "saved ZIP missing or too small");
    savedFilePath = saved.file;
    const entries = readStoredZip(fs.readFileSync(saved.file));
    assert(entries["audio/01.wav"] && entries["manifest.json"] && entries["使用说明.txt"], "saved ZIP entries missing");
    const manifest = JSON.parse(entries["manifest.json"].toString("utf8"));
    assertEqual(manifest.speaker, "百宝箱测试", "manifest speaker mismatch");
    assertEqual(manifest.clipCount, 1, "manifest clip count mismatch");
    assertEqual(manifest.clips[0].source, "recorded", "manifest clip source mismatch");
    assert((await evalJs("document.getElementById('voiceToolFrame').contentDocument.querySelector('.voice-saved').innerText")).includes(saved.name), "saved banner should show filename");
    step("export saves ZIP into ATiLink/state/voice_packs via /api/toolbox/voice/save (no WebView download)");
    assert(exceptions.length === 0, "embedded iframe exceptions: " + exceptions.join(" | "));
    step("no uncaught exceptions inside embedded voice studio");
    console.log("\nATILINK E2E PASS · " + steps.length + " checks");
  } finally {
    try { if (cdp) cdp.ws.close(); } catch (e) { /* ignore */ }
    try { spawnSync("taskkill", ["/PID", String(browser.pid), "/T", "/F"], { stdio: "ignore" }); } catch (e) { /* ignore */ }
    try { spawnSync("taskkill", ["/PID", String(pyChild.pid), "/T", "/F"], { stdio: "ignore" }); } catch (e) { /* ignore */ }
    await sleep(300);
    if (savedFilePath) { try { fs.unlinkSync(savedFilePath); } catch (e) { /* ignore */ } }
    for (const f of savedFiles) { try { fs.unlinkSync(f); } catch (e) { /* ignore */ } }
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); } catch (e) { /* ignore */ }
  }
}
main().catch((err) => { console.error("\nATILINK E2E FAILED: " + (err && err.stack || err)); process.exitCode = 1; });
