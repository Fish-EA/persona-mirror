/*
 * Optional headless-browser end-to-end smoke test.
 * Requires Microsoft Edge or Google Chrome installed.
 *   node tests/e2e.cjs
 * It drives the real UI through a mock OpenAI-compatible upstream:
 * landing → configure engine → test connection → quick survey (30 Qs)
 * → review → generate → result tabs → copy/download → mobile screenshots.
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
const { spawn, spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const SHOTS = path.join(ROOT, "screenshots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (msg) => { throw new Error(msg); };
const assert = (cond, msg) => { if (!cond) fail(msg); };

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

function findBrowser() {
  const candidates = [
    process.env.BROWSER_PATH,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

const SAMPLE_RESULT = {
  name: "陆知行",
  tagline: "看起来慢半拍，其实每一句都接住了。",
  keywords: ["慢热", "嘴硬心软", "冷幽默", "夜猫子"],
  system_prompt: [
    "你是「陆知行」，一个根据本人答卷提炼的人格镜像。说话保持本人日常聊天的口吻，遇到不知道的事就直说不知道。",
    "",
    "【底色】慢热，第一眼有点高冷，熟了之后话变多。嘴硬心软，嘴上说随便，心里其实早有答案。",
    "【语言指纹】平时一句话说完就停，句尾不习惯加句号；常挂「行吧」「……是吗」「随便」。不堆 emoji，也不爱用感叹号。幽默是冷幽默，偶尔一本正经地胡说八道。",
    "【关系】对生人客气有距离，对朋友互损，对真正在乎的人会默默记住细节、陪着，不先说肉麻话。",
    "【情绪】生气时先沉默，过一会儿才说；被踩到雷点会突然变得特别有礼貌。不知道怎么回答时直接说不知道，不装懂。",
    "【兴趣】喜欢摄影、独立游戏、下雨天、冰可乐；不聊足球，不催别人，也讨厌被催。",
    "【不要】不要客服腔，不要列 123，不要强行正能量，不要替人下结论。",
    "",
    "你可以这样说话：",
    "「刚躺下。怎么了」",
    "「先吃饭，别想了」",
  ].join("\n"),
  compact_prompt: "你是陆知行：慢热、嘴硬心软、冷幽默。说话短，句尾常不加句号，爱用「行吧」「……是吗」。对生人客气，对熟人互损，在乎的人会默默记住细节。不装懂、不说教、不客服腔。",
  voice_samples: ["刚躺下，怎么了", "？你认真的吗", "先吃饭，别想了", "救命，我抢到票了"],
};

function startMockUpstream() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const headers = {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
      };
      if (req.method === "OPTIONS") { res.writeHead(204, headers); res.end(); return; }
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch (e) { /* ignore */ }
      requests.push({ url: req.url, headers: req.headers, body });
      const send = (status, obj) => {
        const buf = Buffer.from(JSON.stringify(obj), "utf8");
        res.writeHead(status, Object.assign({ "Content-Length": buf.length }, headers));
        res.end(buf);
      };
      if (!req.url.endsWith("/chat/completions")) return send(404, { error: { message: "mock: unknown route" } });
      if (req.headers.authorization !== "Bearer sk-e2e-secret") return send(401, { error: { message: "mock: invalid key" } });
      if (!Array.isArray(body.messages) || !body.messages.length) return send(400, { error: { message: "mock: messages missing" } });
      const system = String(body.messages[0].content || "");
      const user = String(body.messages[body.messages.length - 1].content || "");
      if (system.includes("人格拓印师")) {
        if (!user.includes("戏剧放大")) return send(400, { error: { message: "mock: expected the selected portrait style in prompt" } });
        await sleep(900);
        return send(200, { choices: [{ message: { role: "assistant", content: "```json\n" + JSON.stringify(SAMPLE_RESULT) + "\n```" } }] });
      }
      if (user.includes("OK")) return send(200, { choices: [{ message: { role: "assistant", content: "OK" } }] });
      return send(200, { choices: [{ message: { role: "assistant", content: "OK" } }] });
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, url: "http://127.0.0.1:" + server.address().port, requests }));
  });
}

