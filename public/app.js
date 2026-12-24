/* SOULPRINT · 人格拓印机 — browser app (no framework, no build step). */
(function () {
  "use strict";

  const E = window.SoulprintEngine;
  const V = window.SoulprintVoice;
  const Z = window.SoulprintZip;
  const app = document.getElementById("app");
  if (!E || !V || !Z || !app) {
    document.body.textContent = "加载失败：前端脚本没有找全。请通过项目自带的 server.mjs 打开。";
    return;
  }

  const LS_SURVEY = "soulprint.survey.v1";
  const LS_AI = "soulprint.ai.v1";
  const SS_KEY = "soulprint.key.v1";
  const SS_RESULT = "soulprint.result.v1";
  const LS_VOICE_SPEAKER = "soulprint.voice.speaker.v1";

  const DEFAULT_AI = {
    preset: "deepseek",
    format: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    apiKey: "",
    temperature: 0.7,
    maxOutputTokens: 6144,
  };

  const state = {
    screen: "landing",
    mode: "deep",
    answers: {},
    chapterIndex: 0,
    savedAt: 0,
    ai: Object.assign({}, DEFAULT_AI),
    managed: false,
    proxy: false,
    health: null,
    portrait: "faithful",
    result: null,
    resultWarning: "",
    resultTab: "full",
    resultMeta: null,
    generating: null,
    generationError: "",
    lastFocusBeforeDrawer: null,
    voice: { speaker: "", activePrompt: 0, clips: [], dbAvailable: true, lastSaved: null },
    embed: "",
    embedToken: "",
    chatEndpoint: "/api/chat",
    embedEngine: null,
  };

  try {
    const _embed = new URLSearchParams(location.search).get("embed") || "";
    if (_embed === "voice" || _embed === "persona") {
      state.embed = _embed;
      state.embedToken = new URLSearchParams(location.search).get("token") || "";
      document.documentElement.classList.add("embed-tool", "embed-" + _embed);
      document.body.classList.add("embed-tool", "embed-" + _embed);
      if (_embed === "voice") {
        state.screen = "voice";
      } else {
        state.proxy = true;
        state.chatEndpoint = "/api/toolbox/persona/chat";
      }
    }
  } catch (e) { /* ignore */ }

  let saveTimer = null;
  let genTicker = null;
  let toastTimer = null;
  const voiceUrls = [];
  const voiceRuntime = {
    recording: false,
    processing: false,
    exporting: false,
    starting: false,
    stream: null,
    recorder: null,
    chunks: [],
    startedAt: 0,
    timer: null,
    audioCtx: null,
    analyser: null,
    raf: null,
  };

  const $ = function (sel, root) { return (root || document).querySelector(sel); };
  const $$ = function (sel, root) { return Array.from((root || document).querySelectorAll(sel)); };

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function hhmm(ts) {
    const d = new Date(ts || Date.now());
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function fullDate(ts) {
    const d = new Date(ts || Date.now());
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") + " " + hhmm(d);
  }
  function scrollTop() {
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }
  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function toast(message, kind) {
    const region = document.getElementById("toast-region");
    if (!region) return;
    region.innerHTML = '<div class="toast ' + (kind || "info") + '">' + esc(message) + "</div>";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { region.innerHTML = ""; }, kind === "error" ? 5200 : 3200);
  }

  // ---------------------------------------------------------------------------
  // Storage
  // ---------------------------------------------------------------------------
  function loadStorage() {
    try {
      const raw = localStorage.getItem(LS_SURVEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved && saved.version === 1 && saved.answers && typeof saved.answers === "object" && !Array.isArray(saved.answers)) {
          state.answers = saved.answers;
          state.mode = saved.mode === "quick" ? "quick" : "deep";
          state.chapterIndex = Number.isInteger(saved.chapterIndex) ? saved.chapterIndex : 0;
          state.savedAt = Number(saved.updatedAt) || 0;
        }
      }
    } catch (e) { /* storage unavailable */ }

    try {
      const rawAi = localStorage.getItem(LS_AI);
      if (rawAi) {
        const a = JSON.parse(rawAi);
        if (a && typeof a === "object") {
          state.ai.preset = typeof a.preset === "string" ? a.preset : state.ai.preset;
          state.ai.format = E.FORMATS.includes(a.format) ? a.format : state.ai.format;
          state.ai.baseUrl = typeof a.baseUrl === "string" ? a.baseUrl : state.ai.baseUrl;
          state.ai.model = typeof a.model === "string" ? a.model : state.ai.model;
          if (typeof a.temperature === "number" && Number.isFinite(a.temperature)) state.ai.temperature = Math.min(1, Math.max(0, a.temperature));
          if (typeof a.maxOutputTokens === "number" && Number.isFinite(a.maxOutputTokens)) state.ai.maxOutputTokens = Math.min(32768, Math.max(256, Math.floor(a.maxOutputTokens)));
        }
      }
    } catch (e) { /* ignore */ }
    try {
      const k = sessionStorage.getItem(SS_KEY);
      if (k) state.ai.apiKey = k;
    } catch (e) { /* ignore */ }
    try {
      const rawResult = sessionStorage.getItem(SS_RESULT);
      if (rawResult) {
        const saved = JSON.parse(rawResult);
        if (saved && saved.result && typeof saved.result.system_prompt === "string") {
          state.result = saved.result;
          state.resultWarning = typeof saved.warning === "string" ? saved.warning : "";
          state.resultMeta = saved.meta || null;
          state.screen = "result";
        }
      }
    } catch (e) { /* ignore */ }
    try {
      const speaker = localStorage.getItem(LS_VOICE_SPEAKER);
      if (speaker) state.voice.speaker = speaker;
    } catch (e) { /* ignore */ }
  }

  function saveSurveySoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveSurveyNow, 300);
  }
  function saveSurveyNow() {
    clearTimeout(saveTimer);
    state.savedAt = Date.now();
    try {
      localStorage.setItem(LS_SURVEY, JSON.stringify({
        version: 1,
        mode: state.mode,
        answers: state.answers,
        chapterIndex: state.chapterIndex,
        updatedAt: state.savedAt,
      }));
    } catch (e) { /* ignore quota / privacy mode */ }
    updateSaveStatus();
  }
  function updateSaveStatus() {
    const el = document.getElementById("save-status");
    if (el) el.textContent = state.savedAt ? "已自动保存 " + hhmm(state.savedAt) : "进度自动保存";
  }
  function persistAi(ai) {
    state.ai = Object.assign({}, ai);
    try {
      localStorage.setItem(LS_AI, JSON.stringify({
        preset: state.ai.preset,
        format: state.ai.format,
        baseUrl: state.ai.baseUrl,
        model: state.ai.model,
        temperature: state.ai.temperature,
        maxOutputTokens: state.ai.maxOutputTokens,
      }));
    } catch (e) { /* ignore */ }
    try {
      if (state.ai.apiKey) sessionStorage.setItem(SS_KEY, state.ai.apiKey);
      else sessionStorage.removeItem(SS_KEY);
    } catch (e) { /* ignore */ }
  }
  function clearEverything() {
    clearTimeout(saveTimer);
    state.answers = {};
    state.chapterIndex = 0;
    state.savedAt = 0;
    state.result = null;
    state.resultWarning = "";
    state.resultMeta = null;
    state.generationError = "";
    state.generating = null;
    state.resultTab = "full";
    state.portrait = "faithful";
    try { localStorage.removeItem(LS_SURVEY); } catch (e) { /* ignore */ }
    try { sessionStorage.removeItem(SS_RESULT); } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // Shared render pieces
  // ---------------------------------------------------------------------------
  function engineChipState() {
    if (state.managed) return { cls: "ok", text: "站点引擎 · " + (state.ai.model || "托管") };
    if (E.isEngineConfigured(state.ai)) return { cls: "ok", text: "引擎 · " + (state.ai.model || "已接入") };
    return { cls: "warn", text: "接入 AI 引擎" };
  }
  function updateEngineChips() {
    const s = engineChipState();
    $$(".engine-chip").forEach(function (el) {
      el.classList.toggle("ok", s.cls === "ok");
      el.classList.toggle("warn", s.cls === "warn");
      const t = el.querySelector(".engine-text");
      if (t) t.textContent = s.text;
      el.title = state.managed ? "本站已托管 AI 引擎" : "配置 AI 引擎";
    });
  }
  function topbar(withSave) {
    const chip = engineChipState();
    return (
      '<header class="topbar">' +
        '<button type="button" class="brand" data-action="home" aria-label="人格拓印机，回到首页">' +
          '<span class="brand-seal" aria-hidden="true">拓</span>' +
          '<span class="brand-word">人格拓印机<small>SOULPRINT</small></span>' +
        "</button>" +
        '<div class="topbar-meta">' +
          (withSave ? '<span id="save-status" class="save-status" role="status">进度自动保存</span>' : "") +
          '<button type="button" class="engine-chip ' + chip.cls + '" data-action="open-engine" title="' + (state.managed ? "本站已托管 AI 引擎" : "配置 AI 引擎") + '">' +
            '<span class="status-dot" aria-hidden="true"></span><span class="engine-text">' + esc(chip.text) + "</span>" +
          "</button>" +
        "</div>" +
      "</header>"
    );
  }
  function footer() {
    return '<footer class="site-footer"><span>SOULPRINT · 人格拓印机</span><span>本地优先 · 你的回答只属于你</span></footer>';
  }

  function voiceTotalDuration() {
    return state.voice.clips.reduce(function (sum, c) { return sum + (Number(c.durationSec) || 0); }, 0);
  }
  function voiceBannerHtml() {
    const count = state.voice.clips.length;
    const saved = count ? "已在本机保存 " + count + " 段 · " + formatDuration(voiceTotalDuration()) : "可选模块 · 需麦克风或已有录音";
    return '<section class="voice-banner" aria-labelledby="voice-banner-title">' +
      '<div class="voice-banner-copy"><p class="kicker">OPTIONAL · VOICE IMPRINT</p><h2 id="voice-banner-title">想把声音也一起拓下来？</h2>' +
      '<p>给有条件录很多段语音的人：28 道录音题，覆盖日常、叙事、情绪和语速；也可以直接上传已有音频。工具在本地整理成单声道 WAV 样本包，交给你选择的声音克隆 AI 使用。</p>' +
      '<div class="voice-banner-tags"><span>本地处理</span><span>24 kHz WAV</span><span>不上传服务器</span><span>' + esc(saved) + "</span></div></div>" +
      '<div class="voice-banner-action"><button type="button" class="btn ghost" data-action="open-voice">进入声音采样室 →</button></div></section>';
  }

  // ---------------------------------------------------------------------------
  // Landing
  // ---------------------------------------------------------------------------
  function landingHtml() {
    const savedVisible = E.countAnswered(state.mode, state.answers);
    const anySaved = E.countAnswered("deep", state.answers) > 0;
    const chapterCount = E.getChapters("deep").length;
    const modeCards = Object.values(E.MODES).map(function (m) {
      const stats = E.getModeStats(m.id);
      const active = state.mode === m.id;
      return (
        '<button type="button" class="mode-card' + (active ? " active" : "") + '" data-action="set-mode" data-mode="' + m.id + '" aria-pressed="' + active + '">' +
          '<span class="mode-top"><span class="mode-radio" aria-hidden="true"></span><span class="mode-en">' + esc(m.english) + '</span><span class="mode-time">' + esc(m.minutes) + "</span></span>" +
          '<span class="mode-body"><strong>' + esc(m.label) + "</strong><span>" + esc(m.desc) + "</span></span>" +
          '<span class="mode-foot">' + stats.questions + " 道题 · " + stats.required + " 道必答" + (m.id === "deep" ? " · 推荐" : "") + "</span>" +
        "</button>"
      );
    }).join("");

    const primaryLabel = anySaved ? "继续上次答卷" + (savedVisible ? " · 已答 " + savedVisible + " 题" : "") : "开始拓印 →";
    const cta =
      '<div class="cta-row">' +
        '<button type="button" class="btn primary large" data-action="start">' + primaryLabel + ' <span aria-hidden="true">→</span></button>' +
        (anySaved ? '<button type="button" class="btn ghost" data-action="restart">清空，重新开始</button>' : "") +
        (state.result ? '<button type="button" class="btn ghost" data-action="view-result">查看上次结果</button>' : "") +
      "</div>" +
      (anySaved ? '<p class="cta-note">上次选到一半也没关系，进度已经替你存好了。</p>' : '<p class="cta-note">不需要注册。除了称呼，几乎全是选择题，点选就能答，其余都可以跳过。</p>');

    return (
      '<div class="landing page">' +
        topbar(false) +
        '<main class="landing-main">' +
          '<section class="hero">' +
            '<div class="hero-copy">' +
              '<p class="eyebrow"><span class="eyebrow-dot"></span>SOULPRINT / PERSONA IMPRINT</p>' +
              '<h1>把「你」，<br><span class="hl">写成一份提示词<em>。</em></span></h1>' +
              '<p class="lede">这里不测星座，也不贴 MBTI 标签。我们把你真实会选的回答、说话习惯、在乎的东西和讨厌的边界，交给 AI 提炼成一份能直接使用的人格 prompt。</p>' +
              '<div class="hero-facts"><span>' + chapterCount + ' 个章节</span><span>几乎全是选择题</span><span>自动保存</span><span>可导出 Markdown</span></div>' +
            "</div>" +
            '<aside class="specimen" aria-hidden="true">' +
              '<div class="specimen-shadow"></div>' +
              '<div class="specimen-card">' +
                '<div class="specimen-top"><span>SPECIMEN / 0001</span><span class="mini-seal">样本</span></div>' +
                '<p class="specimen-quote">“嘴上说随便，<br>其实心里早就有答案。”</p>' +
                '<div class="specimen-rule"></div>' +
                '<div class="specimen-row"><span>语言指纹</span><div class="bars"><i></i><i></i><i></i><i></i><i></i></div></div>' +
                '<div class="specimen-row"><span>情绪浓度</span><div class="bars"><i></i><i></i><i></i><i></i><i class="dim"></i></div></div>' +
                '<div class="specimen-row"><span>嘴硬指数</span><div class="bars"><i></i><i></i><i></i><i></i><i></i></div></div>' +
                '<div class="specimen-tags"><span>#嘴硬心软</span><span>#慢热</span><span>#深夜回血</span></div>' +
                '<div class="specimen-foot"><span>人格镜像</span><span>由真实回答提炼</span></div>' +
              "</div>" +
            "</aside>" +
          "</section>" +

          '<section class="mode-section" aria-labelledby="mode-heading">' +
            '<div class="section-head"><p class="kicker">CHOOSE YOUR DEPTH</p><h2 id="mode-heading">这次，想被了解多深？</h2></div>' +
            '<div class="mode-grid">' + modeCards + "</div>" +
          "</section>" +

          '<section class="start-band">' + cta + "</section>" +

          voiceBannerHtml() +

          '<section class="how-section" aria-labelledby="how-heading">' +
            '<div class="section-head"><p class="kicker">HOW IT WORKS</p><h2 id="how-heading">三步，留下一个更像你的镜像</h2></div>' +
            '<div class="how-grid">' +
              '<article class="how-card"><span class="how-no">01</span><h3>回答问题</h3><p>几乎全是选择题，能选就不写。情境题里挑出你最可能说出口的那句话，按直觉选。</p></article>' +
              '<article class="how-card"><span class="how-no">02</span><h3>AI 提炼</h3><p>接入你自己的模型 API。它读你的选择、情境反应和少量原话，把它们写成可执行的人格指令。</p></article>' +
              '<article class="how-card"><span class="how-no">03</span><h3>拿走提示词</h3><p>得到完整版、轻量版、语感示例和 Markdown。可以贴进 AstrBot，也能给任何 AI 当 system prompt。</p></article>' +
            "</div>" +
          "</section>" +
        "</main>" +
        footer() +
      "</div>"
    );
  }

  // ---------------------------------------------------------------------------
  // Survey
  // ---------------------------------------------------------------------------
  function qValue(id) { return state.answers[id]; }
  function badgeHtml(q) {
    return q.required ? '<span class="badge required">必答</span>' : "";
  }
  function renderQuestion(q, index) {
    const value = qValue(q.id);
    const num = String(index + 1).padStart(2, "0");
    const label = esc(q.label);
    let control = "";
    if (q.type === "text" || q.type === "textarea") {
      const attrs = 'id="input-' + q.id + '" data-qid="' + q.id + '" name="' + q.id + '" maxlength="' + (q.maxLength || 400) + '" placeholder="' + esc(String(q.placeholder || "").replace(/\s*\n\s*/g, " ↵ ")) + '"' + (q.required ? " required" : "");
      if (q.type === "textarea") {
        control = '<textarea class="text-control" ' + attrs + ' rows="' + (q.rows || 3) + '">' + esc(typeof value === "string" ? value : "") + "</textarea>";
      } else {
        control = '<input class="text-control single-line" type="text" ' + attrs + ' value="' + esc(typeof value === "string" ? value : "") + '" autocomplete="off">';
      }
    } else if (q.type === "single") {
      const options = q.options.map(function (o) {
        const sel = value === o;
        return '<button type="button" class="option' + (sel ? " selected" : "") + '" role="radio" aria-checked="' + sel + '" data-action="choose-single" data-qid="' + q.id + '" data-value="' + esc(o) + '"><span class="opt-mark" aria-hidden="true"></span><span>' + esc(o) + "</span></button>";
      }).join("");
      control = '<div class="options' + (q.options.length >= 12 ? " dense" : "") + '" role="radiogroup" aria-label="' + label + '">' + options + "</div>";
    } else if (q.type === "multi") {
      const arr = Array.isArray(value) ? value : [];
      const options = q.options.map(function (o) {
        const sel = arr.includes(o);
        return '<button type="button" class="option' + (sel ? " selected" : "") + '" aria-pressed="' + sel + '" data-action="choose-multi" data-qid="' + q.id + '" data-value="' + esc(o) + '"><span class="opt-mark" aria-hidden="true"></span><span>' + esc(o) + "</span></button>";
      }).join("");
      control = '<div class="options' + (q.options.length >= 12 ? " dense" : "") + '" role="group" aria-label="' + label + '">' + options + "</div>" +
        '<div class="select-meter"><span id="count-' + q.id + '">已选 ' + arr.length + " / " + q.maxSelect + "</span></div>";
    } else if (q.type === "scale") {
      const dots = [1, 2, 3, 4, 5].map(function (n) {
        const sel = value === n;
        const aria = n === 1 ? "完全偏向：" + q.left : n === 2 ? "偏向：" + q.left : n === 3 ? "两边差不多，看情况" : n === 4 ? "偏向：" + q.right : "完全偏向：" + q.right;
        return '<button type="button" class="scale-dot' + (sel ? " selected" : "") + (n === 3 ? " mid" : "") + '" role="radio" aria-checked="' + sel + '" aria-label="' + esc(aria) + '" title="' + esc(aria) + '" data-action="choose-scale" data-qid="' + q.id + '" data-value="' + n + '">' + n + "</button>";
      }).join("");
      control = '<div class="scale-block">' +
        '<div class="scale-labels"><span>' + esc(q.left) + "</span><span>" + esc(q.right) + "</span></div>" +
        '<div class="scale-track" role="radiogroup" aria-label="' + label + '"><span class="scale-line" aria-hidden="true"></span>' + dots + "</div>" +
        '<div class="scale-legend"><span>完全偏左</span><span>看情况</span><span>完全偏右</span></div>' +
      "</div>";
    }
    return (
      '<div class="question" id="q-' + q.id + '" data-qid="' + q.id + '">' +
        '<div class="q-head"><span class="q-num" aria-hidden="true">' + num + '</span><div class="q-copy">' +
          '<label class="q-label"' + (q.type === "text" || q.type === "textarea" ? ' for="input-' + q.id + '"' : "") + ">" + label + badgeHtml(q) + "</label>" +
          (q.hint ? '<p class="q-hint">' + esc(q.hint) + "</p>" : "") +
        "</div></div>" +
        '<div class="q-control">' + control + "</div>" +
        '<div class="q-error" id="err-' + q.id + '" role="alert" hidden></div>' +
      "</div>"
    );
  }

  function surveyHtml() {
    const chapters = E.getChapters(state.mode);
    state.chapterIndex = Math.max(0, Math.min(state.chapterIndex, chapters.length - 1));
    const idx = state.chapterIndex;
    const ch = chapters[idx];
    const allQuestions = E.getQuestions(state.mode);
    const answered = E.countAnswered(state.mode, state.answers);
    const rail = chapters.map(function (c, i) {
      const done = c.questions.filter(function (q) { return E.hasAnswer(q, state.answers[q.id]); }).length;
      const all = done === c.questions.length;
      return (
        '<button type="button" class="rail-item' + (i === idx ? " current" : "") + (all ? " done" : "") + '" data-action="goto-chapter" data-index="' + i + '" data-rail-index="' + i + '">' +
          '<span class="rail-no">' + c.no + '</span><span class="rail-title">' + esc(c.title) + '</span><span class="rail-count">' + (all ? "✓" : done + "/" + c.questions.length) + "</span>" +
        "</button>"
      );
    }).join("");
    const questions = ch.questions.map(function (q, i) { return renderQuestion(q, i); }).join("");
    const isFirst = idx === 0;
    const isLast = idx === chapters.length - 1;
    return (
      '<div class="survey-page page">' +
        topbar(true) +
        '<div class="progress-strip"><div class="progress-inner">' +
          '<span class="progress-text" id="progress-text">已完成 ' + answered + " / " + allQuestions.length + '</span>' +
          '<div class="progress-track" role="progressbar" aria-label="答卷完成度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(answered / Math.max(1, allQuestions.length) * 100) + '" id="progress-bar"><div class="progress-fill" id="progress-fill" style="width:' + (answered / Math.max(1, allQuestions.length) * 100) + '%"></div></div>' +
          '<span class="progress-pct" id="progress-pct">' + Math.round(answered / Math.max(1, allQuestions.length) * 100) + "%</span>" +
        "</div></div>" +
        '<div class="survey-layout">' +
          '<aside class="chapter-rail" aria-label="采样目录"><p class="rail-heading">采样目录 <span>' + esc(E.MODES[state.mode].label) + "</span></p>" + rail +
            '<p class="rail-note">不必一次写完。<br>答案自动保存在这台设备。</p>' +
          "</aside>" +
          '<main class="survey-main">' +
            '<header class="chapter-head">' +
              '<div class="chapter-no" aria-hidden="true">' + ch.no + "</div>" +
              '<div class="chapter-head-copy"><p class="kicker">CHAPTER ' + ch.no + " / " + String(chapters.length).padStart(2, "0") + " · " + esc(ch.kicker) + "</p>" +
                "<h1>" + esc(ch.title) + "</h1><p class=\"chapter-sub\">" + esc(ch.subtitle) + "</p></div>" +
            "</header>" +
            '<div class="question-list">' + questions + "</div>" +
            '<nav class="survey-nav" aria-label="章节导航">' +
              (isFirst ? '<span class="nav-spacer" aria-hidden="true"></span>' : '<button type="button" class="btn ghost nav-prev" data-action="prev">← 上一章</button>') +
              '<button type="button" class="btn primary nav-next" data-action="next">' + (isLast ? "检查答卷 →" : "下一章 →") + "</button>" +
            "</nav>" +
            '<p class="nav-note">当前：第 ' + (idx + 1) + " / " + chapters.length + " 章 · " + esc(ch.title) + " · 除标注「必答」外都可以跳过</p>" +
          "</main>" +
        "</div>" +
        footer() +
      "</div>"
    );
  }

  function updateProgressUI() {
    if (state.screen !== "survey") return;
    const chapters = E.getChapters(state.mode);
    const all = E.getQuestions(state.mode);
    const answered = E.countAnswered(state.mode, state.answers);
    const pct = Math.round(answered / Math.max(1, all.length) * 100);
    const fill = document.getElementById("progress-fill");
    const pctEl = document.getElementById("progress-pct");
    const txt = document.getElementById("progress-text");
    const bar = document.getElementById("progress-bar");
    if (fill) fill.style.width = pct + "%";
    if (pctEl) pctEl.textContent = pct + "%";
    if (txt) txt.textContent = "已完成 " + answered + " / " + all.length;
    if (bar) bar.setAttribute("aria-valuenow", String(pct));
    $$(".rail-item").forEach(function (el) {
      const i = Number(el.dataset.railIndex);
      const ch = chapters[i];
      if (!ch) return;
      const done = ch.questions.filter(function (q) { return E.hasAnswer(q, state.answers[q.id]); }).length;
      const isDone = done === ch.questions.length;
      el.classList.toggle("done", isDone);
      const c = el.querySelector(".rail-count");
      if (c) c.textContent = isDone ? "✓" : done + "/" + ch.questions.length;
    });
    updateSaveStatus();
  }

  function showQuestionError(q, message) {
    const box = document.getElementById("err-" + q.id);
    const wrap = document.getElementById("q-" + q.id);
    if (box) { box.textContent = message; box.hidden = false; }
    if (wrap) wrap.classList.add("has-error");
  }
  function clearQuestionError(q) {
    const box = document.getElementById("err-" + q.id);
    const wrap = document.getElementById("q-" + q.id);
    if (box) { box.hidden = true; box.textContent = ""; }
    if (wrap) wrap.classList.remove("has-error");
  }
  function validateChapter(ch) {
    const missingRequired = ch.questions.filter(function (q) { return q.required && !E.hasAnswer(q, state.answers[q.id]); });
    if (!missingRequired.length) return true;
    missingRequired.forEach(function (q) { showQuestionError(q, q.id === "name" ? "留个称呼再继续吧，不然这份拓印不知道要署谁的名。" : "这段是必答的语料——随手回两句就好，不用写得好。"); });
    const first = missingRequired[0];
    const wrap = document.getElementById("q-" + first.id);
    if (wrap) wrap.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
    const input = document.getElementById("input-" + first.id);
    if (input) setTimeout(function () { try { input.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 50);
    toast("还有一道必答题没写", "error");
    return false;
  }

  // ---------------------------------------------------------------------------
  // Review
  // ---------------------------------------------------------------------------
  function engineSummaryHtml() {
    const ready = engineReady();
    let title = "";
    let sub = "";
    if (state.embed === "persona") {
      const en = state.embedEngine || {};
      if (ready) {
        title = "使用 ATiLink 当前模型 · " + (en.model || state.ai.model || "");
        sub = "直接复用左侧「模型」里配置的服务商与 API Key，不用在这里再填；生成不写入聊天记录";
      } else {
        title = "ATiLink 还没有配置模型";
        sub = en.error || "请先到 ATiLink 左侧「模型」里选择服务商并填写 API Key，再回来生成";
      }
      return '<section class="engine-summary' + (ready ? " ready" : " missing") + '">' +
        '<div class="engine-summary-main"><span class="status-dot" aria-hidden="true"></span><div><strong>' + esc(title) + '</strong><p>' + esc(sub) + "</p></div></div>" +
        (ready ? "" : '<button type="button" class="btn ghost small" data-action="embed-model-help">怎么配置？</button>') +
      "</section>";
    }
    if (state.managed) {
      title = "站点托管引擎";
      sub = "模型：" + (state.ai.model || "托管") + " · 密钥保存在服务端，你不需要填写";
    } else if (ready) {
      let host = "";
      try { host = new URL(state.ai.baseUrl).host; } catch (e) { host = state.ai.baseUrl; }
      title = "已接入 · " + state.ai.model;
      sub = (state.ai.format === "openai" ? "OpenAI 兼容" : state.ai.format === "anthropic" ? "Anthropic" : "Gemini") + " · " + host;
    } else if (state.ai.model && state.ai.baseUrl) {
      title = "还差 API Key";
      sub = "远程模型需要一个密钥；本地模型（localhost）可以留空";
    } else {
      title = "还没有接入 AI 引擎";
      sub = "点这里填一个 API Key、Base URL 和模型名称";
    }
    return '<section class="engine-summary' + (ready ? " ready" : " missing") + '">' +
      '<div class="engine-summary-main"><span class="status-dot" aria-hidden="true"></span><div><strong>' + esc(title) + '</strong><p>' + esc(sub) + "</p></div></div>" +
      '<button type="button" class="btn ghost small" data-action="open-engine">' + (ready ? "修改引擎" : "配置引擎") + "</button>" +
    "</section>";
  }

  function reviewHtml() {
    const validation = E.validateForGeneration(state.mode, state.answers);
    const ready = engineReady();
    const pct = Math.round(validation.answered / Math.max(1, validation.total) * 100);
    const portraitCards = Object.values(E.PORTRAIT_MODES).map(function (m) {
      const active = state.portrait === m.id;
      return '<button type="button" class="portrait-card' + (active ? " active" : "") + '" data-action="set-portrait" data-portrait="' + m.id + '" aria-pressed="' + active + '">' +
        '<span class="portrait-top"><span class="mode-radio" aria-hidden="true"></span><strong>' + esc(m.label) + '</strong><span class="mini-tag">' + esc(m.tag) + "</span></span>" +
        '<span class="portrait-desc">' + esc(m.desc) + "</span></button>";
    }).join("");
    const missingBox = validation.ok ? "" :
      '<div class="notice warn" role="alert"><strong>还差一点点，才能开始拓印</strong><ul>' + validation.errors.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul>" +
        '<div class="notice-actions"><button type="button" class="btn ghost small" data-action="goto-chapter" data-index="0">去第 01 章</button><button type="button" class="btn ghost small" data-action="goto-chapter" data-index="1">去第 02 章</button></div></div>';
    const errorBox = state.generationError ? '<div class="notice error" role="alert"><strong>这次没有生成成功</strong><p>' + esc(state.generationError) + "</p></div>" : "";
    let primary;
    if (!validation.ok) {
      primary = '<button type="button" class="btn primary large" disabled>还差一点，补完就能生成</button>';
    } else if (!ready) {
      primary = state.embed === "persona"
        ? '<button type="button" class="btn primary large" data-action="embed-model-help">去 ATiLink 配置模型</button>'
        : '<button type="button" class="btn primary large" data-action="open-engine">先接入 AI 引擎 →</button>';
    } else {
      primary = '<button type="button" class="btn primary large" data-action="generate">生成人格提示词 →</button>';
    }
    return (
      '<div class="review-page page">' +
        topbar(false) +
        '<main class="review-main">' +
          '<header class="review-head"><p class="kicker">FINAL CHECK</p><h1>最后一眼，然后落印。</h1><p class="lede">这些回答只存在这台设备的浏览器里。点下生成后，整理好的答卷会发送给你配置的 AI 服务，用来写人格提示词。</p></header>' +
          errorBox +
          '<div class="stat-grid">' +
            '<div class="stat-card"><span class="stat-num">' + validation.answered + '<small>/' + validation.total + '</small></span><span class="stat-label">已答题数</span></div>' +
            '<div class="stat-card"><span class="stat-num">' + validation.chars + "</span><span class=\"stat-label\">写下的字数</span></div>" +
            '<div class="stat-card"><span class="stat-num">' + pct + '<small>%</small></span><span class="stat-label">采样完整度</span></div>' +
          "</div>" +
          missingBox +
          '<section class="review-section"><div class="review-section-head"><span class="step-chip">A</span><div><h2>给这份拓印定个调</h2><p>同一个人的不同切面。拿不准就用写实复刻。</p></div></div><div class="portrait-grid">' + portraitCards + "</div></section>" +
          '<section class="review-section"><div class="review-section-head"><span class="step-chip">B</span><div><h2>确认引擎</h2><p>模型只负责把你的回答提炼成人设词，不会拿走你的答卷。</p></div></div>' + engineSummaryHtml() + "</section>" +
          '<div class="review-actions">' + primary +
            '<button type="button" class="btn ghost" data-action="goto-chapter" data-index="' + (E.getChapters(state.mode).length - 1) + '">← 再改改回答</button>' +
            '<button type="button" class="text-btn" data-action="export-answers">导出答卷 JSON</button>' +
          "</div>" +
          '<p class="review-footnote">生成通常需要 15–120 秒，取决于模型速度和答卷长度。结果只保存在当前标签页和你的下载文件里。</p>' +
        "</main>" +
        footer() +
      "</div>"
    );
  }

  // ---------------------------------------------------------------------------
  // Generating
  // ---------------------------------------------------------------------------
  const GEN_STATUS_LINES = [
    "正在读你说话的语气……",
    "在标点、停顿和口癖里找指纹……",
    "分辨哪一句是在嘴硬……",
    "把你没说出口的那半句补全……",
    "小心地，不把你写成另一个人……",
    "落款，拓印。",
  ];
  function generatingHtml() {
    return (
      '<div class="generating-page page">' +
        topbar(false) +
        '<main class="generating-main">' +
          '<div class="imprint-anim" aria-hidden="true"><span class="imprint-ring"></span><span class="imprint-ring delay"></span><span class="imprint-word">拓</span></div>' +
          '<p class="kicker">IMPRINTING · PLEASE WAIT</p>' +
          "<h1>正在拓印…</h1>" +
          '<p class="gen-status" id="gen-status">' + esc(GEN_STATUS_LINES[0]) + "</p>" +
          '<p class="gen-meta"><span id="gen-elapsed">0s</span> · ' + esc(state.ai.model || "AI") + " · 不必守着，它会在完成后出现</p>" +
          '<button type="button" class="btn ghost small" data-action="cancel-generate">取消生成</button>' +
        "</main>" +
        footer() +
      "</div>"
    );
  }

  function startGenTicker(startedAt) {
    stopGenTicker();
    genTicker = setInterval(function () {
      const elapsed = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
      const elapsedEl = document.getElementById("gen-elapsed");
      const statusEl = document.getElementById("gen-status");
      if (elapsedEl) elapsedEl.textContent = elapsed + "s";
      if (statusEl) statusEl.textContent = GEN_STATUS_LINES[Math.floor(elapsed / 3.2) % GEN_STATUS_LINES.length];
    }, 500);
  }
  function stopGenTicker() {
    if (genTicker) { clearInterval(genTicker); genTicker = null; }
  }

  // ---------------------------------------------------------------------------
  // Result
  // ---------------------------------------------------------------------------
  function portraitLabel(id) {
    return E.PORTRAIT_MODES[id] ? E.PORTRAIT_MODES[id].label : "写实复刻";
  }
  function resultPromptText(tab) {
    const r = state.result;
    if (!r) return "";
    if (tab === "full") return r.system_prompt || "";
    if (tab === "short") return r.compact_prompt || "";
    if (tab === "samples") return (r.voice_samples || []).join("\n\n");
    if (tab === "json") return JSON.stringify(r, null, 2);
    return "";
  }
  function renderResultPanel() {
    const r = state.result;
    if (!r) return "";
    const tab = state.resultTab;
    if (tab === "full") {
      return '<div class="panel-meta"><span class="mono">' + r.system_prompt.length + ' 字</span><span>可直接粘贴进 AstrBot 的「人格」系统提示词，或任意 AI 的 system prompt</span></div><div class="prompt-scroll"><pre class="result-prompt">' + esc(r.system_prompt) + "</pre></div>";
    }
    if (tab === "short") {
      return '<div class="panel-meta"><span class="mono">' + r.compact_prompt.length + ' 字</span><span>给上下文预算敏感的场合：先用轻量版，必要时再喂完整版</span></div><div class="prompt-scroll"><pre class="result-prompt short">' + esc(r.compact_prompt) + "</pre></div>";
    }
    if (tab === "samples") {
      const arr = r.voice_samples || [];
      if (!arr.length) return '<div class="empty-state">这次模型没有返回语感样本。完整人设词里仍然有口吻规则，可以直接使用，也可以点「重生成」再试一次。</div>';
      return '<div class="panel-meta"><span class="mono">' + arr.length + ' 条</span><span>AI 按你的语料仿写的语感示例，用来检查「像不像」；它们不是本人原话</span></div><div class="voice-grid">' + arr.map(function (s, i) {
        return '<div class="voice-card"><span class="voice-no">0' + (i + 1) + '</span><p>' + esc(s).replace(/\n/g, "<br>") + "</p></div>";
      }).join("") + "</div>";
    }
    if (tab === "json") {
      return '<div class="panel-meta"><span class="mono">JSON</span><span>机器可读的完整结果，方便自己写脚本接入</span></div><div class="prompt-scroll"><pre class="result-prompt result-json">' + esc(JSON.stringify(r, null, 2)) + "</pre></div>";
    }
    return "";
  }
  const RESULT_TABS = [
    { id: "full", label: "完整人设词" },
    { id: "short", label: "轻量版" },
    { id: "samples", label: "语感样本" },
    { id: "json", label: "JSON" },
  ];
  function resultHtml() {
    const r = state.result;
    if (!r) return landingHtml();
    const meta = state.resultMeta || {};
    const keywords = Array.isArray(r.keywords) ? r.keywords : [];
    const tagline = r.tagline || "一份由你的真实回答，拓印出来的人格镜像。";
    const tabs = RESULT_TABS.map(function (t) {
      const active = state.resultTab === t.id;
      return '<button type="button" class="result-tab' + (active ? " active" : "") + '" role="tab" id="tab-' + t.id + '" aria-selected="' + active + '" aria-controls="result-panel" data-action="result-tab" data-tab="' + t.id + '">' + t.label + "</button>";
    }).join("");
    const copyLabel = state.resultTab === "full" ? "复制完整人设词" : state.resultTab === "short" ? "复制轻量版" : state.resultTab === "samples" ? "复制全部样本" : "复制 JSON";
    return (
      '<div class="result-page page">' +
        topbar(false) +
        '<main class="result-main">' +
          '<header class="result-hero">' +
            '<div class="result-heading">' +
              '<p class="kicker">IMPRINT COMPLETE · ' + esc(portraitLabel(meta.portrait || state.portrait)) + " · " + esc(meta.mode === "quick" ? "速写版" : "深描版") + "</p>" +
              '<div class="result-title-row"><h1>' + esc(r.name) + '</h1><span class="result-seal" aria-hidden="true">已拓印<small>SOULPRINT</small></span></div>' +
              '<p class="result-tagline">' + esc(tagline) + "</p>" +
              (keywords.length ? '<ul class="keyword-list" aria-label="人格关键词">' + keywords.map(function (k) { return "<li>" + esc(k) + "</li>"; }).join("") + "</ul>" : "") +
              '<p class="result-meta">' + esc(fullDate(meta.at || Date.now())) + " · " + esc(meta.model || state.ai.model || "AI") + "</p>" +
            "</div>" +
          "</header>" +
          (state.resultWarning ? '<details class="notice warn small" open><summary>生成提示</summary><p>' + esc(state.resultWarning) + "</p></details>" : "") +
          '<section class="result-console">' +
            '<div class="result-tabs" role="tablist" aria-label="人设词版本">' + tabs + "</div>" +
            '<div class="result-panel" id="result-panel" role="tabpanel" aria-labelledby="tab-' + state.resultTab + '">' + renderResultPanel() + "</div>" +
          "</section>" +
          '<div class="result-actions">' +
            '<button type="button" class="btn primary" data-action="copy-current">' + copyLabel + "</button>" +
            '<button type="button" class="btn ghost" data-action="download-md">下载 Markdown</button>' +
            '<button type="button" class="btn ghost" data-action="download-txt">只下载完整人设词</button>' +
            '<button type="button" class="btn ghost" data-action="download-json">下载 JSON</button>' +
            '<button type="button" class="btn ghost" data-action="regenerate">同样设定，重生成</button>' +
          "</div>" +
          '<p class="result-hint">建议先通读一遍：删掉不想暴露的细节，补上它猜错的地方。人设词越改越像你。要换风格，点下面的「回到审阅」。</p>' +
          '<div class="result-foot-actions"><button type="button" class="text-btn" data-action="edit-brief">← 回到审阅，调整风格</button><button type="button" class="text-btn" data-action="open-voice">继续录声音样本（可选）→</button><button type="button" class="text-btn" data-action="home">回到首页</button><button type="button" class="text-btn danger" data-action="restart">清空答卷，再做一份</button></div>' +
        "</main>" +
        footer() +
      "</div>"
    );
  }
  function updateResultTabUI() {
    $$(".result-tab").forEach(function (el) {
      const active = el.dataset.tab === state.resultTab;
      el.classList.toggle("active", active);
      el.setAttribute("aria-selected", String(active));
    });
    const panel = document.getElementById("result-panel");
    if (panel) {
      panel.innerHTML = renderResultPanel();
      panel.setAttribute("aria-labelledby", "tab-" + state.resultTab);
    }
    const copyBtn = $('[data-action="copy-current"]');
    if (copyBtn) {
      copyBtn.textContent = state.resultTab === "full" ? "复制完整人设词" : state.resultTab === "short" ? "复制轻量版" : state.resultTab === "samples" ? "复制全部样本" : "复制 JSON";
    }
  }

  function buildMarkdown(r, meta) {
    const lines = [];
    lines.push("# " + (r.name || "未命名的人格") + " · 人格提示词", "");
    if (r.tagline) lines.push("> " + r.tagline, "");
    if (Array.isArray(r.keywords) && r.keywords.length) lines.push("**关键词：** " + r.keywords.join(" · "), "");
    lines.push("生成时间：" + fullDate(meta && meta.at) + "　风格：" + portraitLabel(meta && meta.portrait) + "　模型：" + ((meta && meta.model) || state.ai.model || ""), "");
    lines.push("---", "", "## 完整人设词", "", "````text", r.system_prompt || "", "````", "");
    lines.push("## 轻量版", "", "````text", r.compact_prompt || "", "````", "");
    lines.push("## 语感样本（AI 仿写，非本人原话）", "");
    if (Array.isArray(r.voice_samples) && r.voice_samples.length) {
      r.voice_samples.forEach(function (s) { lines.push("- " + String(s).replace(/\r?\n/g, " / ")); });
    } else {
      lines.push("（本次模型没有返回语感样本）");
    }
    lines.push("", "---", "", "由 SOULPRINT · 人格拓印机根据本人答卷生成。请通读后使用。", "");
    return lines.join("\n");
  }
  function safeFilename(name) {
    return String(name || "persona").replace(/[\\/:*?"<>|\r\n\t]/g, "_").replace(/\s+/g, " ").trim().slice(0, 40) || "persona";
  }
  function downloadFile(filename, content, mime) {
    try {
      const blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch (e) { return false; }
  }
  async function copyText(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fall through to legacy path */ }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      ta.style.top = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  // ---------------------------------------------------------------------------
  // AI calls
  // ---------------------------------------------------------------------------
  function engineReady() {
    if (state.embed === "persona") return !!(state.embedEngine && state.embedEngine.configured);
    return state.managed || E.isEngineConfigured(state.ai);
  }
  function normalizeAiError(err) {
    const m = err && err.message ? err.message : String(err || "未知错误");
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) {
      return "浏览器没能连上 AI 服务。可能是跨域（CORS）限制或网络不通：请用项目自带的 server.mjs 启动后再试，或换一个支持浏览器直连的接口。";
    }
    return m;
  }
  async function fetchJsonWithTimeout(url, init, timeoutMs, externalSignal) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(function () { timedOut = true; controller.abort(); }, timeoutMs);
    const onAbort = function () { controller.abort(); };
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener("abort", onAbort);
    }
    try {
      const res = await fetch(url, Object.assign({}, init, { signal: controller.signal }));
      const rawText = await res.text();
      let json = null;
      try { json = JSON.parse(rawText); } catch (e) { /* not JSON */ }
      return { res: res, text: rawText, json: json };
    } catch (err) {
      if (timedOut) { const e = new Error("请求超时，请稍后重试或换一个更快的模型"); e.name = "TimeoutError"; throw e; }
      throw err;
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
    }
  }

  async function callDirect(messages, opts, signal) {
    let compat = false;
    // Direct mode only: the Node proxy performs the same compatibility retry server-side.
    for (let attempt = 0; attempt < 2; attempt++) {
      let built;
      try {
        built = E.buildProviderRequest(state.ai.format, state.ai, messages, Object.assign({}, opts, { direct: true, compat: compat }));
      } catch (err) { throw new Error(err.message); }
      let out;
      try {
        out = await fetchJsonWithTimeout(built.url, { method: "POST", headers: built.headers, body: JSON.stringify(built.body) }, 185000, signal);
      } catch (err) {
        if (err && (err.name === "AbortError" && signal && signal.aborted)) throw err;
        if (err && err.name === "TimeoutError") throw err;
        throw new Error(normalizeAiError(err));
      }
      const data = out.json != null ? out.json : out.text;
      if (!out.res.ok) {
        const msg = E.extractProviderError(state.ai.format, data, out.res.status);
        if (!compat && attempt === 0 && E.isUnsupportedParamError(msg)) { compat = true; continue; }
        throw new Error("AI 服务返回 HTTP " + out.res.status + "：" + msg);
      }
      const text = E.extractProviderText(state.ai.format, out.json);
      if (!text || !text.trim()) {
        throw new Error("AI 服务没有返回文本内容：" + E.extractProviderError(state.ai.format, out.json, out.res.status));
      }
      return text;
    }
    throw new Error("AI 请求失败：模型不支持当前参数组合。");
  }

  async function callModel(messages, opts, signal) {
    const options = opts || {};
    if (state.proxy) {
      const payload = { messages: messages, options: options };
      if (!state.managed && state.embed !== "persona") {
        payload.config = {
          format: state.ai.format,
          baseUrl: state.ai.baseUrl,
          model: state.ai.model,
          apiKey: state.ai.apiKey,
        };
      }
      let endpoint = state.embed === "persona" ? state.chatEndpoint : "/api/chat";
      if (state.embed === "persona" && state.embedToken) endpoint += "?token=" + encodeURIComponent(state.embedToken);
      let out;
      try {
        out = await fetchJsonWithTimeout(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }, 200000, signal);
      } catch (err) {
        if (err && err.name === "AbortError" && signal && signal.aborted) throw err;
        if (err && err.name === "TimeoutError") throw err;
        throw new Error("无法连接本地服务：" + (err && err.message ? err.message : "未知错误"));
      }
      let data = out.json;
      if (!data) {
        throw new Error("本地服务返回了无法解析的内容（HTTP " + out.res.status + "）。请确认是用 server.mjs 启动的。");
      }
      if (!data.ok) {
        throw new Error((data.error && (data.error.message || (typeof data.error === "string" ? data.error : ""))) || "AI 请求失败（HTTP " + out.res.status + "）");
      }
      if (typeof data.text !== "string" || !data.text.trim()) throw new Error("AI 服务返回了空内容，请重试。");
      return data.text;
    }
    return callDirect(messages, options, signal);
  }

  async function startGeneration() {
    const validation = E.validateForGeneration(state.mode, state.answers);
    if (!validation.ok) {
      state.generationError = "";
      state.screen = "review";
      render();
      toast(validation.errors[0] || "还差一点才能生成", "error");
      return;
    }
    if (!engineReady()) {
      toast("先接入一个 AI 引擎吧", "error");
      openDrawer();
      return;
    }
    state.generationError = "";
    const controller = new AbortController();
    const startedAt = Date.now();
    state.generating = { startedAt: startedAt, controller: controller };
    state.screen = "generating";
    render();
    scrollTop();
    startGenTicker(startedAt);
    try {
      const messages = E.buildGenerationMessages(state.mode, state.answers, { portrait: state.portrait });
      const raw = await callModel(messages, { temperature: state.ai.temperature, maxOutputTokens: state.ai.maxOutputTokens }, controller.signal);
      const parsed = E.parseModelOutput(raw, state.answers);
      state.result = parsed.result;
      state.resultWarning = parsed.warning || "";
      state.resultTab = "full";
      state.resultMeta = {
        model: state.ai.model || "AI",
        at: Date.now(),
        portrait: state.portrait,
        mode: state.mode,
      };
      try {
        sessionStorage.setItem(SS_RESULT, JSON.stringify({ result: state.result, warning: state.resultWarning, meta: state.resultMeta }));
      } catch (e) { /* ignore */ }
      stopGenTicker();
      state.generating = null;
      state.screen = "result";
      render();
      scrollTop();
      toast("拓印完成，结果在这了", "success");
    } catch (err) {
      stopGenTicker();
      state.generating = null;
      if (controller.signal.aborted || (err && err.name === "AbortError")) {
        state.generationError = "";
        state.screen = "review";
        render();
        scrollTop();
        toast("已取消生成");
      } else {
        state.generationError = err && err.message ? err.message : String(err);
        state.screen = "review";
        render();
        scrollTop();
        toast("生成没有成功，看页面上的提示", "error");
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Voice sampling studio (optional, local-only)
  // ---------------------------------------------------------------------------
  const VOICE_DB_NAME = "soulprint-voice-v1";
  let voiceDbPromise = null;

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    return m + ":" + String(s % 60).padStart(2, "0");
  }
  function voiceBusy() {
    return voiceRuntime.recording || voiceRuntime.processing || voiceRuntime.exporting || voiceRuntime.starting;
  }
  function revokeVoiceUrls() {
    voiceUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
    voiceUrls.length = 0;
  }
  function attachVoiceAudios() {
    $$("#voice-clip-list audio[data-clip-id]").forEach(function (audio) {
      const clip = state.voice.clips.find(function (c) { return c.id === audio.dataset.clipId; });
      if (!clip || !clip.blob) return;
      const url = URL.createObjectURL(clip.blob);
      voiceUrls.push(url);
      audio.src = url;
    });
  }

  function openVoiceDb() {
    if (voiceDbPromise) return voiceDbPromise;
    voiceDbPromise = new Promise(function (resolve, reject) {
      if (!("indexedDB" in window)) { reject(new Error("IndexedDB 不可用")); return; }
      const req = indexedDB.open(VOICE_DB_NAME, 1);
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains("clips")) db.createObjectStore("clips", { keyPath: "id" });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("无法打开本地音频库")); };
    }).catch(function (err) { voiceDbPromise = null; throw err; });
    return voiceDbPromise;
  }
  function idbResult(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function idbTxDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error("音频库写入失败")); };
      tx.onabort = function () { reject(tx.error || new Error("音频库操作被中止")); };
    });
  }
  async function loadVoiceClips() {
    try {
      const db = await openVoiceDb();
      const tx = db.transaction("clips", "readonly");
      const all = await idbResult(tx.objectStore("clips").getAll());
      state.voice.clips = (Array.isArray(all) ? all : [])
        .filter(function (c) { return c && c.id && c.blob; })
        .sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
      state.voice.dbAvailable = true;
    } catch (e) {
      state.voice.dbAvailable = false;
    }
  }
  async function dbPutClip(clip) {
    try {
      const db = await openVoiceDb();
      const tx = db.transaction("clips", "readwrite");
      tx.objectStore("clips").put(clip);
      await idbTxDone(tx);
      state.voice.dbAvailable = true;
    } catch (e) { state.voice.dbAvailable = false; }
  }
  async function dbDeleteClip(id) {
    try {
      const db = await openVoiceDb();
      const tx = db.transaction("clips", "readwrite");
      tx.objectStore("clips").delete(id);
      await idbTxDone(tx);
    } catch (e) { /* memory copy still removed */ }
  }
  async function dbClearClips() {
    try {
      const db = await openVoiceDb();
      const tx = db.transaction("clips", "readwrite");
      tx.objectStore("clips").clear();
      await idbTxDone(tx);
    } catch (e) { /* ignore */ }
  }
  function newClipId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    return "clip-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
  }

  function voiceQuality() {
    const clips = state.voice.clips;
    const n = clips.length;
    const total = voiceTotalDuration();
    if (!n) return { tone: "idle", title: "还没有样本", desc: "先录几段，或者上传已有音频。建议录 12 段以上、总时长 10 分钟以上，覆盖日常、情绪和不同语速。" };
    if (n >= 12 && total >= 600) return { tone: "good", title: "样本充足", desc: "段数和时长都达到建议值，可以交给支持声音克隆或微调的 AI 使用。导出前仍建议自己听一遍，删掉有噪声或口误太多的片段。" };
    if (n >= 6 && total >= 180) return { tone: "ok", title: "可以试克隆，继续加录更稳", desc: "目前 " + n + " 段 / " + formatDuration(total) + "。少样本克隆可以先试；想更接近本人，建议补到 12 段以上、10 分钟左右，多覆盖几种情绪和语速。" };
    return { tone: "low", title: "样本偏少", desc: "目前 " + n + " 段 / " + formatDuration(total) + "。建议再多录几段不同情境，参考 12 段以上、总时长 10 分钟以上。" };
  }

  function voiceHtml() {
    const prompts = V.PROMPTS;
    const clips = state.voice.clips;
    const activeIndex = Math.max(0, Math.min(Number(state.voice.activePrompt) || 0, prompts.length - 1));
    const prompt = prompts[activeIndex];
    const completed = prompts.filter(function (p) { return clips.some(function (c) { return c.promptId === p.id; }); }).length;
    const total = voiceTotalDuration();
    const quality = voiceQuality();
    const speaker = state.voice.speaker || state.answers.name || "";
    const busy = voiceBusy();
    const recording = voiceRuntime.recording;
    const starting = voiceRuntime.starting;
    const processing = voiceRuntime.processing;
    const promptItems = prompts.map(function (p, i) {
      const done = clips.some(function (c) { return c.promptId === p.id; });
      return '<button type="button" class="prompt-item' + (i === activeIndex ? " current" : "") + (done ? " done" : "") + '" data-action="voice-select" data-index="' + i + '"' + (busy ? " disabled" : "") + '>' +
        '<span class="prompt-no">' + String(i + 1).padStart(2, "0") + '</span>' +
        '<span class="prompt-info"><span class="prompt-cat">' + esc(p.category) + " · " + (p.mode === "read" ? "照读" : "自由说") + '</span><span class="prompt-title">' + esc(p.title) + "</span></span>" +
        '<span class="prompt-check" aria-hidden="true">' + (done ? "✓" : "") + "</span></button>";
    }).join("");
    const clipsHtml = clips.length ? clips.map(function (c, i) {
      const ext = (c.ext || "wav").toUpperCase();
      const sourceText = c.source === "uploaded" ? "上传" : "录制";
      const level = typeof c.rmsDb === "number" ? " · RMS " + c.rmsDb + " dBFS" : "";
      return '<article class="clip-card">' +
        '<div class="clip-head"><span class="clip-index">' + String(i + 1).padStart(2, "0") + '</span>' +
        '<div class="clip-info"><strong>' + esc(c.promptTitle || "未命名") + '</strong><span>' + esc(c.category || sourceText) + " · " + formatDuration(c.durationSec) + " · " + esc(ext) + level + " · " + sourceText + "</span></div>" +
        '<button type="button" class="text-btn danger" data-action="voice-delete" data-clip-id="' + esc(c.id) + '"' + (busy ? " disabled" : "") + ">删除</button></div>" +
        '<audio controls preload="none" data-clip-id="' + esc(c.id) + '"></audio>' +
        (c.warning ? '<p class="clip-warning">' + esc(c.warning) + "</p>" : "") +
      "</article>";
    }).join("") : '<div class="empty-state light">还没有音频样本。点上面的「开始录音」完成当前题目，或者上传你已经录好的音频文件。</div>';

    let recorderArea;
    if (recording) {
      recorderArea = '<div class="rec-live"><span class="rec-dot" aria-hidden="true"></span><span id="rec-timer" class="rec-timer">00:00</span><div class="rec-level" aria-hidden="true"><span id="rec-level-fill"></span></div><span class="rec-live-label">录音中</span></div>' +
        '<button type="button" class="btn stop-btn" data-action="voice-stop">停止并保存</button>';
    } else if (starting) {
      recorderArea = '<div class="rec-processing"><span class="spinner-dot" aria-hidden="true"></span><span>等待麦克风权限，请在浏览器弹窗里点允许…</span></div>';
    } else if (processing) {
      recorderArea = '<div class="rec-processing"><span class="spinner-dot" aria-hidden="true"></span><span>正在处理音频，请稍候…</span></div>';
    } else {
      recorderArea = '<button type="button" class="btn primary voice-rec-btn" data-action="voice-record"' + (voiceRuntime.exporting ? " disabled" : "") + '><span class="mic-glyph" aria-hidden="true"></span>开始录音</button>';
    }
    let tip;
    if (recording) tip = "正在录音。自然说完后点停止，最长 " + V.MAX_RECORD_SECONDS + " 秒。";
    else if (processing) tip = "正在把音频整理成 24 kHz 单声道 WAV，并保存到这台设备的本地音频库。";
    else tip = "建议在安静的房间、远离音乐和风扇，用日常语速说 15–40 秒。不必逐字完美，说错可以重录。";

    return '<div class="voice-page page">' +
      topbar(false) +
      '<main class="voice-main">' +
        '<header class="voice-head"><div class="voice-head-copy"><p class="kicker">OPTIONAL · VOICE IMPRINT</p><h1>声音采样室</h1>' +
          '<p class="lede">录很多段不同情绪、不同节奏的语音，交给声音克隆 AI 复刻音色。音频只在这台设备的浏览器里处理与保存，不会上传服务器；需要时导出一个 ZIP 样本包带走。</p>' +
          ((state.embed === "voice" || state.embed === "persona") ? '<p class="embed-permission-hint">第一次点「开始录音」时，请在 WebView2 的麦克风授权提示里点「允许」。如果之前误点过「阻止」，可到 Windows「隐私和安全性 → 麦克风」里允许桌面应用访问，并确认系统里有可用的麦克风。</p>' : "") +
          "</div>" +
          '<label class="speaker-field"><span>样本署名 <small>写进文件名和 manifest，可留空</small></span><input id="voice-speaker" type="text" maxlength="40" value="' + esc(speaker) + '" placeholder="例如：阿奈" autocomplete="off"></label>' +
        '</header>' +
        '<div class="voice-stats">' +
          '<div class="voice-stat"><span class="voice-stat-num">' + clips.length + '</span><span class="voice-stat-label">已保存段数</span></div>' +
          '<div class="voice-stat"><span class="voice-stat-num">' + formatDuration(total) + '</span><span class="voice-stat-label">总时长</span></div>' +
          '<div class="voice-stat"><span class="quality-pill ' + quality.tone + '">' + esc(quality.title) + '</span><span class="voice-stat-label">样本评估</span></div>' +
        '</div>' +
        '<div class="voice-grid">' +
          '<aside class="prompt-rail" aria-label="录音题目"><div class="prompt-rail-head"><p class="kicker">28 TAKE PROMPTS</p><strong>录音题目</strong><span>已录 ' + completed + " / " + prompts.length + '</span></div><div class="prompt-list">' + promptItems + '</div><p class="prompt-rail-note">按题录完约 10 分钟。可以在「自由说」里多聊几段，也可以跳到任意题目。</p></aside>' +
          '<div class="voice-workspace">' +
            '<section class="voice-console' + (recording ? " recording" : "") + '">' +
              '<div class="voice-console-top"><span class="prompt-chip">' + esc(prompt.category) + '</span><span class="prompt-chip alt">' + (prompt.mode === "read" ? "照读" : "自由说") + '</span><span class="voice-target">第 ' + (activeIndex + 1) + " / " + prompts.length + ' 题</span></div>' +
              '<h2>' + esc(prompt.title) + '</h2>' +
              '<div class="voice-script' + (prompt.mode === "talk" ? " talk" : "") + '">' + (prompt.mode === "talk" ? '<span class="talk-label">按自己的话聊这个</span>' : "") + "<p>" + esc(prompt.text) + "</p></div>" +
              '<p class="voice-tip">' + esc(tip) + "</p>" +
              '<div class="recorder">' + recorderArea + '<span class="recorder-hint">' + (recording ? "自然说完后点停止 · " + V.MAX_RECORD_SECONDS + " 秒自动停止" : processing || starting ? "请稍候" : "单段最长 " + V.MAX_RECORD_SECONDS + " 秒 · 录音不会上传") + "</span></div>" +
            "</section>" +
            '<section class="clips-section">' +
              '<div class="clips-head"><div><h2>已采样本 <span class="clips-count" id="voice-clip-count">' + clips.length + " 段 · " + formatDuration(total) + '</span></h2><p class="quality-desc">' + esc(quality.desc) + "</p></div>" +
                '<div class="clips-actions"><input id="voice-file-input" class="visually-hidden" type="file" accept="audio/*" multiple' + (busy ? " disabled" : "") + '><label for="voice-file-input" class="btn ghost small' + (busy ? " disabled" : "") + '">上传已有音频</label>' +
                '<button type="button" class="btn primary small" data-action="voice-export"' + (!clips.length || busy ? " disabled" : "") + ">" + (voiceRuntime.exporting ? "正在打包…" : "导出样本包 ZIP") + "</button></div></div>" +
            '<div class="clip-list" id="voice-clip-list">' + clipsHtml + "</div>" +
              (state.voice.lastSaved ? '<div class="voice-saved"><div><strong>样本包已保存</strong><span>' + esc(state.voice.lastSaved.file || state.voice.lastSaved.dir || "") + '</span></div><button type="button" class="btn ghost small" data-action="voice-open-folder">打开所在文件夹</button></div>' : "") +
              '<div class="voice-footnote">导出内容：WAV 音频 + manifest.json + 使用说明。浏览器不负责训练声音模型，导出的样本包可以交给 GPT-SoVITS、Fish Audio、ElevenLabs 等支持声音克隆的工具或服务。' +
                (state.voice.dbAvailable ? "" : '<strong> 当前浏览器无法使用本地数据库，刷新页面后样本会丢失，请尽快导出。</strong>') + "</div>" +
              '<div class="voice-clear-row"><button type="button" class="text-btn" data-action="voice-home"' + (recording ? " disabled" : "") + '>← 返回首页</button><button type="button" class="text-btn danger" data-action="voice-clear"' + (!clips.length || busy ? " disabled" : "") + '>清空全部音频样本</button></div>' +
            "</section>" +
          "</div>" +
        "</div>" +
      "</main>" +
      footer() +
    "</div>";
  }

  function cleanupVoiceStream() {
    if (voiceRuntime.timer) { clearInterval(voiceRuntime.timer); voiceRuntime.timer = null; }
    if (voiceRuntime.raf) { try { cancelAnimationFrame(voiceRuntime.raf); } catch (e) { /* ignore */ } voiceRuntime.raf = null; }
    if (voiceRuntime.audioCtx) { try { voiceRuntime.audioCtx.close(); } catch (e) { /* ignore */ } voiceRuntime.audioCtx = null; }
    if (voiceRuntime.stream) {
      try { voiceRuntime.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* ignore */ }
      voiceRuntime.stream = null;
    }
    voiceRuntime.analyser = null;
  }
  function micErrorMessage(err) {
    const name = err && err.name ? err.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") return "麦克风权限被拒绝，或页面不在安全上下文。请通过 http://127.0.0.1 或 HTTPS 打开，也可以改用「上传已有音频」。";
    if (name === "NotFoundError" || name === "DevicesNotFoundError") return "没有找到可用的麦克风，请检查设备后重试。";
    if (name === "NotReadableError" || name === "TrackStartError") return "麦克风被其他程序占用，或系统不允许访问。关掉占用它的程序后再试。";
    return "无法启动录音：" + (err && err.message ? err.message : "未知错误");
  }

  async function startVoiceRecording() {
    if (voiceBusy()) return;
    if (state.screen !== "voice") return;
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function" || typeof window.MediaRecorder === "undefined") {
      toast("当前页面无法调用麦克风。请改用 http://127.0.0.1 或 HTTPS 访问，或使用「上传已有音频」。", "error");
      return;
    }
    const prompt = V.PROMPTS[state.voice.activePrompt] || V.PROMPTS[0];
    voiceRuntime.starting = true;
    render();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (err) {
      voiceRuntime.starting = false;
      if (state.screen === "voice") render();
      toast(micErrorMessage(err), "error");
      return;
    }
    if (state.screen !== "voice") {
      try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* ignore */ }
      voiceRuntime.starting = false;
      return;
    }
    let recorder = null;
    const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
    let mime = "";
    for (let i = 0; i < candidates.length; i++) {
      try { if (typeof MediaRecorder.isTypeSupported !== "function" || MediaRecorder.isTypeSupported(candidates[i])) { mime = candidates[i]; break; } } catch (e) { /* ignore */ }
    }
    try {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 128000 }) : new MediaRecorder(stream);
    } catch (err) {
      try { recorder = new MediaRecorder(stream); } catch (err2) {
        try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* ignore */ }
        voiceRuntime.starting = false;
        if (state.screen === "voice") render();
        toast("当前浏览器无法启动录音：" + (err2 && err2.message ? err2.message : "MediaRecorder 不可用"), "error");
        return;
      }
    }
    const chunks = [];
    recorder.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };
    recorder.onstop = async function () {
      const elapsed = Math.max(0, (Date.now() - voiceRuntime.startedAt) / 1000);
      const actualMime = recorder.mimeType || mime || "audio/webm";
      cleanupVoiceStream();
      voiceRuntime.recording = false;
      voiceRuntime.recorder = null;
      if (elapsed < 1.2) {
        voiceRuntime.processing = false;
        if (state.screen === "voice") render();
        toast("这段太短了，至少说一两句再停。", "error");
        return;
      }
      voiceRuntime.processing = true;
      if (state.screen === "voice") render();
      try {
        const raw = new Blob(chunks, { type: actualMime });
        const sample = await V.prepareSample(raw, { targetRate: V.TARGET_SAMPLE_RATE, originalName: "recording.webm" });
        const clip = await addVoiceClip({ prompt: prompt, source: "recorded", sample: sample });
        if (clip) toast("已保存第 " + state.voice.clips.length + " 段样本", "success");
      } catch (err) {
        toast("保存录音失败：" + (err && err.message ? err.message : "未知错误"), "error");
      } finally {
        voiceRuntime.processing = false;
        if (state.screen === "voice") render();
      }
    };
    voiceRuntime.stream = stream;
    voiceRuntime.recorder = recorder;
    voiceRuntime.chunks = chunks;
    voiceRuntime.startedAt = Date.now();
    voiceRuntime.starting = false;
    voiceRuntime.recording = true;
    voiceRuntime.processing = false;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        const actx = new AC();
        const source = actx.createMediaStreamSource(stream);
        const analyser = actx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        voiceRuntime.audioCtx = actx;
        voiceRuntime.analyser = analyser;
        const data = new Uint8Array(analyser.fftSize);
        const tick = function () {
          if (!voiceRuntime.analyser) return;
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) { const d = (data[i] - 128) / 128; sum += d * d; }
          const norm = Math.sqrt(sum / data.length);
          const el = document.getElementById("rec-level-fill");
          if (el) el.style.width = Math.min(100, Math.max(3, norm * 280)) + "%";
          voiceRuntime.raf = requestAnimationFrame(tick);
        };
        tick();
      }
    } catch (e) { /* level meter is optional */ }
    try { recorder.start(250); } catch (err) {
      cleanupVoiceStream();
      voiceRuntime.recording = false;
      voiceRuntime.recorder = null;
      render();
      toast("无法开始录音：" + (err && err.message ? err.message : "未知错误"), "error");
      return;
    }
    render();
    voiceRuntime.timer = setInterval(function () {
      if (!voiceRuntime.recording) return;
      const elapsed = (Date.now() - voiceRuntime.startedAt) / 1000;
      const timerEl = document.getElementById("rec-timer");
      if (timerEl) timerEl.textContent = formatDuration(elapsed);
      if (elapsed >= V.MAX_RECORD_SECONDS) stopVoiceRecording();
    }, 200);
  }

  function stopVoiceRecording() {
    if (!voiceRuntime.recording) return;
    const recorder = voiceRuntime.recorder;
    if (recorder && recorder.state !== "inactive") {
      try { recorder.stop(); return; } catch (e) { /* fall through to cleanup */ }
    }
    cleanupVoiceStream();
    voiceRuntime.recording = false;
    voiceRuntime.recorder = null;
    if (state.screen === "voice") render();
  }

  function nextUnrecordedPrompt(afterIndex) {
    const prompts = V.PROMPTS;
    for (let step = 1; step <= prompts.length; step++) {
      const idx = (afterIndex + step) % prompts.length;
      if (!state.voice.clips.some(function (c) { return c.promptId === prompts[idx].id; })) return idx;
    }
    return afterIndex;
  }
  async function addVoiceClip(opts) {
    const prompt = opts.prompt || null;
    const sample = opts.sample;
    const clip = {
      id: newClipId(),
      promptId: prompt ? prompt.id : "upload",
      promptTitle: prompt ? prompt.title : (opts.title || "上传音频"),
      category: prompt ? prompt.category : "上传音频",
      promptText: prompt ? prompt.text : "",
      mode: prompt ? prompt.mode : "upload",
      source: opts.source || "recorded",
      createdAt: opts.createdAt || Date.now(),
      blob: sample.blob,
      mime: sample.mime,
      ext: sample.ext || "wav",
      durationSec: Number(sample.durationSec) || 0,
      peakDb: typeof sample.peakDb === "number" ? sample.peakDb : null,
      rmsDb: typeof sample.rmsDb === "number" ? sample.rmsDb : null,
      size: sample.blob.size,
      converted: sample.converted !== false,
      warning: sample.warning || "",
    };
    state.voice.clips.push(clip);
    state.voice.clips.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
    await dbPutClip(clip);
    if (opts.source === "recorded" && prompt) {
      const idx = V.PROMPTS.findIndex(function (p) { return p.id === prompt.id; });
      if (idx >= 0) state.voice.activePrompt = nextUnrecordedPrompt(idx);
    }
    return clip;
  }

  async function handleVoiceFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || voiceBusy()) return;
    const audioFiles = files.filter(function (f) {
      return (f.type && f.type.indexOf("audio/") === 0) || /\.(wav|mp3|m4a|aac|ogg|oga|opus|webm|flac)$/i.test(f.name || "");
    });
    if (!audioFiles.length) { toast("没有找到可用的音频文件。支持 WAV、MP3、M4A、OGG、Opus、WebM 等。", "error"); return; }
    if (state.voice.clips.length + audioFiles.length > 80) { toast("音频段数太多，最多保存 80 段。", "error"); return; }
    voiceRuntime.processing = true;
    if (state.screen === "voice") render();
    await new Promise(function (resolve) { setTimeout(resolve, 30); });
    let added = 0;
    let skipped = 0;
    try {
      for (let i = 0; i < audioFiles.length; i++) {
        const file = audioFiles[i];
        if (file.size > 100 * 1024 * 1024) { skipped++; toast("文件超过 100MB，已跳过：" + file.name, "error"); continue; }
        const sample = await V.prepareSample(file, { targetRate: V.TARGET_SAMPLE_RATE, originalName: file.name });
        if (sample.converted && Number(sample.durationSec) > V.MAX_UPLOAD_SECONDS + 0.5) { skipped++; toast("音频超过 5 分钟，已跳过：" + file.name, "error"); continue; }
        const title = String(file.name || "上传音频").replace(/\.[^.]+$/, "").slice(0, 60) || "上传音频";
        await addVoiceClip({ prompt: null, source: "uploaded", sample: sample, title: title, createdAt: Date.now() + i });
        added++;
      }
    } catch (err) {
      toast("处理上传音频时出错：" + (err && err.message ? err.message : "未知错误"), "error");
    } finally {
      voiceRuntime.processing = false;
      if (state.screen === "voice") render();
      if (added || skipped) toast(added ? "已加入 " + added + " 段音频" + (skipped ? "，" + skipped + " 个文件未处理" : "") : "没有成功加入音频", added ? "success" : "error");
    }
  }

  async function deleteVoiceClip(id) {
    if (!id || voiceBusy()) return;
    state.voice.clips = state.voice.clips.filter(function (c) { return c.id !== id; });
    await dbDeleteClip(id);
    if (state.screen === "voice") render();
    toast("已删除这段样本");
  }
  async function clearVoiceClips() {
    if (!state.voice.clips.length || voiceBusy()) return;
    if (!window.confirm("清空全部 " + state.voice.clips.length + " 段音频样本？此操作不能撤销，建议先导出 ZIP。")) return;
    state.voice.clips = [];
    state.voice.activePrompt = 0;
    await dbClearClips();
    if (state.screen === "voice") render();
    toast("已清空全部音频样本");
  }

  function downloadBlobFile(filename, blob) {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1800);
      return true;
    } catch (e) { return false; }
  }

  function voiceGuideText(speaker, clips, totalSec) {
    return [
      "SOULPRINT · 声音样本包",
      "================================",
      "说话人：" + speaker,
      "导出时间：" + fullDate(Date.now()),
      "样本数量：" + clips.length + " 段",
      "总时长：" + formatDuration(totalSec),
      "默认格式：WAV，PCM 16-bit，单声道，24 kHz（个别无法解码的上传文件会保留原格式，见 manifest.json）",
      "",
      "怎么交给 AI 复刻声音",
      "1. 解压本压缩包，把 audio/ 文件夹里的音频和 manifest.json 一起交给支持声音克隆或微调的工具/服务，例如 GPT-SoVITS、Fish Audio、ElevenLabs，或其他你信任的声音模型平台。",
      "2. 只做少样本克隆时，优先挑 10–30 秒、背景干净、语速自然、情绪平稳的 3–8 段先试；不同平台对参考音频数量和时长要求不同，以其说明为准。",
      "3. 要做微调训练时使用全部片段。通常 10 分钟以上、覆盖日常/情绪/不同语速的干净语音更稳；如果只录了几段，仍可先尝试少样本克隆。",
      "4. 本工具只负责录音、整理格式和打包，不在本地训练模型，也不自动上传任何平台。",
      "",
      "录音质量建议",
      "- 安静房间，远离风扇、空调噪声、回声、音乐和其他人声。",
      "- 麦克风离嘴 10–20 厘米，保持稳定距离；不要喷麦或离得太远。",
      "- 每段可先试听，删除有明显喷麦、长沉默、口误太多或背景噪声的片段。",
      "- 如果录制时使用了自动增益/降噪，导出的是浏览器处理后的结果；不同平台对处理过的音频接受度不同。",
      "",
      "授权提醒",
      "只使用本人声音，或已取得说话人明确同意的音频。不要用它冒充他人、诈骗或制作误导性内容。",
      "",
      "由 SOULPRINT · 人格拓印机生成（本地处理）。",
      "",
    ].join("\n");
  }

  async function exportVoicePack() {
    if (voiceBusy() || !state.voice.clips.length) return;
    voiceRuntime.exporting = true;
    if (state.screen === "voice") render();
    await new Promise(function (resolve) { setTimeout(resolve, 30); });
    try {
      const clips = state.voice.clips.slice().sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
      const speaker = (state.voice.speaker || state.answers.name || "说话人").trim().slice(0, 40) || "说话人";
      const totalSec = clips.reduce(function (sum, c) { return sum + (Number(c.durationSec) || 0); }, 0);
      const now = new Date();
      const manifest = {
        schema: "soulprint-voice-pack/v1",
        speaker: speaker,
        createdAt: now.toISOString(),
        clipCount: clips.length,
        totalDurationSec: Math.round(totalSec * 100) / 100,
        targetFormat: { container: "WAV", encoding: "PCM signed 16-bit little-endian", sampleRate: V.TARGET_SAMPLE_RATE, channels: 1, bitDepth: 16 },
        clips: [],
      };
      const files = [];
      for (let i = 0; i < clips.length; i++) {
        const c = clips[i];
        const ext = c.ext || "wav";
        const fileName = "audio/" + String(i + 1).padStart(2, "0") + "." + ext;
        const bytes = new Uint8Array(await c.blob.arrayBuffer());
        files.push({ name: fileName, data: bytes });
        manifest.clips.push({
          index: i + 1,
          file: fileName,
          promptId: c.promptId || "upload",
          title: c.promptTitle || "上传音频",
          category: c.category || "上传音频",
          promptText: c.promptText || "",
          source: c.source || "recorded",
          durationSec: Number(c.durationSec) || 0,
          sampleRate: c.converted === false ? null : V.TARGET_SAMPLE_RATE,
          channels: c.converted === false ? null : 1,
          bitDepth: c.converted === false ? null : 16,
          peakDb: typeof c.peakDb === "number" ? c.peakDb : null,
          rmsDb: typeof c.rmsDb === "number" ? c.rmsDb : null,
          convertedToWav: c.converted !== false,
          warning: c.warning || "",
        });
      }
      const encoder = new TextEncoder();
      files.push({ name: "manifest.json", data: encoder.encode(JSON.stringify(manifest, null, 2)) });
      files.push({ name: "使用说明.txt", data: encoder.encode(voiceGuideText(speaker, clips, totalSec)) });
      const zipBytes = Z.makeZip(files, now);
      const stamp = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0") + "-" + String(now.getHours()).padStart(2, "0") + String(now.getMinutes()).padStart(2, "0");
      const zipFile = "声音样本-" + safeFilename(speaker) + "-" + stamp + ".zip";
      if (state.embed === "voice" || state.embed === "persona") {
        const params = new URLSearchParams(location.search);
        const token = params.get("token") || "";
        const url = "/api/toolbox/voice/save?name=" + encodeURIComponent(zipFile) + (token ? "&token=" + encodeURIComponent(token) : "");
        const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/zip" }, body: new Blob([zipBytes], { type: "application/zip" }) });
        let data = null;
        try { data = await res.json(); } catch (e) { data = null; }
        if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || ("保存失败（HTTP " + res.status + "）"));
        state.voice.lastSaved = data;
        toast("样本包已保存：" + data.name, "success");
      } else {
        const ok = downloadBlobFile(zipFile, new Blob([zipBytes], { type: "application/zip" }));
        toast(ok ? "样本包已开始下载（" + clips.length + " 段）" : "导出失败，请检查浏览器下载权限", ok ? "success" : "error");
      }
    } catch (err) {
      toast("导出失败：" + (err && err.message ? err.message : "未知错误"), "error");
    } finally {
      voiceRuntime.exporting = false;
      if (state.screen === "voice") render();
    }
  }

  async function openEmbeddedVoiceFolder() {
    if (state.embed !== "voice" && state.embed !== "persona") return;
    try {
      const token = new URLSearchParams(location.search).get("token") || "";
      const res = await fetch("/api/toolbox/voice/opendir" + (token ? "?token=" + encodeURIComponent(token) : ""), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json().catch(function () { return null; });
      if (!res.ok || !data || data.error) throw new Error((data && data.error) || ("HTTP " + res.status));
      toast("已打开样本文件夹", "success");
    } catch (err) {
      toast("打开文件夹失败：" + (err && err.message ? err.message : "未知错误"), "error");
    }
  }

  // ---------------------------------------------------------------------------
  // Render dispatcher
  // ---------------------------------------------------------------------------
  function render() {
    revokeVoiceUrls();
    if (state.screen === "voice") app.innerHTML = voiceHtml();
    else if (state.screen === "survey") app.innerHTML = surveyHtml();
    else if (state.screen === "review") app.innerHTML = reviewHtml();
    else if (state.screen === "generating") app.innerHTML = generatingHtml();
    else if (state.screen === "result" && state.result) app.innerHTML = resultHtml();
    else app.innerHTML = landingHtml();
    if (state.screen === "survey") updateProgressUI();
    if (state.screen === "voice") attachVoiceAudios();
  }

  // ---------------------------------------------------------------------------
  // App interactions
  // ---------------------------------------------------------------------------
  function setAnswerAndRefresh(q, value) {
    if (value == null || (typeof value === "string" && value === "") || (Array.isArray(value) && value.length === 0)) {
      delete state.answers[q.id];
    } else {
      state.answers[q.id] = value;
    }
    clearQuestionError(q);
    saveSurveySoon();
    updateProgressUI();
  }
  function handleChoice(btn) {
    const qid = btn.dataset.qid;
    const q = E.getQuestion(qid, state.mode);
    if (!q) return;
    if (q.type === "single") {
      const value = btn.dataset.value || "";
      setAnswerAndRefresh(q, state.answers[qid] === value ? "" : value);
      const group = btn.closest(".options");
      if (group) $$(".option", group).forEach(function (b) {
        const sel = state.answers[qid] === b.dataset.value;
        b.classList.toggle("selected", sel);
        b.setAttribute("aria-checked", String(sel));
      });
    } else if (q.type === "multi") {
      const value = btn.dataset.value || "";
      let arr = Array.isArray(state.answers[qid]) ? state.answers[qid].slice() : [];
      if (arr.includes(value)) arr = arr.filter(function (v) { return v !== value; });
      else {
        if (arr.length >= q.maxSelect) { toast("最多选 " + q.maxSelect + " 项，先取消一个吧"); return; }
        arr.push(value);
      }
      setAnswerAndRefresh(q, arr);
      const group = btn.closest(".options");
      if (group) $$(".option", group).forEach(function (b) {
        const sel = arr.includes(b.dataset.value);
        b.classList.toggle("selected", sel);
        b.setAttribute("aria-pressed", String(sel));
      });
      const meter = document.getElementById("count-" + qid);
      if (meter) meter.textContent = "已选 " + arr.length + " / " + q.maxSelect;
    } else if (q.type === "scale") {
      const n = Number(btn.dataset.value);
      const next = state.answers[qid] === n ? null : n;
      setAnswerAndRefresh(q, next);
      const group = btn.closest(".scale-track");
      if (group) $$(".scale-dot", group).forEach(function (b) {
        const sel = state.answers[qid] === Number(b.dataset.value);
        b.classList.toggle("selected", sel);
        b.setAttribute("aria-checked", String(sel));
      });
    }
  }

  function handleAppClick(ev) {
    const btn = ev.target.closest ? ev.target.closest("[data-action]") : null;
    if (!btn || !app.contains(btn)) return;
    const action = btn.dataset.action;
    if (state.generating && (action === "home" || action === "open-engine" || action === "restart")) {
      toast("正在拓印中——先点「取消生成」，再离开或更换引擎");
      return;
    }
    const voiceLeaveActions = ["home", "open-engine", "restart", "view-result", "start", "set-mode", "open-voice", "voice-home", "voice-select", "voice-delete", "voice-clear", "voice-export"];
    if ((voiceRuntime.recording || voiceRuntime.starting) && voiceLeaveActions.indexOf(action) !== -1) {
      toast("正在录音——先点「停止并保存」，再继续其他操作");
      return;
    }
    if (action === "choose-single" || action === "choose-multi" || action === "choose-scale") {
      handleChoice(btn);
      return;
    }
    if (action === "set-mode") {
      const m = btn.dataset.mode;
      if (E.MODES[m]) { state.mode = m; saveSurveyNow(); state.screen = "landing"; render(); }
      return;
    }
    if (action === "start") {
      const chapters = E.getChapters(state.mode);
      state.chapterIndex = Math.max(0, Math.min(state.chapterIndex || 0, chapters.length - 1));
      state.screen = "survey";
      render();
      scrollTop();
      if (saveSurveyNow) saveSurveyNow();
      return;
    }
    if (action === "restart") {
      if (window.confirm("清空已经填写的答卷和上次生成结果？此操作不能撤销。")) {
        clearEverything();
        state.screen = "landing";
        render();
        scrollTop();
        toast("已经清空，可以重新开始了");
      }
      return;
    }
    if (action === "home") {
      if (state.screen === "survey" || state.screen === "review") {
        if (Object.keys(state.answers).length) saveSurveyNow();
      }
      state.screen = "landing";
      render();
      scrollTop();
      return;
    }
    if (action === "view-result") {
      if (state.result) { state.screen = "result"; render(); scrollTop(); }
      return;
    }
    if (action === "goto-chapter") {
      const chapters = E.getChapters(state.mode);
      const i = Number(btn.dataset.index);
      state.chapterIndex = Math.max(0, Math.min(Number.isFinite(i) ? i : 0, chapters.length - 1));
      state.screen = "survey";
      saveSurveyNow();
      render();
      scrollTop();
      return;
    }
    if (action === "prev") {
      if (state.chapterIndex > 0) state.chapterIndex -= 1;
      saveSurveyNow(); render(); scrollTop();
      return;
    }
    if (action === "next") {
      const chapters = E.getChapters(state.mode);
      const ch = chapters[state.chapterIndex];
      if (!validateChapter(ch)) return;
      if (state.chapterIndex >= chapters.length - 1) {
        state.screen = "review";
        state.generationError = "";
        saveSurveyNow(); render(); scrollTop();
      } else {
        state.chapterIndex += 1;
        saveSurveyNow(); render(); scrollTop();
      }
      return;
    }
    if (action === "set-portrait") {
      const p = btn.dataset.portrait;
      if (!E.PORTRAIT_MODES[p]) return;
      state.portrait = p;
      $$(".portrait-card").forEach(function (el) {
        const active = el.dataset.portrait === p;
        el.classList.toggle("active", active);
        el.setAttribute("aria-pressed", String(active));
      });
      return;
    }
    if (action === "generate") { startGeneration(); return; }
    if (action === "cancel-generate") {
      if (state.generating && state.generating.controller) state.generating.controller.abort();
      return;
    }
    if (action === "result-tab") {
      state.resultTab = btn.dataset.tab || "full";
      updateResultTabUI();
      return;
    }
    if (action === "copy-current") {
      const text = resultPromptText(state.resultTab);
      if (!text) { toast("这一栏是空的，没有可复制的内容", "error"); return; }
      copyText(text).then(function (ok) {
        if (ok) toast("已复制到剪贴板", "success");
        else toast("复制失败，请在结果区域手动选中文本复制", "error");
      });
      return;
    }
    if (action === "download-md") {
      if (!state.result) return;
      const ok = downloadFile("人格提示词-" + safeFilename(state.result.name) + ".md", buildMarkdown(state.result, state.resultMeta), "text/markdown;charset=utf-8");
      toast(ok ? "Markdown 已开始下载" : "下载失败，请检查浏览器权限", ok ? "success" : "error");
      return;
    }
    if (action === "download-txt") {
      if (!state.result) return;
      const ok = downloadFile("人格提示词-" + safeFilename(state.result.name) + ".txt", (state.result.system_prompt || "") + "\n", "text/plain;charset=utf-8");
      toast(ok ? "完整人设词已开始下载" : "下载失败，请检查浏览器权限", ok ? "success" : "error");
      return;
    }
    if (action === "download-json") {
      if (!state.result) return;
      const ok = downloadFile("人格提示词-" + safeFilename(state.result.name) + ".json", JSON.stringify(state.result, null, 2), "application/json;charset=utf-8");
      toast(ok ? "JSON 已开始下载" : "下载失败，请检查浏览器权限", ok ? "success" : "error");
      return;
    }
    if (action === "regenerate") { startGeneration(); return; }
    if (action === "edit-brief") {
      state.screen = "review";
      render(); scrollTop();
      return;
    }
    if (action === "export-answers") {
      const payload = {
        tool: "soulprint",
        version: E.VERSION,
        mode: state.mode,
        exportedAt: new Date().toISOString(),
        answers: state.answers,
      };
      const ok = downloadFile("人格答卷-" + safeFilename(state.answers.name || "匿名") + ".json", JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
      toast(ok ? "答卷已导出（注意：里面可能有个人信息）" : "导出失败", ok ? "success" : "error");
      return;
    }
    if (action === "open-voice") { state.screen = "voice"; render(); scrollTop(); return; }
    if (action === "voice-home") { state.screen = "landing"; render(); scrollTop(); return; }
    if (action === "voice-select") {
      if (voiceBusy()) return;
      const idx = Number(btn.dataset.index);
      if (Number.isFinite(idx)) state.voice.activePrompt = Math.max(0, Math.min(idx, V.PROMPTS.length - 1));
      render();
      return;
    }
    if (action === "voice-record") { startVoiceRecording(); return; }
    if (action === "voice-stop") { stopVoiceRecording(); return; }
    if (action === "voice-delete") { deleteVoiceClip(btn.dataset.clipId); return; }
    if (action === "voice-clear") { clearVoiceClips(); return; }
    if (action === "voice-export") { exportVoicePack(); return; }
    if (action === "voice-open-folder") { openEmbeddedVoiceFolder(); return; }
    if (action === "embed-model-help") {
      toast("请在 ATiLink 左侧「模型」里选择服务商、填写 API Key 并保存；回到百宝箱重新进入人格拓印机即可复用该模型。", "error");
      return;
    }
    if (action === "open-engine") { openDrawer(); return; }
  }

  function handleAppInput(ev) {
    const t = ev.target;
    if (t && t.id === "voice-speaker") {
      state.voice.speaker = String(t.value || "").slice(0, 40);
      try { localStorage.setItem(LS_VOICE_SPEAKER, state.voice.speaker); } catch (e) { /* ignore */ }
      return;
    }
    if (!t || !t.dataset || !t.dataset.qid) return;
    if (t.tagName !== "INPUT" && t.tagName !== "TEXTAREA") return;
    const qid = t.dataset.qid;
    const q = E.getQuestion(qid, state.mode);
    if (!q) return;
    const value = t.value;
    if (value.trim() === "") delete state.answers[qid];
    else state.answers[qid] = value;
    clearQuestionError(q);
    saveSurveySoon();
    updateProgressUI();
  }

  function handleAppChange(ev) {
    const t = ev.target;
    if (t && t.id === "voice-file-input") {
      const files = Array.from(t.files || []);
      t.value = "";
      handleVoiceFiles(files);
    }
  }

  // ---------------------------------------------------------------------------
  // Engine drawer
  // ---------------------------------------------------------------------------
  const drawer = document.getElementById("engine-drawer");
  const scrim = document.getElementById("scrim");

  function fillPresetSelect() {
    const sel = document.getElementById("ai-preset");
    if (!sel) return;
    sel.innerHTML = E.PROVIDER_PRESETS.map(function (p) {
      return '<option value="' + p.id + '">' + esc(p.label) + "</option>";
    }).join("") + '<option value="managed">站点托管引擎</option>';
    if (state.managed) sel.value = "managed";
  }
  function updateTempOutput() {
    const t = document.getElementById("ai-temp");
    const out = document.getElementById("ai-temp-val");
    if (t && out) out.textContent = Number(t.value).toFixed(2);
  }
  function setTestStatus(kind, message) {
    const box = document.getElementById("engine-test-status");
    if (!box) return;
    box.hidden = false;
    box.className = "test-status " + kind;
    box.innerHTML = "";
    const dot = document.createElement("span");
    dot.className = "status-dot";
    const span = document.createElement("span");
    span.textContent = message;
    box.appendChild(dot);
    box.appendChild(span);
  }
  function hideTestStatus() {
    const box = document.getElementById("engine-test-status");
    if (box) { box.hidden = true; box.textContent = ""; }
  }
  function syncDrawerForm() {
    document.getElementById("ai-preset").value = state.managed ? "managed" : (state.ai.preset || "custom");
    document.getElementById("ai-format").value = state.ai.format || "openai";
    document.getElementById("ai-base").value = state.ai.baseUrl || "";
    document.getElementById("ai-key").value = state.ai.apiKey || "";
    document.getElementById("ai-model").value = state.ai.model || "";
    document.getElementById("ai-temp").value = String(state.ai.temperature);
    document.getElementById("ai-max").value = String(state.ai.maxOutputTokens);
    document.getElementById("ai-key").type = "password";
    document.getElementById("ai-key-toggle").textContent = "显示";
    updateTempOutput();
    document.getElementById("managed-note").hidden = !state.managed;
    document.getElementById("engine-fields").hidden = state.managed;
    document.getElementById("managed-note-text").textContent = state.managed
      ? "模型：" + state.ai.model + "。生成时由站点后端调用，你不需要填写密钥。"
      : "";
  }
  function openDrawer() {
    if (!drawer) return;
    if (state.embed) {
      toast("在 ATiLink 百宝箱里，请在左侧「模型」里配置服务商与 API Key，人格拓印机会自动复用。", "error");
      return;
    }
    state.lastFocusBeforeDrawer = document.activeElement;
    hideTestStatus();
    fillPresetSelect();
    syncDrawerForm();
    drawer.classList.add("open");
    drawer.removeAttribute("inert");
    drawer.setAttribute("aria-hidden", "false");
    scrim.hidden = false;
    document.body.classList.add("drawer-open");
    setTimeout(function () {
      const target = state.managed ? document.getElementById("ai-test") : document.getElementById("ai-preset");
      if (target) try { target.focus(); } catch (e) { /* ignore */ }
    }, 60);
  }
  function closeDrawer() {
    if (!drawer || !drawer.classList.contains("open")) return;
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
    drawer.setAttribute("inert", "");
    scrim.hidden = true;
    document.body.classList.remove("drawer-open");
    if (state.lastFocusBeforeDrawer && state.lastFocusBeforeDrawer.focus) {
      try { state.lastFocusBeforeDrawer.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
  }
  function collectAiForm() {
    return {
      preset: document.getElementById("ai-preset").value,
      format: document.getElementById("ai-format").value,
      baseUrl: document.getElementById("ai-base").value.trim(),
      model: document.getElementById("ai-model").value.trim(),
      apiKey: document.getElementById("ai-key").value.trim(),
      temperature: Number(document.getElementById("ai-temp").value),
      maxOutputTokens: Math.max(256, Math.min(32768, Number(document.getElementById("ai-max").value) || 6144)),
    };
  }

  function bindDrawer() {
    if (!drawer) return;
    document.getElementById("engine-close").addEventListener("click", closeDrawer);
    document.getElementById("ai-save").addEventListener("click", function () {
      if (!state.managed) persistAi(collectAiForm());
      closeDrawer();
      updateEngineChips();
      if (state.screen === "review") { render(); }
      toast(state.managed ? "已保存" : "AI 引擎设置已保存", "success");
    });
    document.getElementById("ai-preset").addEventListener("change", function (ev) {
      const p = E.PROVIDER_PRESETS.find(function (x) { return x.id === ev.target.value; });
      if (!p) return;
      document.getElementById("ai-format").value = p.format;
      if (p.id !== "custom") {
        document.getElementById("ai-base").value = p.baseUrl;
        document.getElementById("ai-model").value = p.model;
      }
      hideTestStatus();
    });
    document.getElementById("ai-format").addEventListener("change", function () {
      hideTestStatus();
    });
    document.getElementById("ai-key-toggle").addEventListener("click", function () {
      const input = document.getElementById("ai-key");
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      this.textContent = show ? "隐藏" : "显示";
    });
    document.getElementById("ai-temp").addEventListener("input", updateTempOutput);
    document.getElementById("ai-key").addEventListener("input", function () {
      const key = this.value.trim();
      try {
        if (key) sessionStorage.setItem(SS_KEY, key);
        else sessionStorage.removeItem(SS_KEY);
      } catch (e) { /* ignore */ }
    });
    document.getElementById("ai-test").addEventListener("click", async function () {
      const btn = this;
      if (!state.managed) persistAi(collectAiForm());
      if (!engineReady()) {
        setTestStatus("error", "先填好 Base URL、模型名称和 API Key（本地模型可留空 Key）");
        return;
      }
      btn.disabled = true;
      updateEngineChips();
      setTestStatus("pending", "正在向模型发一个小测试，通常几秒就好…");
      try {
        const text = await callModel(E.buildTestMessages(), { temperature: 0, maxOutputTokens: 256 });
        const short = text.replace(/\s+/g, " ").trim().slice(0, 60);
        setTestStatus("success", "连接成功 · 模型回应了：" + short);
      } catch (err) {
        setTestStatus("error", "连接失败：" + (err && err.message ? err.message : String(err)));
      } finally {
        btn.disabled = false;
      }
    });
    scrim.addEventListener("click", closeDrawer);
    document.addEventListener("keydown", function (ev) {
      if (!drawer.classList.contains("open")) return;
      if (ev.key === "Escape") { ev.preventDefault(); closeDrawer(); return; }
      if (ev.key === "Tab") {
        const focusables = $$('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, details', drawer).filter(function (el) { return el.offsetParent !== null; });
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
        else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Proxy detection + boot
  // ---------------------------------------------------------------------------
  async function detectServer() {
    if (location.protocol !== "http:" && location.protocol !== "https:") return;
    try {
      const controller = new AbortController();
      const timer = setTimeout(function () { controller.abort(); }, 2200);
      const res = await fetch("/api/health", { signal: controller.signal, cache: "no-store" });
      clearTimeout(timer);
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.ok && data.app === "soulprint") {
        state.proxy = true;
        state.health = data;
        if (data.managedAI && data.managedAI.enabled) {
          state.managed = true;
          state.ai.model = data.managedAI.model || state.ai.model;
          state.ai.format = data.managedAI.format || state.ai.format;
        }
      }
    } catch (e) { /* static / standalone mode: call the provider directly from the browser */ }
  }

  async function loadEmbeddedEngine() {
    state.embedEngine = { configured: false, model: "", provider: "", error: "正在读取 ATiLink 模型配置…" };
    try {
      let url = "/api/toolbox/persona/info";
      if (state.embedToken) url += "?token=" + encodeURIComponent(state.embedToken);
      const res = await fetch(url, { cache: "no-store" });
      const data = await res.json().catch(function () { return null; });
      if (res.ok && data && data.ok && data.engine) {
        state.embedEngine = {
          configured: !!data.engine.configured,
          model: data.engine.model || "",
          provider: data.engine.provider || "",
          error: data.engine.error || "",
        };
        if (data.engine.model) state.ai.model = data.engine.model;
      } else {
        const msg = data && data.error && (data.error.message || (typeof data.error === "string" ? data.error : "")) || ("HTTP " + res.status);
        state.embedEngine = { configured: false, model: "", provider: "", error: "读取 ATiLink 模型配置失败：" + msg };
      }
    } catch (err) {
      state.embedEngine = { configured: false, model: "", provider: "", error: "无法读取 ATiLink 模型配置：" + (err && err.message ? err.message : "网络错误") };
    }
  }

  async function boot() {
    loadStorage();
    await loadVoiceClips();
    if (state.embed === "voice") state.screen = "voice";
    if (state.embed === "persona") await loadEmbeddedEngine();
    fillPresetSelect();
    bindDrawer();
    app.addEventListener("click", handleAppClick);
    app.addEventListener("input", handleAppInput);
    app.addEventListener("change", handleAppChange);
    if (!state.embed) await detectServer();
    render();
    updateEngineChips();
  }

  // Expose a tiny read-only debug surface for automated smoke tests; harmless in production.
  window.__SOULPRINT__ = {
    state: state,
    render: render,
    openDrawer: openDrawer,
    closeDrawer: closeDrawer,
    voiceRuntime: voiceRuntime,
  };

  boot();
})();
