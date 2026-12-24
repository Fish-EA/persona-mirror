/*
 * Voice studio E2E (headless Edge/Chrome with fake microphone):
 * open studio → upload WAV → record with fake mic → export ZIP (parse stored entries)
 * → reload restores IndexedDB samples → delete → mobile layout/screenshots.
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn, spawnSync } = require("node:child_process");
const V = require("../public/voice-studio.js");

const ROOT = path.resolve(__dirname, "..");
const SHOTS = path.join(ROOT, "screenshots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
assert.equal = (a, b, msg) => { if (a !== b) throw new Error((msg || "assert.equal failed") + ": " + JSON.stringify(a) + " !== " + JSON.stringify(b)); };
assert.ok = assert;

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
    const method = buf.readUInt16LE(p + 8);
    assert(method === 0, "ZIP test reader only supports stored entries");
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
  const browserPath = findBrowser();
  assert(browserPath, "No Edge/Chrome found. Set BROWSER_PATH.");
  fs.mkdirSync(SHOTS, { recursive: true });
  const appPort = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(appPort), HOST: "127.0.0.1", NO_OPEN: "1" });
  for (const k of Object.keys(env)) if (k.startsWith("SOULPRINT_")) delete env[k];
  const appChild = spawn(process.execPath, ["server.mjs", "--no-open"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let appLog = "";
  appChild.stdout.on("data", (d) => { appLog += d.toString(); });
  appChild.stderr.on("data", (d) => { appLog += d.toString(); });
  const appUrl = "http://127.0.0.1:" + appPort;
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(appUrl + "/api/health"); if (r.ok) break; } catch (e) { /* wait */ }
    await sleep(80);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "soulprint-voice-e2e-"));
  const downloadDir = path.join(profile, "downloads");
  fs.mkdirSync(downloadDir, { recursive: true });
  const uploadFile = path.join(profile, "上传样本.wav");
  const tone = new Float32Array(24000 * 2);
  for (let i = 0; i < tone.length; i++) tone[i] = Math.sin((2 * Math.PI * 220 * i) / 24000) * 0.25 * (0.6 + 0.4 * Math.sin((2 * Math.PI * 2 * i) / 24000));
  fs.writeFileSync(uploadFile, V.encodeWav(tone, 24000));
  const cdpPort = await freePort();
  const browser = spawn(browserPath, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
    "--user-data-dir=" + profile, "--window-size=1440,1100", "--remote-debugging-port=" + cdpPort, "about:blank",
  ], { stdio: "ignore" });
  let cdp;
  const exceptions = [];
  const steps = [];
  const step = (s) => { steps.push(s); console.log("  ✓ " + s); };
  try {
    cdp = await connectCdp(cdpPort);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("DOM.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
    cdp.on("Runtime.exceptionThrown", (p) => exceptions.push(p.exceptionDetails && p.exceptionDetails.text || "exception"));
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
    const shot = async (name) => {
      const r = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    };
    const click = async (selector, label) => {
      const ok = await evalJs("(() => { const el = document.querySelector(" + JSON.stringify(selector) + "); if (!el) return false; el.click(); return true; })()");
      assert(ok, "missing clickable " + (label || selector));
    };

    await cdp.send("Page.navigate", { url: appUrl + "/" });
    await waitFor("document.readyState === 'complete' && !!window.__SOULPRINT__ && !!document.querySelector('[data-action=open-voice]')", 12000, "landing");
    assert((await evalJs("document.querySelector('.voice-banner').innerText")).includes("想把声音也一起拓下来"), "voice banner missing");
    await click('[data-action="open-voice"]', "open voice studio");
    await waitFor("!!document.querySelector('.voice-page') && document.querySelectorAll('.prompt-item').length === 28", 5000, "voice studio");
    assert((await evalJs("document.querySelector('.voice-stat-num').textContent.trim()")) === "0", "initial clip count should be 0");
    assert((await evalJs("document.querySelector('#voice-clip-count').innerText")).includes("0 段"), "initial summary should be zero");
    step("landing voice banner + studio opens with 28 prompts");

    // unset speaker fallback; enter a custom speaker name
    await evalJs("(() => { const el = document.querySelector('#voice-speaker'); el.value = '测试声线'; el.dispatchEvent(new Event('input', { bubbles: true })); })()");

    // Upload a WAV through the real file input
    const doc = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    const q = await cdp.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: "#voice-file-input" });
    assert(q.nodeId, "upload input not found");
    await cdp.send("DOM.setFileInputFiles", { nodeId: q.nodeId, files: [uploadFile] });
    await waitFor("window.__SOULPRINT__.state.voice.clips.length === 1 && !window.__SOULPRINT__.voiceRuntime.processing", 15000, "upload processing");
    const up = await evalJs("(() => { const c = window.__SOULPRINT__.state.voice.clips[0]; return { source: c.source, ext: c.ext, converted: c.converted, duration: c.durationSec, rms: c.rmsDb, title: c.promptTitle, blob: c.blob instanceof Blob, size: c.blob.size }; })()");
    assert(up.source === "uploaded" && up.ext === "wav" && up.converted === true, "uploaded clip should be converted to WAV");
    assert(Math.abs(up.duration - 2) < 0.15, "uploaded duration unexpected: " + up.duration);
    assert(typeof up.rms === "number" && up.blob && up.size > 90000, "uploaded clip stats/size unexpected");
    assert(up.title === "上传样本", "uploaded title should come from filename: " + up.title);
    step("upload existing WAV → decoded, normalized to mono 24 kHz WAV, stats computed");

    // Record from fake microphone
    await click('[data-action="voice-record"]', "start recording");
    await waitFor("window.__SOULPRINT__.voiceRuntime.recording === true && !!document.querySelector('[data-action=voice-stop]')", 8000, "recording started");
    await sleep(2300);
    const timerText = await evalJs("document.getElementById('rec-timer').textContent");
    assert(/0:0[12]/.test(timerText), "recording timer did not advance: " + timerText);
    await click('[data-action="voice-stop"]', "stop recording");
    await waitFor("window.__SOULPRINT__.state.voice.clips.length === 2 && !window.__SOULPRINT__.voiceRuntime.recording && !window.__SOULPRINT__.voiceRuntime.processing", 15000, "recorded clip saved");
    const rec = await evalJs("(() => { const c = window.__SOULPRINT__.state.voice.clips[1]; return { source: c.source, ext: c.ext, converted: c.converted, duration: c.durationSec, promptId: c.promptId, promptTitle: c.promptTitle, blob: c.blob instanceof Blob }; })()");
    assert(rec.source === "recorded" && rec.ext === "wav" && rec.converted === true && rec.blob, "recorded clip should be WAV: " + JSON.stringify(rec));
    assert(rec.duration > 1.5, "recorded clip duration too short: " + rec.duration);
    assert(rec.promptId === "v01", "recorded clip should belong to first prompt: " + rec.promptId);
    assert((await evalJs("document.querySelector('.voice-console h2').textContent")) === "雨后的空气", "studio should advance to next unrecorded prompt");
    await evalJs("document.getElementById('toast-region').innerHTML = ''");
    await evalJs("window.scrollTo(0,0)");
    await sleep(450);
    await shot("voice-desktop.png");
    step("fake microphone recording → stop → WAV saved (2 clips total in IndexedDB)");

    // Export ZIP and verify entries with a tiny stored-entry reader
    try { await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir }); } catch (e) { /* optional */ }
    await click('[data-action="voice-export"]', "export voice ZIP");
    let zipPath = null;
    for (let i = 0; i < 120 && !zipPath; i++) {
      const names = fs.readdirSync(downloadDir).filter((n) => n.endsWith(".zip"));
      if (names.length) {
        const p = path.join(downloadDir, names[0]);
        const st = fs.statSync(p);
        if (st.size > 0) zipPath = p;
      }
      if (!zipPath) await sleep(120);
    }
    assert(zipPath, "voice ZIP download not observed");
    const zipBuf = fs.readFileSync(zipPath);
    assert(/声音样本-测试声线-\d{8}-\d{4}\.zip$/.test(path.basename(zipPath)), "unexpected zip filename: " + path.basename(zipPath));
    const entries = readStoredZip(zipBuf);
    assert(entries["audio/01.wav"] && entries["audio/02.wav"] && entries["manifest.json"] && entries["使用说明.txt"], "ZIP entries missing: " + Object.keys(entries).join(","));
    assert.equal(entries["audio/01.wav"].slice(0, 4).toString(), "RIFF");
    assert.equal(entries["audio/02.wav"].slice(0, 4).toString(), "RIFF");
    const manifest = JSON.parse(entries["manifest.json"].toString("utf8"));
    assert.equal(manifest.schema, "soulprint-voice-pack/v1");
    assert.equal(manifest.speaker, "测试声线");
    assert.equal(manifest.clipCount, 2);
    assert.ok(manifest.totalDurationSec > 3.3, "manifest total duration too small");
    assert.equal(manifest.clips[0].source, "uploaded");
    assert.equal(manifest.clips[1].source, "recorded");
    assert.equal(manifest.clips[1].title, "清晨的街道");
    assert.equal(manifest.targetFormat.sampleRate, 24000);
    assert.equal(manifest.targetFormat.channels, 1);
    assert.ok(entries["使用说明.txt"].toString("utf8").includes("GPT-SoVITS"));
    step("export ZIP: 2 WAV clips + manifest.json + 使用说明.txt (content verified)");

    // Reload: audio persists in IndexedDB and can be played back via blob URLs
    await cdp.send("Page.reload", { ignoreCache: true });
    await waitFor("document.readyState === 'complete' && !!window.__SOULPRINT__ && window.__SOULPRINT__.state.voice.clips.length === 2", 12000, "IndexedDB restore after reload");
    assert((await evalJs("document.querySelector('.voice-banner').innerText")).includes("已在本机保存 2 段"), "landing banner should show saved clips");
    await click('[data-action="open-voice"]', "re-open studio");
    await waitFor("document.querySelectorAll('.clip-card').length === 2", 5000, "clip cards after reload");
    assert((await evalJs("(document.querySelector('.clip-card audio').getAttribute('src') || '').startsWith('blob:')")), "audio src should be a blob URL");
    step("refresh restores 2 audio clips from IndexedDB and attaches playable blob URLs");

    // Delete first clip, ensure UI updates and DB persists one remaining clip
    await click('[data-action="voice-delete"]', "delete first clip");
    await waitFor("window.__SOULPRINT__.state.voice.clips.length === 1 && document.querySelectorAll('.clip-card').length === 1", 5000, "clip deleted");
    await cdp.send("Page.reload", { ignoreCache: true });
    await waitFor("document.readyState === 'complete' && !!window.__SOULPRINT__ && window.__SOULPRINT__.state.voice.clips.length === 1", 12000, "deletion persisted");
    await click('[data-action="open-voice"]', "open studio after delete");
    await waitFor("!!document.querySelector('.voice-page')", 5000, "voice page");
    step("delete clip removes it from UI and IndexedDB");

    // Mobile layout
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await evalJs("window.scrollTo(0,0)");
    await sleep(400);
    await shot("voice-mobile.png");
    const ov = await evalJs("({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })");
    assert(ov.sw <= ov.cw + 1, "voice mobile horizontal overflow: " + JSON.stringify(ov));
    assert((await evalJs("document.querySelectorAll('.prompt-item').length")) === 28, "mobile prompt list items missing");
    step("voice studio mobile 390px: no horizontal overflow, screenshots saved");

    assert(exceptions.length === 0, "uncaught page exceptions: " + exceptions.join(" | "));
    step("no uncaught page exceptions");
    console.log("\nVOICE E2E PASS · " + steps.length + " checks");
  } finally {
    try { if (cdp) cdp.ws.close(); } catch (e) { /* ignore */ }
    try { spawnSync("taskkill", ["/PID", String(browser.pid), "/T", "/F"], { stdio: "ignore" }); } catch (e) { /* ignore */ }
    try { appChild.kill(); } catch (e) { /* ignore */ }
    await sleep(350);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); } catch (e) { /* ignore */ }
  }
}

main().catch((err) => { console.error("\nVOICE E2E FAILED: " + (err && err.stack || err)); process.exitCode = 1; });