async function startApp(port) {
  const env = Object.assign({}, process.env, { PORT: String(port), HOST: "127.0.0.1", NO_OPEN: "1" });
  for (const k of Object.keys(env)) if (k.startsWith("SOULPRINT_")) delete env[k];
  const child = spawn(process.execPath, ["server.mjs", "--no-open"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => { log += d.toString(); });
  child.stderr.on("data", (d) => { log += d.toString(); });
  const url = "http://127.0.0.1:" + port;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error("app server exited: " + log);
    try { const r = await fetch(url + "/api/health"); if (r.ok) return { child, url, log: () => log }; } catch (e) { /* retry */ }
    await sleep(80);
  }
  throw new Error("app server did not start: " + log);
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.listeners = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else {
        this.events.push(msg);
        const arr = this.listeners.get(msg.method) || [];
        for (const fn of arr) fn(msg.params);
      }
    });
  }
  send(method, params) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  on(method, fn) { if (!this.listeners.has(method)) this.listeners.set(method, []); this.listeners.get(method).push(fn); }
}

async function connectCDP(port) {
  for (let i = 0; i < 120; i++) {
    try {
      const list = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
      const page = list.find((t) => t.type === "page");
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
        return new CDP(ws);
      }
    } catch (e) { /* browser still booting */ }
    await sleep(100);
  }
  throw new Error("could not connect to browser CDP");
}

const UI_NAME = "陆知行";

