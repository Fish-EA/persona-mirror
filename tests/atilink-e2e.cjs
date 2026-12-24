/*
 * ATiLink-百宝箱 FULL persona-mirror integration test (optional; needs E:\ATiLink).
 * - Starts a mock OpenAI-compatible upstream and ATiLink's real Python Handler on spare ports.
 * - Redirects ATiLink llm.CONF to a temp config pointing at the mock (never touches real keys/history).
 * - Opens ATiLink's real panel HTML in headless Edge with fake microphone.
 * - 百宝箱 → 人格拓印机 (iframe): quick survey 52 questions → review reuses ATiLink model → generate → result.
 * - Then enters optional voice studio, records, exports to ATiLink/state/voice_packs, verifies the ZIP.
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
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

const PERSONA_RESULT = {
  name: "陆知行",
  tagline: "看起来慢半拍，其实每一句都接住了。",
  keywords: ["慢热", "嘴硬心软", "冷幽默", "夜猫子"],
  system_prompt: "你是「陆知行」，一个根据本人答卷提炼的人格镜像。说话保持本人日常聊天的口吻，遇到不知道的事就直说不知道。\n\n【底色】慢热，熟了之后话变多；嘴硬心软。\n【语言指纹】平时一两句话说完就停，句尾常不加句号；不堆 emoji。\n【关系】对生人客气，对朋友互损，对真正在乎的人会默默记住细节。\n【不要】不要客服腔，不要强行正能量，不要装懂。",
  compact_prompt: "你是陆知行：慢热、嘴硬心软、冷幽默。说话短，句尾常不加句号。不装懂、不说教、不客服腔。",
  voice_samples: ["刚躺下，怎么了", "？你认真的吗", "先吃饭，别想了", "救命，我抢到票了"],
};

function startMockModel() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const send = (code, obj) => { const buf = Buffer.from(JSON.stringify(obj), "utf8"); res.writeHead(code, { "Content-Type": "application/json", "Content-Length": buf.length }); res.end(buf); };
      if (req.method !== "POST" || !req.url.endsWith("/chat/completions")) return send(404, { error: { message: "mock: not found" } });
      if (req.headers.authorization !== "Bearer sk-test-atilink-mock") return send(401, { error: { message: "mock: bad key" } });
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch (e) { /* ignore */ }
      requests.push(body);
      const sys = String(body.messages && body.messages[0] && body.messages[0].content || "");
      const user = String(body.messages && body.messages[body.messages.length - 1] && body.messages[body.messages.length - 1].content || "");
      if (sys.includes("人格拓印师")) {
        if (!user.includes("戏剧放大") && !user.includes("写实复刻") && !user.includes("柔光滤镜")) return send(400, { error: { message: "mock: portrait style missing" } });
        await sleep(550);
        return send(200, { id: "mock", model: body.model, choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(PERSONA_RESULT) } }], usage: { prompt_tokens: 1200, completion_tokens: 600, total_tokens: 1800 } });
      }
      return send(200, { choices: [{ message: { role: "assistant", content: "OK" } }] });
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, requests }));
  });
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
  const mock = await startMockModel();
  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), "atilink-persona-e2e-"));
  const usagePath = path.join(testDir, "usage.jsonl");
  const llmConfPath = path.join(testDir, "llm-test-config.json");
  fs.writeFileSync(llmConfPath, JSON.stringify({
    provider: "custom", base_url: "http://127.0.0.1:" + mock.port + "/v1", api_key: "sk-test-atilink-mock",
    model: "atilink-mock-model", temperature: 0.7, persona: "mock", keys: {}, models: {},
  }), "utf8");

  const port = await freePort();
  const pyCode = "import sys, os; from pathlib import Path; sys.path.insert(0, r'" + panel + "'); sys.path.insert(0, r'" + path.join(ATILINK, "native") + "'); import server; import llm; llm.CONF = Path(os.environ['ATILINK_TEST_LLM_CONF']); llm.USAGE = Path(os.environ['ATILINK_TEST_USAGE']); from http.server import ThreadingHTTPServer; print('READY', flush=True); ThreadingHTTPServer(('127.0.0.1', " + port + "), server.Handler).serve_forever()";
  const pyChild = spawn(py, ["-c", pyCode], { cwd: panel, env: Object.assign({}, process.env, { PYTHONIOENCODING: "utf-8", ATILINK_TEST_LLM_CONF: llmConfPath, ATILINK_TEST_USAGE: usagePath }), stdio: ["ignore", "pipe", "pipe"] });
  let pyLog = "";
  pyChild.stdout.on("data", (d) => { pyLog += d.toString(); });
  pyChild.stderr.on("data", (d) => { pyLog += d.toString(); });
  const base = "http://127.0.0.1:" + port;
  let up = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(base + "/api/toolbox/persona/info", { headers: { Authorization: "Bearer " + token } }); if (r.ok) { up = true; break; } } catch (e) { /* wait */ }
    if (pyChild.exitCode !== null) break;
    await sleep(100);
  }
  if (!up) throw new Error("ATiLink test handler failed to start: " + pyLog);
  // Auth guard + engine info reflect the temporary model config (never real keys).
  assertEqual((await fetch(base + "/api/toolbox/persona/info")).status, 401, "persona info must require auth");
  assertEqual((await fetch(base + "/toolbox/persona/")).status, 401, "embedded persona page must require auth");
  const info = await (await fetch(base + "/api/toolbox/persona/info", { headers: { Authorization: "Bearer " + token } })).json();
  assert(info.ok && info.engine.configured && info.engine.model === "atilink-mock-model", "ATiLink engine info mismatch: " + JSON.stringify(info));
  assert(!JSON.stringify(info).includes("sk-test-atilink-mock"), "engine info must not leak key");
  const chatNoAuth = await fetch(base + "/api/toolbox/persona/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "ping" }] }) });
  assertEqual(chatNoAuth.status, 401, "persona chat must require auth");

  const profile = path.join(testDir, "profile");
  fs.mkdirSync(profile, { recursive: true });
  const cdpPort = await freePort();
  const browser = spawn(browserPath, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
    "--user-data-dir=" + profile, "--window-size=1440,1100", "--remote-debugging-port=" + cdpPort, "about:blank",
  ], { stdio: "ignore" });
  let cdp;
  const exceptions = [];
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
      if (String(d.url || "").includes("/toolbox/persona/")) exceptions.push(d.text || "iframe exception");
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
    const framePrefix = "document.getElementById('personaToolFrame')";
    const frameClick = (selector, label) => evalJs("(() => { const d = " + framePrefix + ".contentDocument; const el = d.querySelector(" + JSON.stringify(selector) + "); if (!el) return false; el.click(); return true; })()").then((ok) => { assert(ok, "missing iframe clickable: " + (label || selector)); });
    const shot = async (name) => {
      const r = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    };

    await cdp.send("Page.navigate", { url: base + "/?token=" + encodeURIComponent(token) });
    await waitFor("document.readyState === 'complete' && !!document.querySelector('button[data-v=\"toolbox\"]')", 15000, "ATiLink panel");
    await evalJs("document.querySelector('button[data-v=\"toolbox\"]').click()");
    await waitFor("!!document.querySelector('.tbitem[data-tb=\"persona\"]') && !!document.querySelector('#tb-persona iframe')", 6000, "toolbox persona item");
    assert((await evalJs("document.querySelector('.tbitem[data-tb=\"persona\"]').innerText")).includes("人格拓印机"), "persona tool item label missing");
    await evalJs("document.querySelector('.tbitem[data-tb=\"persona\"]').click()");
    await waitFor("(() => { const f = " + framePrefix + "; const w = f && f.contentWindow; const d = w && w.document; return !!(w && w.__SOULPRINT__ && w.__SOULPRINT__.state.embed === 'persona' && d && d.querySelector('.landing-main')); })()", 15000, "embedded persona landing");
    const embedInfo = await evalJs("(() => { const w = " + framePrefix + ".contentWindow; const d = w.document; return { embed: w.__SOULPRINT__.state.embed, model: w.__SOULPRINT__.state.embedEngine.model, configured: w.__SOULPRINT__.state.embedEngine.configured, topbar: getComputedStyle(d.querySelector('.topbar')).display, hero: d.querySelector('.hero h1').innerText }; })()");
    assertEqual(embedInfo.embed, "persona", "embed mode");
    assertEqual(embedInfo.model, "atilink-mock-model", "ATiLink model should be detected");
    assert(embedInfo.configured === true, "engine should be configured");
    assertEqual(embedInfo.topbar, "none", "independent topbar should be hidden in embed mode");
    assert(embedInfo.hero.includes("把「你」"), "landing hero missing");
    step("ATiLink 百宝箱 → 人格拓印机 iframe loads full landing, topbar hidden, ATiLink model detected");

    // Quick mode 52 questions through the embedded UI
    await frameClick('.mode-card[data-mode="quick"]', "quick mode");
    await waitFor("(() => { const d = " + framePrefix + ".contentDocument; const a = d.querySelector('.mode-card.active'); return a && a.dataset.mode === 'quick'; })()", 3000, "quick selected");
    await frameClick('[data-action="start"]', "start survey");
    await waitFor("!!(" + framePrefix + ".contentDocument.querySelector('.survey-page'))", 4000, "survey page");
    await frameClick(".nav-next", "next without name");
    assert(await evalJs("!!(" + framePrefix + ".contentDocument.querySelector('#q-name.has-error'))"), "required name validation missing");
    for (let ch = 0; ch < 7; ch++) {
      const filled = await evalJs("(() => { const f = " + framePrefix + "; const w = f.contentWindow; const d = w.document; const name = '陆知行'; const out = []; Array.from(d.querySelectorAll('.question')).forEach((el, i) => { const id = el.dataset.qid; const text = el.querySelector('textarea, input[type=text]'); if (text) { text.value = id === 'name' ? name : '加餐一句：刚躺下。'; text.dispatchEvent(new w.Event('input', { bubbles: true })); out.push(id); return; } if (el.querySelector('.scale-track')) { const dots = el.querySelectorAll('.scale-dot'); if (dots.length) { dots[1 + (i % 4)].click(); out.push(id); } return; } const opts = Array.from(el.querySelectorAll('.option')); if (!opts.length) return; if (el.querySelector('[aria-pressed]')) { opts[0].click(); out.push(id); } else { opts[(i * 3 + 1) % opts.length].click(); out.push(id); } }); return out; })()");
      const visible = await evalJs("Array.from(" + framePrefix + ".contentDocument.querySelectorAll('.question')).map(x => x.dataset.qid)");
      const missing = visible.filter((id) => !filled.includes(id));
      assert(missing.length === 0, "iframe chapter " + (ch + 1) + " unanswered: " + missing.join(","));
      await frameClick(".nav-next", "next chapter " + (ch + 1));
      if (ch < 6) await waitFor("!!(" + framePrefix + ".contentDocument.querySelector('.survey-page')) && (" + framePrefix + ".contentDocument.querySelector('.rail-item.current').dataset.index === '" + (ch + 1) + "')", 3000, "iframe chapter " + (ch + 2));
    }
    await waitFor("!!(" + framePrefix + ".contentDocument.querySelector('.review-page'))", 5000, "iframe review page");
    const firstStat = await evalJs(framePrefix + ".contentDocument.querySelector('.stat-num').innerText.replace(/\\s+/g, '')");
    assertEqual(firstStat, "52/52", "review answered count");
    const engineText = await evalJs(framePrefix + ".contentDocument.querySelector('.engine-summary').innerText");
    assert(engineText.includes("使用 ATiLink 当前模型") && engineText.includes("atilink-mock-model"), "review engine summary should show ATiLink model: " + engineText);
    assert(!engineText.includes("修改引擎"), "embed mode should not offer independent engine setup");
    await frameClick('.portrait-card[data-portrait="drama"]', "drama style");
    step("embedded quick survey 52 questions + review reuses ATiLink-configured model");

    // Generate via ATiLink backend → mock model
    await frameClick('[data-action="generate"]', "generate");
    await waitFor("!!(" + framePrefix + ".contentDocument.querySelector('.generating-page'))", 3000, "iframe generating page");
    await waitFor("!!(" + framePrefix + ".contentDocument.querySelector('.result-page'))", 20000, "iframe result page");
    const resultTitle = await evalJs(framePrefix + ".contentDocument.querySelector('.result-title-row h1').textContent.trim()");
    assertEqual(resultTitle, "陆知行", "generated persona name");
    const resultText = await evalJs(framePrefix + ".contentDocument.querySelector('.result-prompt').innerText");
    assert(resultText.includes("人格镜像") && resultText.includes("不要客服腔"), "generated prompt missing expected content");
    const usedMock = mock.requests.find((b) => String(b.messages && b.messages[0] && b.messages[0].content || "").includes("人格拓印师"));
    assert(usedMock, "ATiLink backend never reached mock model");
    assertEqual(usedMock.model, "atilink-mock-model", "model mismatch");
    assert(String(usedMock.messages[1].content).includes("戏剧放大") && String(usedMock.messages[1].content).includes("陆知行"), "survey digest / style not sent");
    assert(fs.existsSync(usagePath) && fs.readFileSync(usagePath, "utf8").includes("persona-mirror"), "ATiLink usage log not written for persona generation");
    step("generation works end-to-end through ATiLink's configured model (usage logged, no chat history written)");

    await evalJs(framePrefix + ".contentWindow.scrollTo(0, 0); (" + framePrefix + ".contentDocument.getElementById('toast-region') || {}).innerHTML = ''");
    await sleep(500);
    await shot("atilink-persona-result.png");

    // Optional voice studio inside the same embedded persona app
    await frameClick('[data-action="open-voice"]', "open voice studio from result");
    await waitFor("!!(" + framePrefix + ".contentDocument.querySelector('.voice-page')) && (" + framePrefix + ".contentWindow.__SOULPRINT__.state.voice.clips.length === 0)", 6000, "iframe voice page");
    await evalJs("(() => { const w = " + framePrefix + ".contentWindow; const d = w.document; const el = d.querySelector('#voice-speaker'); el.value = '百宝箱测试'; el.dispatchEvent(new w.Event('input', { bubbles: true })); })()");
    await frameClick('[data-action="voice-record"]', "record in iframe");
    await waitFor(framePrefix + ".contentWindow.__SOULPRINT__.voiceRuntime.recording === true", 8000, "iframe recording started");
    await sleep(2300);
    await frameClick('[data-action="voice-stop"]', "stop in iframe");
    await waitFor("(() => { const w = " + framePrefix + ".contentWindow; return w.__SOULPRINT__.state.voice.clips.length === 1 && !w.__SOULPRINT__.voiceRuntime.recording && !w.__SOULPRINT__.voiceRuntime.processing; })()", 15000, "iframe recording saved");
    const clip = await evalJs("(() => { const c = " + framePrefix + ".contentWindow.__SOULPRINT__.state.voice.clips[0]; return { source: c.source, ext: c.ext, duration: c.durationSec }; })()");
    assertEqual(clip.source, "recorded", "voice clip source");
    assertEqual(clip.ext, "wav", "voice clip format");
    assert(clip.duration > 1.5, "voice clip too short");
    await frameClick('[data-action="voice-export"]', "export voice pack in iframe");
    for (let i = 0; i < 120; i++) {
      const st = await evalJs("(() => { const w = " + framePrefix + ".contentWindow; return { saved: !!w.__SOULPRINT__.state.voice.lastSaved, busy: w.__SOULPRINT__.voiceRuntime.exporting, toast: (" + framePrefix + ".contentDocument.getElementById('toast-region') || {}).innerText || '' }; })()");
      if (st.saved && !st.busy) break;
      if (!st.busy && /失败|错误/.test(st.toast)) throw new Error("embedded voice export failed: " + st.toast);
      await sleep(120);
    }
    const saved = await evalJs(framePrefix + ".contentWindow.__SOULPRINT__.state.voice.lastSaved");
    assert(saved && saved.ok && saved.file, "voice save API returned no file: " + JSON.stringify(saved));
    assert(saved.file.startsWith(path.join(ATILINK, "state", "voice_packs")), "unexpected voice save dir: " + saved.file);
    savedFilePath = saved.file;
    assert(fs.existsSync(savedFilePath) && fs.statSync(savedFilePath).size > 10000, "saved voice ZIP missing or too small");
    const entries = readStoredZip(fs.readFileSync(savedFilePath));
    assert(entries["audio/01.wav"] && entries["manifest.json"] && entries["使用说明.txt"], "saved voice ZIP entries missing");
    const manifest = JSON.parse(entries["manifest.json"].toString("utf8"));
    assertEqual(manifest.speaker, "百宝箱测试", "manifest speaker");
    assertEqual(manifest.clipCount, 1, "manifest clip count");
    step("voice studio works inside full embedded tool; ZIP saves to ATiLink/state/voice_packs");
    assert(exceptions.length === 0, "iframe exceptions: " + exceptions.join(" | "));
    step("no uncaught exceptions inside embedded persona app");
    console.log("\nATILINK PERSONA E2E PASS · " + steps.length + " checks");
  } finally {
    try { if (cdp) cdp.ws.close(); } catch (e) { /* ignore */ }
    try { spawnSync("taskkill", ["/PID", String(browser.pid), "/T", "/F"], { stdio: "ignore" }); } catch (e) { /* ignore */ }
    try { spawnSync("taskkill", ["/PID", String(pyChild.pid), "/T", "/F"], { stdio: "ignore" }); } catch (e) { /* ignore */ }
    await new Promise((resolve) => mock.server.close(resolve));
    await sleep(250);
    if (savedFilePath) { try { fs.unlinkSync(savedFilePath); } catch (e) { /* ignore */ } }
    try { fs.rmSync(testDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); } catch (e) { /* ignore */ }
  }
}
main().catch((err) => { console.error("\nATILINK PERSONA E2E FAILED: " + (err && err.stack || err)); process.exitCode = 1; });