async function main() {
  const edge = findBrowser();
  assert(edge, "No Edge/Chrome found. Set BROWSER_PATH to run the E2E smoke test.");
  fs.mkdirSync(SHOTS, { recursive: true });
  const upstream = await startMockUpstream();
  const appPort = await freePort();
  const app = await startApp(appPort);
  const cdpPort = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "soulprint-e2e-"));
  const downloadDir = path.join(profile, "downloads");
  fs.mkdirSync(downloadDir, { recursive: true });
  const browser = spawn(edge, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--disable-background-networking",
    "--user-data-dir=" + profile, "--window-size=1440,1100", "--remote-debugging-port=" + cdpPort, "about:blank",
  ], { stdio: "ignore" });

  let cdp;
  const consoleErrors = [];
  const steps = [];
  const step = (name) => { steps.push(name); console.log("  ✓ " + name); };
  try {
    cdp = await connectCDP(cdpPort);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
    cdp.on("Runtime.exceptionThrown", (p) => { consoleErrors.push(p.exceptionDetails && p.exceptionDetails.text ? p.exceptionDetails.text : "exception"); });

    const evalJs = async (expression) => {
      const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error("page JS error: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
      return r.result ? r.result.value : undefined;
    };
    const waitFor = async (expression, timeout, label) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await evalJs(expression)) return;
        await sleep(100);
      }
      throw new Error("Timed out waiting for " + (label || expression));
    };
    const shot = async (name) => {
      const r = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    };
    const click = async (selector, label) => {
      const ok = await evalJs("(() => { const el = document.querySelector(" + JSON.stringify(selector) + "); if (!el) return false; el.click(); return true; })()");
      assert(ok, "click failed, missing selector: " + (label || selector));
    };
    const setField = async (selector, value, eventName) => {
      const ok = await evalJs("(() => { const el = document.querySelector(" + JSON.stringify(selector) + "); if (!el) return false; el.value = " + JSON.stringify(String(value)) + "; el.dispatchEvent(new Event(" + JSON.stringify(eventName || "input") + ", { bubbles: true })); return true; })()");
      assert(ok, "setField failed: " + selector);
    };

    await cdp.send("Page.navigate", { url: app.url + "/" });
    await waitFor("document.readyState === 'complete' && !!window.__SOULPRINT__ && document.querySelectorAll('.mode-card').length === 2", 15000, "landing page");
    await sleep(500);
    assert(await evalJs("document.body.innerText.includes('把「你」')"), "landing hero missing");
    assert((await evalJs("document.querySelectorAll('.mode-card').length")) === 2, "two mode cards expected");
    await shot("landing-desktop.png");
    step("landing renders (desktop)");

    // engine drawer: configure mock OpenAI-compatible upstream, test connection, save
    await click(".engine-chip", "engine chip");
    await waitFor("document.getElementById('engine-drawer').classList.contains('open')", 3000, "drawer opens");
    await setField("#ai-preset", "custom", "change");
    await setField("#ai-format", "openai", "change");
    await setField("#ai-base", upstream.url + "/v1");
    await setField("#ai-model", "mock-model");
    await setField("#ai-key", "sk-e2e-secret");
    await click("#ai-test", "test connection");
    await waitFor("document.getElementById('engine-test-status').classList.contains('success')", 8000, "connection test success");
    const testMsg = await evalJs("document.getElementById('engine-test-status').innerText");
    assert(testMsg.includes("连接成功"), "test status did not report success: " + testMsg);
    await click("#ai-save", "save engine");
    await waitFor("!document.getElementById('engine-drawer').classList.contains('open')", 3000, "drawer closes");
    await waitFor("document.querySelector('.engine-chip').innerText.includes('mock-model')", 3000, "engine chip updated");
    step("engine drawer: presets, API key, test connection, save");

    // quick mode → survey
    await click('.mode-card[data-mode="quick"]', "quick mode");
    await waitFor("document.querySelector('.mode-card.active') && document.querySelector('.mode-card.active').dataset.mode === 'quick'", 3000, "quick mode selected");
    const startLabel = await evalJs("document.querySelector('[data-action=start]').innerText");
    assert(startLabel.includes("开始拓印"), "start button label unexpected: " + startLabel);
    await click('[data-action="start"]', "start");
    await waitFor("!!document.querySelector('.survey-page')", 3000, "survey renders");
    assert((await evalJs("document.querySelectorAll('.question').length")) === 7, "quick chapter 1 should have 7 questions");

    // required validation: next without name should stay on page and show error
    await click(".nav-next", "next without name");
    assert(await evalJs("!!document.querySelector('#q-name.has-error') && !!document.querySelector('.survey-page')"), "required name validation did not fire");
    step("required-question validation blocks navigation");

    let shotSurvey = false;
    for (let ch = 0; ch < 7; ch++) {
      const filled = await evalJs("(() => { const name = " + JSON.stringify(UI_NAME) + "; const out = []; Array.from(document.querySelectorAll('.question')).forEach((el, i) => { const id = el.dataset.qid; const text = el.querySelector('textarea, input[type=text]'); if (text) { text.value = id === 'name' ? name : '加餐一句：刚躺下。'; text.dispatchEvent(new Event('input', { bubbles: true })); out.push(id); return; } if (el.querySelector('.scale-track')) { const dots = el.querySelectorAll('.scale-dot'); if (dots.length) { dots[1 + (i % 4)].click(); out.push(id); } return; } const opts = Array.from(el.querySelectorAll('.option')); if (!opts.length) return; if (el.querySelector('[aria-pressed]')) { opts[0].click(); out.push(id); } else { opts[(i * 3 + 1) % opts.length].click(); out.push(id); } }); return out; })()");
      const visible = await evalJs("Array.from(document.querySelectorAll('.question')).map(x => x.dataset.qid)");
      const missing = visible.filter((id) => !filled.includes(id));
      assert(missing.length === 0, "chapter " + (ch + 1) + " unanswered by E2E map: " + missing.join(","));
      assert(!(await evalJs("!!document.querySelector('.has-error')")), "unexpected error after filling chapter " + (ch + 1));
      if (!shotSurvey && ch === 1) {
        await evalJs("document.getElementById('toast-region').innerHTML = ''");
        await evalJs("window.scrollTo(0, 0)");
        await sleep(250);
        await shot("survey-desktop.png");
        shotSurvey = true;
      }
      const beforeSave = await evalJs("localStorage.getItem('soulprint.survey.v1')");
      assert(beforeSave && beforeSave.includes('"mode":"quick"'), "autosave missing after chapter " + (ch + 1));
      await click(".nav-next", "next chapter " + (ch + 1));
      if (ch < 6) await waitFor("!!document.querySelector('.survey-page') && document.querySelector('.rail-item.current').dataset.index === '" + (ch + 1) + "'", 3000, "chapter " + (ch + 2));
    }
    step("quick survey: 52 questions across 7 chapters filled + autosaved (only name needed typing)");

    await waitFor("!!document.querySelector('.review-page')", 4000, "review page");
    const reviewText = await evalJs("document.querySelector('.review-main').innerText");
    const firstStat = await evalJs("document.querySelector('.stat-num').innerText.replace(/\\s+/g, '')");
    assert(reviewText.includes("最后一眼") && firstStat === "52/52", "review summary mismatch: " + firstStat);
    assert(await evalJs("!!document.querySelector('[data-action=generate]')"), "generate button not enabled after valid answers");
    await click('.portrait-card[data-portrait="drama"]', "drama style");
    await waitFor("document.querySelector('.portrait-card.active').dataset.portrait === 'drama'", 2000, "drama card active");
    await sleep(450);
    await shot("review-desktop.png");
    step("review page: validation summary + portrait style switch");

    // generate
    await click('[data-action="generate"]', "generate");
    await waitFor("!!document.querySelector('.generating-page')", 3000, "generating screen");
    step("generating screen appears");
    await waitFor("!!document.querySelector('.result-page')", 12000, "result page");
    assert(await evalJs("document.querySelector('.result-title-row h1').textContent.trim() === '陆知行'"), "result name mismatch");
    assert(await evalJs("document.querySelector('.result-prompt').textContent.includes('人格镜像')"), "full prompt not shown");
    await sleep(550);
    await evalJs("document.getElementById('toast-region').innerHTML = ''");
    await shot("result-desktop.png");

    // result tabs
    await click('[data-action="result-tab"][data-tab="short"]', "short tab");
    assert((await evalJs("document.querySelector('#result-panel').innerText")).includes("慢热、嘴硬心软"), "short prompt missing");
    await click('[data-action="result-tab"][data-tab="samples"]', "samples tab");
    assert((await evalJs("document.querySelectorAll('.voice-card').length")) === 4, "voice samples count mismatch");
    await click('[data-action="result-tab"][data-tab="json"]', "json tab");
    assert((await evalJs("document.querySelector('#result-panel').innerText")).includes('"system_prompt"'), "JSON tab missing system_prompt");
    await click('[data-action="result-tab"][data-tab="full"]', "full tab");
    step("result tabs: full / compact / voice samples / JSON");

    // copy + download
    try { await cdp.send("Browser.grantPermissions", { origin: app.url, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] }); } catch (e) { /* optional */ }
    await click('[data-action="copy-current"]', "copy");
    await sleep(250);
    const copyToast = await evalJs("document.getElementById('toast-region').innerText");
    assert(/已复制|复制失败/.test(copyToast), "copy produced no feedback: " + copyToast);
    let copied = false;
    try { copied = await evalJs("navigator.clipboard.readText().then(t => t.includes('人格镜像'))"); } catch (e) { copied = false; }
    console.log("    clipboard verified:", copied);
    try { await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir }); } catch (e) { /* optional */ }
    await click('[data-action="download-md"]', "download md");
    await sleep(900);
    let downloads = [];
    try { downloads = fs.readdirSync(downloadDir); } catch (e) { /* ignore */ }
    console.log("    downloads:", downloads.join(", ") || "(headless download not captured)");
    if (downloads.length) {
      const mdName = downloads.find((n) => n.endsWith(".md"));
      assert(mdName, "expected an .md download, got: " + downloads.join(", "));
      const mdText = fs.readFileSync(path.join(downloadDir, mdName), "utf8");
      assert(mdText.includes("## 完整人设词") && mdText.includes(SAMPLE_RESULT.system_prompt.slice(0, 20)), "downloaded markdown content mismatch");
      step("Markdown download written and content verified");
    }
    step("copy action gives feedback");

    // reload restores result from sessionStorage
    await cdp.send("Page.reload", { ignoreCache: true });
    await waitFor("document.readyState === 'complete' && !!window.__SOULPRINT__ && !!document.querySelector('.result-page')", 10000, "result restored after reload");
    assert(await evalJs("document.querySelector('.result-title-row h1').textContent.trim() === '陆知行'"), "result not restored after reload");
    step("refresh restores generated result from sessionStorage");

    // mobile screenshots: result, landing, survey
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await evalJs("window.scrollTo(0,0)");
    await sleep(350);
    await shot("result-mobile.png");
    const mobileOverflow = [];
    const checkOverflow = async (label) => {
      const ov = await evalJs("(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))()");
      if (ov.sw > ov.cw + 1) mobileOverflow.push(label + " scrollWidth " + ov.sw + " > clientWidth " + ov.cw);
    };
    await checkOverflow("result-mobile");
    await click('.brand', "brand home");
    await waitFor("!!document.querySelector('.landing-main')", 3000, "landing from result");
    await evalJs("window.scrollTo(0,0)");
    await sleep(350);
    await shot("landing-mobile.png");
    await checkOverflow("landing-mobile");
    await click('[data-action="start"]', "continue to survey");
    await waitFor("!!document.querySelector('.survey-page')", 3000, "survey mobile");
    await click('.rail-item[data-index="1"]', "voice chapter on mobile");
    await waitFor("document.querySelector('.rail-item.current').dataset.index === '1'", 3000, "chapter 2 mobile");
    await evalJs("window.scrollTo(0,0)");
    await sleep(300);
    await shot("survey-mobile.png");
    await checkOverflow("survey-mobile");
    const mobileChecks = await evalJs("(() => ({ chapters: document.querySelectorAll('.rail-item').length, options: document.querySelectorAll('.option').length, topbarW: document.querySelector('.topbar').getBoundingClientRect().width }))()");
    assert(mobileChecks.chapters === 7, "mobile rail items missing");
    assert(mobileOverflow.length === 0, "horizontal overflow on mobile: " + mobileOverflow.join("; "));
    step("mobile (390px): result / landing / survey render without horizontal overflow");

    // basic accessibility sanity: labeled inputs, buttons have text or aria-label
    const a11y = await evalJs("(() => { const bad = []; for (const b of document.querySelectorAll('button')) { if (!b.textContent.trim() && !b.getAttribute('aria-label') && !b.getAttribute('title')) bad.push(b.outerHTML.slice(0,80)); } for (const i of document.querySelectorAll('input[type=text], input[type=url], input[type=password], input[type=number], textarea')) { if (!i.id || !document.querySelector('label[for=\"' + i.id + '\"]')) bad.push('unlabeled ' + i.outerHTML.slice(0,80)); } return bad; })()");
    assert(a11y.length === 0, "unlabeled controls: " + a11y.join(" | "));
    step("basic accessibility sanity (button names, input labels)");

    // The key is intentionally kept only in the dedicated tab-scoped session slot.
    const leak = await evalJs("(() => { const secret = 'sk-e2e-secret'; if (document.body.innerText.includes(secret)) return 'body text'; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if ((localStorage.getItem(k) || '').includes(secret)) return 'localStorage:' + k; } for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); if (k !== 'soulprint.key.v1' && (sessionStorage.getItem(k) || '').includes(secret)) return 'sessionStorage:' + k; } return sessionStorage.getItem('soulprint.key.v1') === secret ? '' : 'dedicated session key slot missing'; })()");
    assert(!leak, "API key leaked: " + leak);
    step("API key lives only in its dedicated tab-scoped session slot; absent from answers, results, localStorage and page text");

    assert(consoleErrors.length === 0, "page exceptions: " + consoleErrors.join(" | "));
    assert(!app.log().includes("sk-e2e-secret"), "API key leaked into server logs");
    step("no uncaught page exceptions; server logs contain no API key");

    const used = upstream.requests.filter((r) => r.headers.authorization === "Bearer sk-e2e-secret");
    const genReq = used.find((r) => {
      const last = r.body.messages && r.body.messages[r.body.messages.length - 1];
      return last && String(last.content).includes("<survey>");
    });
    assert(genReq, "generation request not observed by mock upstream");
    assert(String(genReq.body.messages[1].content).includes("戏剧放大"), "selected portrait style not sent to model");
    assert(String(genReq.body.messages[1].content).includes("陆知行"), "answers not sent to model");
    assert(String(genReq.body.messages[0].content).includes("只输出一个合法的 JSON 对象"), "meta prompt not sent to model");
    assert(String(genReq.body.messages[0].content).includes("这份答卷以选择题为主"), "choice-first meta instruction missing");
    assert(String(genReq.body.messages[1].content).includes("### 平时发消息，一条通常多长？"), "choice answer digest missing");
    step("generation request contains meta prompt + answer digest + chosen style");

    console.log("\nE2E PASS · " + steps.length + " checks");
  } finally {
    try { if (cdp) cdp.ws.close(); } catch (e) { /* ignore */ }
    try { spawnSync("taskkill", ["/PID", String(browser.pid), "/T", "/F"], { stdio: "ignore" }); } catch (e) { /* ignore */ }
    try { app.child.kill(); } catch (e) { /* ignore */ }
    await sleep(350);
    try { await new Promise((resolve) => upstream.server.close(resolve)); } catch (e) { /* ignore */ }
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch (e) { /* ignore */ }
  }
}

main().catch((err) => { console.error("\nE2E FAILED: " + (err && err.stack || err)); process.exitCode = 1; });
