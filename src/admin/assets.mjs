export const ADMIN_HTML = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light">
  <meta name="theme-color" content="#f4f1ea">
  <meta name="robots" content="noindex,nofollow">
  <title>采集室 · Persona Mirror</title>
  <link rel="stylesheet" href="/admin/styles.css">
  <script src="/admin/app.js" defer></script>
</head>
<body>
  <div class="workspace">
    <aside class="sidebar">
      <a class="brand" href="/admin" aria-label="采集室首页">
        <span class="brand-mark">采</span>
        <span class="brand-copy"><strong>采集室</strong><small>PERSONA MIRROR</small></span>
      </a>
      <div class="workspace-label">工作台</div>
      <nav class="nav-list" aria-label="管理导航">
        <a class="nav-item active" href="/admin" aria-current="page"><span class="nav-icon">▦</span>人物档案</a>
        <span class="nav-item muted" aria-disabled="true"><span class="nav-icon">◇</span>证据整理 <small>后续开放</small></span>
        <span class="nav-item muted" aria-disabled="true"><span class="nav-icon">⌘</span>模型岗位 <small>后续开放</small></span>
      </nav>
      <div class="sidebar-foot">
        <span class="secure-dot"></span>
        <div><strong>受保护的管理空间</strong><small>Cloudflare Access</small></div>
      </div>
    </aside>

    <main class="main">
      <header class="topbar">
        <div class="crumb"><span>工作台</span><span class="slash">/</span><strong>人物档案</strong></div>
        <div class="topbar-right"><span class="private-label"><span class="secure-dot"></span>仅管理员可见</span></div>
      </header>

      <section class="page">
        <div class="page-heading">
          <div>
            <p class="eyebrow">COLLECTION WORKSPACE</p>
            <h1>人物档案</h1>
            <p class="intro">把每个人的资料、证据与人格版本有序收集起来。</p>
          </div>
          <button class="button primary" id="create-button" type="button"><span class="plus">＋</span>新建档案</button>
        </div>

        <section class="stat-grid" aria-label="档案概况">
          <article class="stat-card"><span class="stat-label">当前档案</span><strong id="stat-people">—</strong><span class="stat-hint">未归档人物</span></article>
          <article class="stat-card"><span class="stat-label">人格档案</span><strong id="stat-profiles">—</strong><span class="stat-hint">已建立的档案版本线</span></article>
          <article class="stat-card"><span class="stat-label">证据条目</span><strong id="stat-evidence">—</strong><span class="stat-hint">已采集素材与片段</span></article>
          <article class="stat-card"><span class="stat-label">待核验</span><strong id="stat-pending">—</strong><span class="stat-hint">等待人工确认的证据</span></article>
        </section>

        <section class="erasure-diagnostics" id="erasure-diagnostics" hidden aria-labelledby="erasure-diagnostics-title">
          <div class="diagnostics-heading">
            <div>
              <h2 id="erasure-diagnostics-title">清理运维统计</h2>
              <p>以下数字是整个系统累计的失败尝试次数，不是失败人物数量；不会显示或保存具体人物、文件或对象信息。</p>
            </div>
            <button class="button light" id="erasure-diagnostics-refresh" type="button">刷新统计</button>
          </div>
          <div class="diagnostics-grid" id="erasure-diagnostics-grid" aria-live="polite"></div>
          <p class="diagnostics-status" id="erasure-diagnostics-status" role="status">正在读取全局统计…</p>
        </section>

        <section class="list-panel">
          <div class="list-heading">
            <div><h2>档案列表</h2><p id="list-caption">正在读取档案…</p></div>
            <label class="archive-switch"><input type="checkbox" id="show-archived"><span>显示已归档</span></label>
          </div>
          <div class="toolbar">
            <label class="search-box"><span aria-hidden="true">⌕</span><input id="search-input" type="search" maxlength="80" placeholder="搜索姓名或备注…" autocomplete="off"><kbd>/</kbd></label>
            <button class="button light" id="refresh-button" type="button">↻ <span>刷新</span></button>
          </div>
          <div id="people-list" class="people-list" aria-live="polite" aria-busy="true"></div>
          <div id="empty-state" class="empty-state" hidden>
            <div class="empty-symbol">◎</div>
            <strong id="empty-title">还没有人物档案</strong>
            <p id="empty-copy">新建一个档案，开始整理这个人的资料与证据。</p>
            <button class="button primary" id="empty-create-button" type="button">新建第一个档案</button>
          </div>
          <p class="list-limit">最多显示最近更新的 100 条档案。</p>
        </section>
      </section>
      <footer class="footer"><span>PERSONA MIRROR</span><span>资料仅用于授权的人格档案整理</span></footer>
    </main>
  </div>

  <dialog class="dialog" id="create-dialog" aria-labelledby="create-title">
    <form id="create-form" class="dialog-card">
      <div class="dialog-head"><div><p class="eyebrow">NEW COLLECTION</p><h2 id="create-title">新建人物档案</h2></div><button class="icon-button" type="button" data-close="create-dialog" aria-label="关闭">×</button></div>
      <label class="field"><span>人物名称 <i>必填</i></span><input id="create-name" name="displayName" maxlength="80" required placeholder="例如：林同学"></label>
      <label class="field"><span>备注 <i>选填</i></span><textarea id="create-notes" name="notes" maxlength="1500" rows="4" placeholder="记录资料来源、采集背景或需要注意的事项…"></textarea></label>
      <div class="dialog-actions"><button class="button light" type="button" data-close="create-dialog">取消</button><button class="button primary" type="submit" id="create-submit">创建档案</button></div>
    </form>
  </dialog>

  <dialog class="dialog detail-dialog" id="detail-dialog" aria-labelledby="detail-title">
    <form id="detail-form" class="dialog-card">
      <div class="dialog-head"><div><p class="eyebrow">PERSON RECORD</p><h2 id="detail-title">人物档案</h2><p class="dialog-subtitle" id="detail-id"></p></div><button class="icon-button" type="button" data-close="detail-dialog" aria-label="关闭">×</button></div>
      <div class="detail-metrics" id="detail-metrics"></div>
      <label class="field"><span>人物名称</span><input id="detail-name" maxlength="80" required></label>
      <label class="field"><span>备注</span><textarea id="detail-notes" maxlength="1500" rows="4"></textarea></label>
      <section class="share-section">
        <div class="section-title"><div><h3>公开问卷分享</h3><p class="section-hint">为这个人物创建专属答题链接；可选速写版或深描版，并限制有效期和提交次数。</p></div><span id="share-link-count">0 条</span></div>
        <div class="share-create-grid">
          <label class="field"><span>问卷版本</span><select id="share-survey-mode"><option value="quick">速写版 · 52 题</option><option value="deep" selected>深描版 · 204 题</option></select></label>
          <label class="field"><span>有效期</span><select id="share-expiry-days"><option value="7">7 天</option><option value="30" selected>30 天</option><option value="90">90 天</option><option value="never">永不过期</option></select></label>
          <label class="field"><span>最多提交次数</span><input id="share-max-submissions" type="number" min="1" max="100" step="1" value="1" inputmode="numeric"></label>
        </div>
        <p class="share-help">链接可直接发给参与者填写原版问卷。答题者提交后，答卷会显示在下方「参与者答卷」中；链接密钥只在创建时显示一次，数据库只保存密钥哈希。</p>
        <div class="share-actions"><button class="button primary" id="share-create-button" type="button">创建分享链接</button></div>
        <div class="share-created" id="share-created-result" hidden>
          <label class="field"><span>新链接（仅创建时显示）</span><input id="share-created-url" type="text" readonly></label>
          <div class="share-actions"><button class="button light" id="share-copy-button" type="button">复制链接</button></div>
          <p class="share-help">请先自行保存。关闭人物详情后不会再次显示原始密钥；这条链接现在可以发给参与者。</p>
        </div>
        <div class="share-link-list" id="share-link-list" aria-live="polite"><p class="import-empty">正在读取分享链接…</p></div>
      </section>
      <section class="submission-section">
        <div class="section-title">
          <div><h3>参与者答卷</h3><p class="section-hint">通过分享链接提交的原始问卷回答，仅 Owner 可查看。</p></div>
          <div class="submission-heading-actions"><span id="submission-count">0 份</span><button class="row-button" id="submission-refresh-button" type="button">刷新</button></div>
        </div>
        <div id="submission-list" class="submission-list" aria-live="polite" aria-busy="false"><p class="profile-empty">正在读取答卷…</p></div>
      </section>
      <section class="profile-section"><div class="section-title"><h3>人格档案</h3><span id="profile-count">0 条</span></div><div id="profile-list" class="profile-list"></div></section>
      <section class="import-section">
        <div class="section-title">
          <div><h3>资料导入</h3><p class="section-hint">原始文件会先校验 SHA-256，再由服务器流式存入私有对象存储。删除原始文件不会删除已提取的证据和历史修订。</p></div>
          <span id="import-task-count">0 个任务</span>
        </div>
        <div class="import-panel">
          <div class="import-toolbar">
            <label class="field"><span>资料类型</span>
              <select id="import-source-kind">
                <option value="chat_text">聊天文本（TXT / Markdown / JSON）</option>
                <option value="chat_image">聊天截图（JPG / PNG / WebP）</option>
                <option value="audio">音频（WAV / MP3 / OGG）</option>
                <option value="questionnaire">问卷结果（JSON）</option>
                <option value="other">其他文件（PDF / ZIP / 二进制）</option>
              </select>
            </label>
            <label class="field import-file-field"><span>选择文件 <i>最多 10 个，单个不超过 50 MiB</i></span>
              <input id="import-file-input" type="file" multiple>
            </label>
          </div>
          <p class="import-help">上传单文件不超过 50 MiB、单次任务合计不超过 100 MiB。当前自动提取仅支持聊天 TXT / Markdown / JSON 与问卷 JSON：单文件不超过 2 MiB、每任务合计不超过 8 MiB、最多生成 150 条证据。聊天截图、音频、PDF / ZIP 等目前仅保存原始文件，OCR、转写和其他格式解析尚未接入，会标记为暂不支持；同一任务混入暂不支持的文件时，整项任务会失败且不会写入部分证据。重新选择相同文件可继续未完成的上传；已上传文件会自动跳过。</p>
          <div id="import-selected-list" class="import-selected-list" aria-live="polite"><p class="import-empty">尚未选择文件。</p></div>
          <div id="import-progress" class="import-progress-list" aria-live="polite"></div>
          <div class="import-actions">
            <button class="button light" id="import-clear-button" type="button">清空选择</button>
            <button class="button primary" id="import-upload-button" type="button" disabled>校验并上传</button>
          </div>
        </div>
        <div class="section-title import-history-title"><h3>导入记录</h3><button class="row-button" id="import-refresh-button" type="button">刷新</button></div>
        <div id="import-job-list" class="import-job-list" aria-live="polite" aria-busy="false"><p class="import-empty">正在读取导入记录…</p></div>
      </section>
      <section class="evidence-section">
        <div class="section-title"><div><h3>证据条目</h3><p class="section-hint">只读预览 · 原始证据与修订历史不会被覆盖</p></div><span id="evidence-count">0 条</span></div>
        <div class="evidence-toolbar">
          <input id="evidence-search" type="search" maxlength="80" placeholder="搜索发言人或证据片段…" autocomplete="off" aria-label="搜索证据">
          <select id="evidence-state-filter" aria-label="按核验状态筛选">
            <option value="">全部状态</option>
            <option value="unreviewed">待核验</option>
            <option value="verified">已核验</option>
            <option value="corrected">已校正</option>
            <option value="rejected">已排除</option>
          </select>
        </div>
        <div id="evidence-list" class="evidence-list" aria-live="polite" aria-busy="false"></div>
        <button class="button light evidence-load-more" id="evidence-load-more" type="button" hidden>加载更多证据</button>
      </section>
      <section class="generation-section">
        <div class="section-title">
          <div><h3>生成统一 Skill</h3><p class="section-hint">使用最近一次问卷与已核验 / 已校正的聊天证据，合并生成一份最终人格 Skill。</p></div>
          <span id="generation-model-label">正在读取模型配置…</span>
        </div>
        <div class="generation-panel">
          <div class="generation-fields">
            <label class="field"><span>聊天记录中的本人发言人</span><select id="generation-speaker"><option value="">请先读取可用发言人…</option></select></label>
            <label class="field"><span>生成风格</span><select id="generation-portrait"><option value="faithful">写实复刻</option><option value="soft">柔光滤镜</option><option value="drama">戏剧放大</option></select></label>
          </div>
          <p id="generation-status" class="generation-status" role="status" aria-live="polite">正在读取问卷、聊天证据与服务配置…</p>
          <div class="generation-actions">
            <button class="button light" id="ai-test-button" type="button" disabled>测试 AI 连接</button>
            <button class="button primary" id="generate-skill-button" type="button" disabled>生成最终 Skill</button>
            <button class="button light" id="generation-refresh-button" type="button">刷新状态</button>
          </div>
          <p id="ai-connection-status" class="ai-test-status" role="status" aria-live="polite">连接测试只发送通用的「请回复 OK」请求，不会发送问卷、聊天记录或人物资料。</p>
          <p class="share-help">只有本人发言人标签匹配的聊天文本会作为口吻样本；未核验、已排除的证据不会发送给模型。生成时，所选问卷和聊天证据会发送至后台配置的 AI 服务商。</p>
        </div>
        <div id="skill-result" class="skill-result" hidden></div>
      </section>
      <section class="erase-section" id="erase-section" hidden>
        <div class="section-title">
          <div><h3>彻底清除人物资料</h3><p class="section-hint">这会不可逆地清除该人物的活动资料、原始文件及对象版本、证据、人格修订、问卷、分享和相关审计记录。备份、平台日志及第三方副本仍受各自保留规则约束。</p></div>
        </div>
        <p class="erase-status" id="erase-status" role="status" aria-live="polite">尚未申请清理。</p>
        <div class="erase-actions">
          <button class="button danger-quiet" id="erase-button" type="button">申请彻底清除</button>
          <button class="button light" id="erase-check-button" type="button" hidden>刷新清理状态</button>
        </div>
      </section>
      <div class="dialog-actions split-actions"><button class="button danger-quiet" id="archive-button" type="button">归档人物</button><div><button class="button light" type="button" data-close="detail-dialog">关闭</button><button class="button primary" type="submit" id="save-button">保存修改</button></div></div>
    </form>
  </dialog>

  <dialog class="dialog evidence-detail-dialog" id="evidence-detail-dialog" aria-labelledby="evidence-detail-title">
    <div class="dialog-card">
      <div class="dialog-head"><div><p class="eyebrow">EVIDENCE RECORD</p><h2 id="evidence-detail-title">证据详情</h2><p class="dialog-subtitle" id="evidence-detail-id"></p></div><button class="icon-button" type="button" data-close="evidence-detail-dialog" aria-label="关闭">×</button></div>
      <div id="evidence-detail-tags" class="evidence-detail-tags"></div>
      <div class="evidence-edit-toolbar"><span id="evidence-edit-hint">原始来源与 provenance 不可修改</span><button class="button light" id="evidence-edit-toggle" type="button">校正 / 核验</button></div>
      <form id="evidence-edit-form" class="evidence-edit-form" hidden>
        <label class="field"><span>发言人</span><input id="evidence-edit-speaker" maxlength="120"></label>
        <label class="field"><span>证据片段 <i>最多 4,000 字符</i></span><textarea id="evidence-edit-excerpt" maxlength="4000" rows="4" required></textarea></label>
        <label class="field"><span>上下文 <i>最多 6,000 字符</i></span><textarea id="evidence-edit-context" maxlength="6000" rows="4"></textarea></label>
        <label class="field"><span>发生时间 <i>ISO 8601，可留空</i></span><input id="evidence-edit-occurred-at" maxlength="40" placeholder="2026-12-20T10:30:00Z"></label>
        <label class="field"><span>核验状态</span><select id="evidence-edit-state">
          <option value="unreviewed">待核验</option>
          <option value="verified">已核验</option>
          <option value="corrected">已校正</option>
          <option value="rejected">已排除</option>
        </select></label>
        <label class="field"><span>修改 / 核验理由 <i>必填，2–500 字符</i></span><textarea id="evidence-edit-reason" maxlength="500" rows="3" required placeholder="说明依据、修改点或核验结论…"></textarea></label>
        <p class="evidence-edit-help">修改了文字内容或发生时间时，必须将状态设为“已校正”。只改变核验状态也会生成新版本。</p>
        <div class="dialog-actions"><button class="button light" id="evidence-edit-cancel" type="button">取消</button><button class="button primary" id="evidence-edit-submit" type="submit">保存为新版本</button></div>
      </form>
      <section class="evidence-detail-block"><h3>原始片段</h3><pre id="evidence-detail-excerpt" class="evidence-detail-text"></pre></section>
      <section class="evidence-detail-block"><h3>上下文</h3><pre id="evidence-detail-context" class="evidence-detail-text"></pre></section>
      <section class="evidence-detail-block"><h3>来源信息</h3><pre id="evidence-detail-provenance" class="evidence-detail-text"></pre></section>
      <section class="evidence-detail-block"><div class="section-title"><h3>历史修订</h3><span id="evidence-revision-count">0 条</span></div><div id="evidence-detail-revisions" class="evidence-revisions"></div></section>
      <div class="dialog-actions"><button class="button light" type="button" data-close="evidence-detail-dialog">关闭</button></div>
    </div>
  </dialog>

  <div class="toast-region" id="toast-region" role="status" aria-live="polite"></div>
</body>
</html>`;

export const ADMIN_CSS = String.raw`:root {
  color-scheme: light;
  --ink: #252923;
  --muted: #7c8178;
  --line: #e8e6df;
  --paper: #f7f6f1;
  --surface: #fff;
  --green: #45634e;
  --green-dark: #344c3b;
  --green-soft: #edf2ec;
  --gold: #b98c50;
  --red: #a84e42;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font-size: 14px; -webkit-font-smoothing: antialiased; }
button, input, textarea { font: inherit; }
button, a { -webkit-tap-highlight-color: transparent; }
button { cursor: pointer; }
a { color: inherit; text-decoration: none; }
.workspace { min-height: 100vh; display: grid; grid-template-columns: 246px minmax(0,1fr); }
.sidebar { background: #242b25; color: #f3f1e9; padding: 27px 18px 20px; display: flex; flex-direction: column; min-height: 100vh; }
.brand { display: flex; gap: 12px; align-items: center; padding: 0 9px 38px; }
.brand-mark { width: 38px; height: 38px; border: 1px solid #8d9a8a; border-radius: 12px 12px 12px 4px; display: grid; place-items: center; color: #f1e5cf; font-family: serif; font-size: 20px; }
.brand-copy { display: flex; flex-direction: column; gap: 4px; }
.brand-copy strong { font-size: 17px; font-weight: 650; letter-spacing: .08em; }
.brand-copy small { font-size: 9px; color: #aab4a7; letter-spacing: .19em; }
.workspace-label { color: #8e9a8d; font-size: 10px; letter-spacing: .16em; padding: 0 12px 12px; text-transform: uppercase; }
.nav-list { display: grid; gap: 5px; }
.nav-item { min-height: 43px; padding: 0 12px; border-radius: 8px; display: flex; align-items: center; gap: 12px; color: #c4ccc2; font-size: 13px; }
.nav-item.active { background: #3a493c; color: #fff; }
.nav-icon { width: 18px; font-size: 17px; text-align: center; color: #c1cdbd; }
.nav-item.muted { color: #7e897e; cursor: default; }
.nav-item small { margin-left: auto; font-size: 9px; color: #839083; }
.sidebar-foot { margin-top: auto; border-top: 1px solid #414b42; padding: 18px 7px 4px; display: flex; gap: 10px; align-items: flex-start; }
.sidebar-foot div { display: grid; gap: 4px; }
.sidebar-foot strong { font-size: 11px; font-weight: 550; color: #dce3d9; }
.sidebar-foot small { font-size: 10px; color: #879387; }
.secure-dot { display: inline-block; width: 7px; height: 7px; flex: 0 0 7px; background: #8bb28d; border-radius: 50%; box-shadow: 0 0 0 3px rgba(139,178,141,.12); }
.main { min-width: 0; display: flex; flex-direction: column; }
.topbar { height: 66px; background: rgba(255,255,255,.72); border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; align-items: center; padding: 0 42px; }
.crumb { display: flex; gap: 11px; align-items: center; color: #92958d; font-size: 12px; }
.crumb strong { color: #4b5149; font-weight: 600; }
.slash { color: #c6c7c0; }
.private-label { display: flex; align-items: center; gap: 9px; font-size: 11px; color: #798277; }
.page { width: min(1120px,100%); margin: 0 auto; padding: 44px 42px 30px; flex: 1; }
.page-heading { display: flex; justify-content: space-between; align-items: flex-end; gap: 22px; margin-bottom: 27px; }
.eyebrow { margin: 0 0 9px; font-size: 9px; letter-spacing: .19em; font-weight: 700; color: #9a927e; }
h1, h2, h3, p { margin-top: 0; }
h1 { font-family: Georgia, "Songti SC", serif; font-size: clamp(29px,4vw,38px); font-weight: 500; letter-spacing: .03em; margin: 0 0 8px; }
.intro { color: var(--muted); font-size: 13px; margin: 0; }
.button { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 39px; padding: 0 15px; border: 1px solid transparent; border-radius: 7px; font-size: 12px; font-weight: 600; transition: background .15s,border-color .15s,transform .15s; }
.button:focus-visible, input:focus-visible, textarea:focus-visible, a:focus-visible { outline: 3px solid rgba(83,119,91,.25); outline-offset: 2px; }
.button:active { transform: translateY(1px); }
.button.primary { background: var(--green); color: white; }
.button.primary:hover { background: var(--green-dark); }
.button.light { background: white; border-color: var(--line); color: #5f665d; }
.button.light:hover { background: #f8f8f4; border-color: #d8d9d0; }
.button .plus { font-size: 17px; line-height: 1; font-weight: 400; }
.stat-grid { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 13px; margin-bottom: 25px; }
.stat-card { min-height: 112px; padding: 17px 18px; border: 1px solid var(--line); border-radius: 9px; background: #fff; display: flex; flex-direction: column; align-items: flex-start; }
.stat-label { color: #81877e; font-size: 11px; }
.stat-card strong { font-family: Georgia,serif; font-size: 29px; line-height: 1.2; font-weight: 500; margin: 7px 0 3px; color: #37443a; }
.stat-hint { color: #a3a69e; font-size: 10px; }
.erasure-diagnostics { margin: 0 0 25px; padding: 17px 18px 13px; border: 1px solid var(--line); border-radius: 10px; background: #fff; }
.diagnostics-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; margin-bottom: 13px; }
.diagnostics-heading h2 { margin: 0 0 5px; font-family: Georgia,"Songti SC",serif; font-size: 18px; font-weight: 500; }
.diagnostics-heading p { max-width: 720px; margin: 0; color: #92988e; font-size: 10px; line-height: 1.6; }
.diagnostics-heading .button { flex: 0 0 auto; min-height: 33px; }
.diagnostics-grid { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 8px; }
.diagnostic-stat { min-width: 0; padding: 10px 11px; border: 1px solid #eeeee8; border-radius: 7px; background: #fcfcfa; display: grid; gap: 5px; }
.diagnostic-stat strong { color: #425546; font-family: Georgia,serif; font-size: 22px; line-height: 1.2; font-weight: 500; font-variant-numeric: tabular-nums; }
.diagnostic-stat span { color: #899086; font-size: 9px; }
.diagnostics-status { margin: 9px 0 0; color: #a0a59b; font-size: 9px; }
#erasure-diagnostics-refresh:disabled { opacity: .55; cursor: wait; }
.list-panel { border: 1px solid var(--line); border-radius: 10px; background: #fff; overflow: hidden; }
.list-heading { padding: 20px 22px 15px; display: flex; align-items: center; justify-content: space-between; gap: 15px; }
.list-heading h2 { font-family: Georgia,"Songti SC",serif; font-size: 19px; font-weight: 500; margin: 0 0 5px; }
.list-heading p { font-size: 11px; color: #969b92; margin: 0; }
.archive-switch { display: flex; align-items: center; gap: 8px; color: #747b71; font-size: 11px; cursor: pointer; }
.archive-switch input { accent-color: var(--green); }
.toolbar { padding: 0 22px 16px; display: flex; gap: 9px; }
.search-box { flex: 1; min-width: 0; height: 39px; border: 1px solid var(--line); background: #fbfbf9; border-radius: 7px; display: flex; align-items: center; gap: 9px; padding: 0 11px; color: #969a91; }
.search-box > span { font-size: 20px; transform: rotate(-15deg); }
.search-box input { outline: none; border: 0; background: transparent; min-width: 0; flex: 1; color: var(--ink); font-size: 12px; }
.search-box input::placeholder { color: #b0b3ab; }
.search-box kbd { border: 1px solid #e4e4de; background: white; border-radius: 4px; padding: 2px 5px; font: 10px ui-monospace,monospace; color: #a2a69d; }
.people-list { border-top: 1px solid #efeee9; }
.person-row { padding: 16px 22px; display: flex; align-items: center; gap: 14px; border-bottom: 1px solid #f0efeb; }
.person-row:last-child { border-bottom: 0; }
.person-avatar { width: 39px; height: 39px; border-radius: 12px; background: #eef2eb; color: #54705a; display: grid; place-items: center; font-family: Georgia,serif; font-size: 17px; flex: 0 0 39px; }
.person-row.archived .person-avatar { background: #f1f0ed; color: #999b93; }
.person-main { min-width: 0; flex: 1; border: 0; background: transparent; padding: 0; text-align: left; color: inherit; cursor: pointer; }
.person-name-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 5px; }
.person-name { font-size: 13px; font-weight: 650; color: #343b34; }
.person-note { font-size: 11px; color: #92988e; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: min(580px,60vw); }
.person-meta { display: flex; gap: 13px; align-items: center; color: #8f958b; font-size: 10px; white-space: nowrap; }
.person-meta b { color: #626e60; font-weight: 600; }
.person-actions { display: flex; align-items: center; gap: 7px; }
.tag { display: inline-flex; align-items: center; min-height: 19px; padding: 0 7px; border-radius: 4px; font-size: 9px; background: #f0f2ed; color: #627263; }
.tag.archived { background: #f1f0ed; color: #8b8d85; }
.row-button { min-height: 31px; padding: 0 10px; border: 1px solid #e8e8e2; background: white; border-radius: 6px; color: #6b7469; font-size: 10px; }
.row-button:hover { background: #f8f8f4; }
.empty-state { padding: 48px 20px 43px; text-align: center; }
.empty-symbol { margin: 0 auto 11px; width: 44px; height: 44px; border: 1px solid #e5e9e2; color: #91a08d; border-radius: 50%; display: grid; place-items: center; font-family: Georgia,serif; font-size: 25px; }
.empty-state strong { font-family: Georgia,"Songti SC",serif; font-size: 17px; font-weight: 500; }
.empty-state p { font-size: 11px; color: #999e95; margin: 8px 0 18px; }
.list-limit { font-size: 10px; color: #a8aca4; margin: 0; padding: 13px 22px; border-top: 1px solid #f0efeb; }
.footer { border-top: 1px solid var(--line); padding: 17px 42px 20px; display: flex; justify-content: space-between; color: #a3a79e; font-size: 9px; letter-spacing: .08em; }
.footer span:last-child { letter-spacing: 0; }
.dialog { padding: 0; border: 0; background: transparent; width: min(520px,calc(100% - 28px)); max-width: none; max-height: min(90vh,820px); overflow: visible; }
.dialog::backdrop { background: rgba(28,35,29,.48); backdrop-filter: blur(3px); }
.dialog-card { max-height: min(90vh,820px); overflow-y: auto; border-radius: 13px; background: white; padding: 25px; box-shadow: 0 22px 70px rgba(24,31,24,.22); }
.dialog-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; margin-bottom: 22px; }
.dialog-head .eyebrow { margin-bottom: 6px; }
.dialog-head h2 { font-family: Georgia,"Songti SC",serif; font-weight: 500; font-size: 24px; margin: 0; }
.dialog-subtitle { font: 10px ui-monospace,monospace; color: #a3a79f; margin: 6px 0 0; }
.icon-button { width: 32px; height: 32px; border: 1px solid var(--line); border-radius: 50%; background: white; color: #82877f; font-size: 21px; line-height: 1; }
.field { display: grid; gap: 8px; margin-bottom: 16px; }
.field > span { color: #687166; font-size: 11px; font-weight: 600; }
.field i { margin-left: 5px; color: #a5a89f; font-style: normal; font-weight: 400; }
.field input, .field textarea { width: 100%; border: 1px solid #e4e6df; border-radius: 7px; background: #fcfcfa; color: var(--ink); padding: 11px 12px; outline: none; font-size: 12px; resize: vertical; }
.field input:focus, .field textarea:focus { border-color: #91a58f; background: white; }
.field input::placeholder, .field textarea::placeholder { color: #b2b6ad; }
.dialog-actions { display: flex; justify-content: flex-end; gap: 8px; padding-top: 6px; }
.detail-metrics { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 8px; margin: -3px 0 18px; }
.metric { border-radius: 7px; background: #f6f7f3; padding: 11px 12px; display: grid; gap: 4px; }
.metric strong { font-family: Georgia,serif; font-weight: 500; font-size: 21px; color: #425546; }
.metric span { color: #899086; font-size: 10px; }
.share-section { margin: 21px 0 13px; padding-top: 17px; border-top: 1px solid #efeee9; }
.share-create-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px,1fr)); gap: 9px; }
.share-create-grid .field { min-width: 0; margin: 0; }
.share-create-grid .field > span, .share-created .field > span { font-size: 10px; margin-bottom: 6px; }
.share-create-grid select, .share-create-grid input, .share-created input { width: 100%; min-width: 0; min-height: 36px; border: 1px solid #e7e8e1; border-radius: 6px; background: white; color: #687166; padding: 6px 9px; font-size: 10px; }
.share-help { color: #969d91; font-size: 9px; line-height: 1.6; margin: 9px 0; }
.share-actions { display: flex; justify-content: flex-end; gap: 8px; margin: 9px 0; }
.share-created { border: 1px solid #e6e9e1; border-radius: 7px; padding: 10px; margin-top: 10px; background: #fafbf8; }
.share-created .field { margin: 0; }
.share-created input { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
.share-link-list { display: grid; gap: 7px; margin-top: 10px; }
.share-link-card { display: grid; gap: 6px; border: 1px solid #eeeee8; border-radius: 7px; padding: 10px; background: white; }
.share-link-head { display: flex; align-items: center; justify-content: space-between; gap: 9px; }
.share-link-head strong { color: #525b51; font-size: 10px; }
.share-link-meta { color: #93998f; font-size: 9px; line-height: 1.6; }
.share-link-status { color: #627263; background: #f0f2ed; border-radius: 4px; padding: 4px 6px; font-size: 9px; }
.share-link-status.expired, .share-link-status.revoked, .share-link-status.full { color: #9c5d54; background: #f6ecea; }
.submission-section { margin: 21px 0 13px; padding-top: 17px; border-top: 1px solid #efeee9; }
.submission-heading-actions { display: flex; align-items: center; gap: 8px; }
.submission-list { display: grid; gap: 8px; }
.submission-card { border: 1px solid #eeeee8; border-radius: 7px; background: #fff; padding: 10px 11px; }
.submission-card summary { display: flex; align-items: center; justify-content: space-between; gap: 10px; cursor: pointer; color: #525b51; font-size: 10px; font-weight: 650; }
.submission-card summary::marker { color: #9aa092; }
.submission-meta { color: #93998f; font-size: 9px; font-weight: 400; }
.submission-answer-list { display: grid; gap: 9px; margin-top: 12px; padding-top: 11px; border-top: 1px solid #f0efeb; }
.submission-answer-row { display: grid; gap: 3px; }
.submission-answer-row strong { color: #667060; font-size: 10px; font-weight: 650; }
.submission-answer-row p { margin: 0; color: #444b42; font-size: 10px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.submission-empty-answer { color: #a2a79d !important; }
.generation-section { margin: 21px 0 13px; padding-top: 17px; border-top: 1px solid #efeee9; }
.generation-panel { border: 1px solid #eeeee8; border-radius: 8px; padding: 12px; background: #fcfcfa; }
.generation-fields { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 10px; }
.generation-fields .field { min-width: 0; margin: 0; }
.generation-fields select { width: 100%; min-height: 36px; border: 1px solid #e7e8e1; border-radius: 6px; background: white; color: #687166; padding: 6px 9px; font-size: 10px; }
.generation-status { margin: 10px 0; border-radius: 7px; background: #f5f6f2; color: #687166; padding: 10px 11px; font-size: 10px; line-height: 1.7; white-space: pre-wrap; }
.generation-status.error { color: #9c5149; background: #f8eeec; }
.generation-status.success { color: #42634a; background: #eff4ee; }
.generation-actions { display: flex; justify-content: flex-end; gap: 8px; }
.generation-actions .button:disabled { cursor: not-allowed; opacity: .48; }
.ai-test-status { margin: 8px 0 0; color: #92988e; font-size: 9px; line-height: 1.6; }
.ai-test-status.success { color: #42634a; }
.ai-test-status.error { color: #9c5149; }
.skill-result { display: grid; gap: 10px; margin-top: 10px; border: 1px solid #e5e9e1; border-radius: 8px; background: white; padding: 12px; }
.skill-result-head { display: grid; gap: 4px; }
.skill-result-head strong { color: #445346; font-size: 13px; }
.skill-result-head p { margin: 0; color: #788174; font-size: 10px; line-height: 1.6; }
.skill-keywords { display: flex; flex-wrap: wrap; gap: 5px; }
.skill-keyword { border-radius: 999px; background: #f0f2ed; color: #627263; padding: 3px 7px; font-size: 9px; }
.skill-output-group { display: grid; gap: 5px; }
.skill-output-group label { color: #667060; font-size: 10px; font-weight: 650; }
.skill-output { width: 100%; min-height: 120px; max-height: 260px; resize: vertical; border: 1px solid #e7e8e1; border-radius: 6px; background: #fcfcfa; color: #444b42; padding: 9px; font: 10px/1.7 ui-monospace, SFMono-Regular, Consolas, monospace; }
.skill-output.compact { min-height: 76px; }
.skill-samples { display: grid; gap: 5px; }
.skill-sample { margin: 0; padding: 7px 9px; border-left: 2px solid #a8b4a4; background: #f7f8f5; color: #586354; font-size: 10px; line-height: 1.6; white-space: pre-wrap; }
.skill-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 7px; }
@media (max-width: 640px) {
  .generation-fields { grid-template-columns: 1fr; }
  .generation-actions .button { flex: 1; }
}
.profile-section { margin: 21px 0 13px; padding-top: 17px; border-top: 1px solid #efeee9; }
.section-title { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.section-title h3 { font-size: 12px; margin: 0; font-weight: 650; }
.section-title span { color: #9da197; font-size: 10px; }
.profile-list { display: grid; gap: 7px; }
.profile-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 11px; border: 1px solid #eeeee8; border-radius: 7px; }
.profile-item strong { font-size: 11px; font-weight: 600; }
.profile-item span { color: #92988e; font-size: 9px; }
.profile-empty { color: #a2a79d; font-size: 11px; padding: 8px 0; }
.section-hint { color: #9da197; font-size: 9px; margin: 4px 0 0; font-weight: 400; }
.import-section { margin: 21px 0 13px; padding-top: 17px; border-top: 1px solid #efeee9; }
.import-panel { border: 1px solid #eeeee8; border-radius: 8px; padding: 13px; background: #fcfcfa; }
.import-toolbar { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.4fr); gap: 12px; }
.import-toolbar .field { margin: 0; min-width: 0; }
.import-toolbar .field > span { font-size: 10px; margin-bottom: 6px; }
.import-toolbar select, .import-toolbar input { width: 100%; min-width: 0; min-height: 36px; border: 1px solid #e7e8e1; border-radius: 6px; background: white; color: #687166; padding: 6px 9px; font-size: 10px; }
.import-toolbar input { padding: 7px; }
.import-help { color: #969d91; font-size: 9px; line-height: 1.6; margin: 9px 0; }
.import-selected-list, .import-progress-list, .import-job-list { display: grid; gap: 7px; }
.import-empty { color: #a2a79d; font-size: 10px; padding: 8px 2px; margin: 0; }
.import-selected-row, .import-file-row, .import-progress-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; padding: 8px 9px; border: 1px solid #eeeee8; border-radius: 6px; background: white; }
.import-selected-row > div, .import-file-main, .import-progress-main { display: grid; gap: 3px; min-width: 0; }
.import-selected-row strong, .import-file-main strong, .import-progress-main strong { color: #50594f; font-size: 10px; font-weight: 600; overflow-wrap: anywhere; }
.import-selected-row small, .import-file-main small, .import-progress-main small { color: #9a9f96; font-size: 9px; overflow-wrap: anywhere; }
.import-job-card { border: 1px solid #eeeee8; border-radius: 7px; padding: 10px; background: white; }
.import-job-head { display: flex; align-items: center; justify-content: space-between; gap: 9px; flex-wrap: wrap; margin-bottom: 7px; }
.import-job-head strong { font-size: 10px; color: #525b51; }
.import-job-meta { color: #93998f; font-size: 9px; margin: 0 0 7px; }
.import-file-list { display: grid; gap: 5px; }
.import-status { flex: 0 0 auto; font-size: 9px; color: #667567; background: #f0f2ed; border-radius: 4px; padding: 4px 6px; }
.import-status.failed { color: #9c5d54; background: #f6ecea; }
.import-status.uploaded { color: #4e7252; background: #edf3ec; }
.import-progress-row { display: block; }
.import-progress-head { display: flex; justify-content: space-between; gap: 8px; align-items: center; }
.import-progress-head .import-status { margin-left: auto; }
.import-progress-bar { display: block; width: 100%; height: 5px; margin-top: 7px; accent-color: #63816a; }
.import-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
.import-actions .button:disabled { cursor: not-allowed; opacity: .48; }
.import-history-title { margin-top: 17px; }
.import-history-title .row-button { min-height: 27px; }
.evidence-section { margin: 21px 0 13px; padding-top: 17px; border-top: 1px solid #efeee9; }
.evidence-toolbar { display: grid; grid-template-columns: minmax(0,1fr) 128px; gap: 8px; margin: 0 0 10px; }
.evidence-toolbar input, .evidence-toolbar select { min-width: 0; width: 100%; height: 35px; border: 1px solid #e7e8e1; border-radius: 6px; background: #fcfcfa; color: #687166; padding: 0 9px; font-size: 10px; outline: none; }
.evidence-toolbar input:focus, .evidence-toolbar select:focus { border-color: #91a58f; background: white; }
.evidence-toolbar input::placeholder { color: #b2b6ad; }
.evidence-list { display: grid; gap: 8px; }
.evidence-card { border: 1px solid #eeeee8; border-radius: 7px; padding: 11px 12px; background: #fff; min-width: 0; }
.evidence-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 7px; }
.evidence-labels { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.evidence-state { background: #f0f2ed; color: #627263; }
.evidence-state.verified { background: #edf3ec; color: #4e7252; }
.evidence-state.corrected { background: #f7f1e7; color: #92713f; }
.evidence-state.rejected { background: #f6ecea; color: #9c5d54; }
.evidence-excerpt { margin: 0 0 8px; color: #51584f; font-size: 11px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
.evidence-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; color: #9a9f96; font-size: 9px; }
.evidence-empty { color: #a2a79d; font-size: 11px; padding: 10px 2px; }
.evidence-loading { color: #899187; font-size: 10px; padding: 10px 2px; }
.evidence-load-more { width: 100%; margin-top: 8px; }
.evidence-detail-dialog { width: min(700px,calc(100% - 24px)); }
.evidence-detail-tags { display: flex; gap: 7px; align-items: center; flex-wrap: wrap; margin: -5px 0 14px; }
.evidence-detail-block { margin: 17px 0 0; }
.evidence-detail-block h3 { color: #687166; font-size: 11px; font-weight: 650; margin: 0 0 8px; }
.evidence-detail-text { margin: 0; border: 1px solid #eeeee8; border-radius: 7px; background: #fcfcfa; color: #51584f; padding: 12px; white-space: pre-wrap; overflow-wrap: anywhere; font: 11px/1.7 ui-monospace, SFMono-Regular, Consolas, monospace; max-height: 220px; overflow: auto; }
.evidence-revisions { display: grid; gap: 8px; }
.revision-item { border: 1px solid #eeeee8; border-radius: 7px; padding: 10px 11px; }
.revision-item summary { cursor: pointer; color: #4c594d; font-size: 11px; font-weight: 600; }
.revision-note { margin: 7px 0 0; color: #92988e; font-size: 10px; }
.revision-json { margin-top: 8px; max-height: 260px; }
.revision-empty { color: #a2a79d; font-size: 11px; padding: 8px 0; }
.evidence-edit-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 0 0; border-top: 1px solid #efeee9; }
.evidence-edit-toolbar span { color: #969d92; font-size: 9px; }
.evidence-edit-form { margin-top: 12px; padding: 14px; border: 1px solid #e8ebe3; border-radius: 8px; background: #fbfcf9; }
.evidence-edit-form .field { margin-bottom: 11px; }
.evidence-edit-form .field input, .evidence-edit-form .field textarea, .evidence-edit-form .field select { font-size: 11px; }
.evidence-edit-help { margin: 2px 0 10px; color: #899187; font-size: 10px; line-height: 1.6; }
.evidence-edit-form .dialog-actions { padding-top: 4px; }
.erase-section { margin: 22px 0 4px; padding: 16px 14px; border: 1px solid #f0dfdc; border-radius: 8px; background: #fffaf9; }
.erase-section .section-title { margin-bottom: 9px; }
.erase-section .section-title h3 { color: #8f463e; }
.erase-status { margin: 0 0 10px; color: #777e73; font-size: 10px; line-height: 1.7; }
.erase-status.pending { color: #8f5b39; }
.erase-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.erase-actions .button:disabled { cursor: not-allowed; opacity: .5; }
.tag.erasure-pending { color: #8b5c35; background: #f8efe3; }
.split-actions { justify-content: space-between; align-items: center; border-top: 1px solid #efeee9; margin-top: 18px; padding-top: 16px; }
.split-actions > div { display: flex; gap: 8px; }
.button.danger-quiet { background: #fff; border-color: #f0e2df; color: var(--red); }
.button.danger-quiet:hover { background: #fcf5f3; }
.toast-region { position: fixed; z-index: 10; right: 22px; bottom: 22px; display: grid; gap: 8px; }
.toast { max-width: min(360px,calc(100vw - 32px)); border-radius: 8px; padding: 12px 15px; background: #29352c; color: white; box-shadow: 0 8px 30px rgba(20,30,22,.2); font-size: 12px; animation: toast-in .18s ease-out; }
.toast.error { background: #8f463e; }
@keyframes toast-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
[hidden] { display: none !important; }
@media (max-width: 900px) {
  .workspace { grid-template-columns: 205px minmax(0,1fr); }
  .topbar { padding: 0 25px; }
  .page { padding: 35px 25px 25px; }
  .footer { padding-left: 25px; padding-right: 25px; }
  .stat-grid { grid-template-columns: repeat(2,minmax(0,1fr)); }
  .diagnostics-grid { grid-template-columns: repeat(2,minmax(0,1fr)); }
  .person-meta { display: none; }
}
@media (max-width: 640px) {
  .workspace { display: block; }
  .sidebar { min-height: 0; padding: 13px 15px 10px; }
  .brand { padding: 0 2px 12px; }
  .brand-mark { width: 32px; height: 32px; border-radius: 10px 10px 10px 3px; font-size: 17px; }
  .brand-copy strong { font-size: 15px; }
  .brand-copy small { font-size: 8px; }
  .workspace-label, .sidebar-foot { display: none; }
  .nav-list { display: flex; gap: 5px; overflow-x: auto; }
  .nav-item { min-height: 34px; padding: 0 10px; flex: 0 0 auto; font-size: 11px; }
  .nav-item small { display: none; }
  .nav-icon { font-size: 14px; width: 13px; }
  .topbar { height: 48px; padding: 0 17px; }
  .private-label { font-size: 9px; }
  .page { padding: 28px 15px 22px; }
  .page-heading { align-items: flex-start; margin-bottom: 21px; gap: 12px; }
  h1 { font-size: 29px; }
  .intro { max-width: 240px; line-height: 1.55; font-size: 11px; }
  .page-heading > .button { min-height: 36px; padding: 0 10px; font-size: 10px; white-space: nowrap; }
  .stat-grid { gap: 8px; margin-bottom: 16px; }
  .diagnostics-heading { align-items: flex-start; }
  .diagnostics-heading h2 { font-size: 16px; }
  .diagnostics-heading p { font-size: 9px; }
  .erasure-diagnostics { padding: 13px 12px 11px; margin-bottom: 16px; }
  .diagnostics-grid { gap: 6px; }
  .diagnostic-stat { padding: 8px; }
  .diagnostic-stat strong { font-size: 19px; }
  .stat-card { min-height: 91px; padding: 12px 13px; }
  .stat-card strong { font-size: 25px; margin: 5px 0 2px; }
  .stat-label, .stat-hint { font-size: 9px; }
  .list-heading { padding: 16px 14px 12px; }
  .list-heading h2 { font-size: 17px; }
  .list-heading p { font-size: 9px; }
  .archive-switch { font-size: 9px; gap: 5px; white-space: nowrap; }
  .toolbar { padding: 0 13px 12px; }
  .search-box { height: 36px; }
  .search-box kbd { display: none; }
  .button.light { min-height: 36px; padding: 0 10px; }
  .person-row { padding: 13px; gap: 9px; }
  .person-avatar { width: 34px; height: 34px; flex-basis: 34px; border-radius: 10px; font-size: 14px; }
  .person-name { font-size: 11px; }
  .person-note { max-width: 50vw; font-size: 9px; }
  .row-button { min-height: 29px; padding: 0 8px; font-size: 9px; }
  .tag { min-height: 17px; font-size: 8px; }
  .footer { padding: 14px 16px 17px; font-size: 8px; }
  .dialog-card { padding: 20px 17px; }
  .dialog-head h2 { font-size: 21px; }
  .import-panel { padding: 10px; }
  .import-toolbar { grid-template-columns: 1fr; gap: 8px; }
  .import-toolbar .field > span { font-size: 9px; }
  .import-toolbar select, .import-toolbar input { font-size: 9px; }
  .import-actions { justify-content: stretch; }
  .import-actions .button { flex: 1; font-size: 9px; }
  .import-selected-row, .import-file-row, .import-progress-row { padding: 7px; }
  .evidence-toolbar { grid-template-columns: minmax(0,1fr) 112px; gap: 6px; }
  .evidence-toolbar input, .evidence-toolbar select { font-size: 9px; padding: 0 7px; }
  .evidence-detail-text { max-height: 180px; }
  .toast-region { right: 12px; bottom: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { scroll-behavior: auto !important; animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }
}`;

export const ADMIN_JS = String.raw`(() => {
  "use strict";

  const state = { people: [], activePerson: null, isOwner: false, erasureSubmitting: false, diagnosticsLoading: false, query: "", includeArchived: false, loading: false, listRequestId: 0, timer: null, evidence: [], evidenceCursor: null, evidenceQuery: "", evidenceState: "", evidenceTotal: 0, evidenceLoading: false, evidenceRequestId: 0, evidenceTimer: null, evidenceDetailRequestId: 0, activeEvidenceDetail: null, evidenceEditSubmitting: false, importJobs: [], importManifestFiles: [], importLoading: false, importRequestId: 0, importUploading: false, shareLinks: [], shareLoading: false, shareCreating: false, shareRequestId: 0, submissions: [], submissionQuestionLabels: {}, submissionLoading: false, submissionRequestId: 0, generationStatus: null, generationLoading: false, generationBusy: false, generationRequestId: 0, aiTestBusy: false, aiTestMessage: "", aiTestError: false };
  const $ = (selector) => document.querySelector(selector);
  const list = $("#people-list");
  const empty = $("#empty-state");
  const createDialog = $("#create-dialog");
  const detailDialog = $("#detail-dialog");
  const evidenceDetailDialog = $("#evidence-detail-dialog");

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function toast(message, isError) {
    const node = element("div", isError ? "toast error" : "toast", message);
    $("#toast-region").append(node);
    window.setTimeout(() => node.remove(), 3200);
  }

  function friendlyError(code) {
    const messages = {
      cloudflare_access_required: "请先通过 Cloudflare Access 管理员验证。",
      admin_access_not_configured: "管理员访问尚未配置完整。",
      database_unavailable: "数据库暂时不可用，请稍后重试。",
      database_write_failed: "保存失败，数据没有完成写入。",
      invalid_share_survey_mode: "问卷版本无效，请选择速写版或深描版。",
      invalid_share_expiry_days: "有效期请设置为 1–365 天或永不过期。",
      invalid_share_submission_limit: "最多提交次数必须为 1–100 的整数。",
      unsupported_share_link_field: "分享链接设置包含不支持的字段。",
      share_link_already_revoked: "该分享链接已经撤销。",
      share_link_changed_concurrently: "链接状态刚刚发生变化，请刷新后重试。",
      survey_submissions_unavailable: "暂时无法读取答卷，请刷新后重试。",
      ai_not_configured: "后台 AI 服务尚未配置，请先设置 Worker Secret：SOULPRINT_API_KEY。",
      ai_connection_test_unavailable: "AI 连接测试暂时未完成，请检查后台配置后重试。",
      unsupported_ai_test_field: "连接测试请求不应包含其他资料。",
      survey_submission_required: "该人物还没有公开问卷答卷。",
      survey_answers_insufficient: "问卷完成度不足，无法生成可靠的人格 Skill。",
      target_speaker_required: "请选择聊天记录中代表本人的发言人。",
      target_speaker_not_found: "所选发言人没有可用的已核验聊天证据，请刷新后检查。",
      verified_chat_evidence_required: "没有找到该发言人的已核验 / 已校正聊天证据。",
      ai_provider_timeout: "AI 服务响应超时，请稍后重试。",
      ai_provider_unreachable: "暂时无法连接后台 AI 服务。",
      ai_provider_request_failed: "后台 AI 服务拒绝了本次生成请求，请检查服务商配置。",
      ai_provider_empty_response: "后台 AI 服务没有返回可用内容。",
      ai_output_incomplete: "AI 返回的人格内容不完整，没有保存。",
      person_not_available_for_generation: "人物已归档或被冻结，当前不能生成 Skill。",
      persona_generation_unavailable: "生成没有完成，尚未保存新的 Skill 修订。请刷新后重试。",
      write_rate_limit_exceeded: "操作过于频繁，请稍后再试。",
      cross_origin_request_blocked: "请求来源校验失败，请刷新页面后重试。",
      person_is_already_archived: "该档案已经归档。",
      person_is_not_archived: "该档案当前并未归档。",
      not_found: "档案不存在，可能已被移除。",
      owner_required: "只有 Owner 可以申请彻底清除人物资料。",
      explicit_erasure_confirmation_required: "确认信息不正确，未提交彻底清理申请。",
      person_erasure_in_progress: "该人物已经冻结，正在等待后台完成彻底清理。",
      person_erasure_freeze_failed: "清理申请登记失败；系统未能确认人物已被冻结。请刷新后检查状态，再决定是否重试。",
      evidence_change_reason_must_be_2_to_500_characters: "请填写 2–500 个字符的修改或核验理由。",
      evidence_text_changes_require_corrected_state: "修改内容后，请将核验状态设为“已校正”。",
      invalid_evidence_state_transition: "当前核验状态不允许这样流转，请刷新后检查。",
      evidence_revision_history_inconsistent: "修订记录不连续，已停止修改以保护历史数据。",
      evidence_changed_concurrently: "这条证据刚刚被其他操作更新，请重新打开后再试。",
      evidence_excerpt_required: "证据片段不能为空。",
      evidence_occurred_at_must_be_iso8601: "发生时间请使用带时区的 ISO 8601 格式。",
      import_file_size_must_be_1_to_50_mib: "单个文件必须大于 0 且不超过 50 MiB。",
      import_total_size_exceeds_100_mib: "本次选择的文件总量超过 100 MiB。",
      import_manifest_requires_1_to_10_files: "每个导入任务需要选择 1–10 个文件。",
      import_content_type_not_allowed_for_source_kind: "文件格式与所选资料类型不匹配。",
      duplicate_import_file: "该文件内容已经登记，请刷新导入记录。",
      upload_size_mismatch: "文件大小与登记记录不一致，请重新选择原文件。",
      upload_content_type_mismatch: "文件格式与登记记录不一致，请重新选择原文件。",
      object_storage_not_configured: "对象存储尚未配置，暂时不能上传。",
      import_file_changed_concurrently: "文件状态刚刚发生变化，请刷新导入记录。",
      import_job_processing: "该任务正在处理，暂时不能删除其中的文件。",
      import_job_has_no_active_files: "该任务没有可处理的原始文件，无法重新排队。",
      import_file_delete_conflict: "文件状态刚刚发生变化，请刷新导入记录后再试。",
      storage_delete_temporary_failure: "对象存储暂时未能删除文件，系统会自动重试。",
      storage_delete_rejected: "对象存储拒绝了删除请求，请检查存储权限或配置。",
      storage_delete_unavailable: "暂时无法连接对象存储，系统会自动重试。",
      storage_not_configured: "对象存储尚未配置，删除请求会保留并等待后续重试。",
      all_import_files_deleted: "所有原始文件已请求删除，任务已自动取消。",
      upload_body_required: "没有读取到文件内容，请重新选择文件。",
      content_length_required: "浏览器没有提供文件长度信息，请更换浏览器后重试。",

    };
    return messages[code] || "操作未完成（" + (code || "unknown_error") + "）。";
  }

  async function api(path, options) {
    const settings = Object.assign({ method: "GET", credentials: "same-origin", headers: {} }, options || {});
    if (settings.body !== undefined) {
      settings.headers["Content-Type"] = "application/json";
      settings.body = JSON.stringify(settings.body);
    }
    const response = await fetch(path, settings);
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.ok === false) {
      const error = new Error(friendlyError(payload.error));
      error.status = response.status;
      error.code = payload.error;
      throw error;
    }
    return payload;
  }

  function formatDate(value) {
    if (!value) return "暂无记录";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "时间未知";
    return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "short", day: "numeric" }).format(date);
  }

  function updateStats() {
    const active = state.people.filter((person) => !person.archivedAt);
    $("#stat-people").textContent = String(active.length);
    $("#stat-profiles").textContent = String(active.reduce((sum, person) => sum + Number(person.profileCount || 0), 0));
    $("#stat-evidence").textContent = String(active.reduce((sum, person) => sum + Number(person.evidenceCount || 0), 0));
    $("#stat-pending").textContent = String(active.reduce((sum, person) => sum + Number(person.unreviewedEvidenceCount || 0), 0));
  }

  function renderErasureDiagnostics(diagnostics) {
    const items = [
      ["configurationFailures", "存储配置问题"],
      ["bucketTopologyBlocks", "Bucket 拓扑阻止"],
      ["inventoryScopeBlocks", "对象范围异常"],
      ["listingFailures", "对象列表失败"],
      ["objectDeleteFailures", "对象删除失败"],
      ["databaseFailures", "数据库失败"],
      ["unexpectedFailures", "其他异常"],
    ];
    const container = $("#erasure-diagnostics-grid");
    container.replaceChildren();
    const formatter = new Intl.NumberFormat("zh-CN");
    for (const [key, label] of items) {
      const card = element("article", "diagnostic-stat");
      card.append(element("strong", "", formatter.format(Number(diagnostics[key]) || 0)));
      card.append(element("span", "", label));
      container.append(card);
    }
  }

  async function loadErasureDiagnostics() {
    if (!state.isOwner || state.diagnosticsLoading) return;
    state.diagnosticsLoading = true;
    const button = $("#erasure-diagnostics-refresh");
    const status = $("#erasure-diagnostics-status");
    button.disabled = true;
    button.textContent = "正在刷新…";
    try {
      const result = await api("/api/admin/person-erasure/diagnostics");
      renderErasureDiagnostics(result.diagnostics);
      status.textContent = "已更新。所有数值均为全局累计失败尝试次数。";
    } catch {
      status.textContent = "暂时无法读取全局统计；不会影响人物档案操作。";
    } finally {
      state.diagnosticsLoading = false;
      button.disabled = false;
      button.textContent = "刷新统计";
    }
  }

  function renderPeople() {
    list.replaceChildren();
    $("#list-caption").textContent = state.loading ? "正在读取档案…" : "共 " + state.people.length + " 条记录";
    list.setAttribute("aria-busy", state.loading ? "true" : "false");
    updateStats();

    if (state.loading) {
      list.hidden = false;
      list.append(element("div", "empty-state", "正在载入…"));
      empty.hidden = true;
      return;
    }
    if (!state.people.length) {
      empty.hidden = false;
      $("#empty-title").textContent = state.query ? "没有找到匹配的档案" : (state.includeArchived ? "没有归档记录" : "还没有人物档案");
      $("#empty-copy").textContent = state.query ? "试试其他姓名或备注关键词。" : (state.includeArchived ? "当前没有已归档的人物。" : "新建一个档案，开始整理这个人的资料与证据。");
      $("#empty-create-button").hidden = !!state.query || state.includeArchived;
      list.hidden = true;
      return;
    }
    empty.hidden = true;
    list.hidden = false;

    state.people.forEach((person) => {
      const archived = !!person.archivedAt;
      const row = element("article", archived ? "person-row archived" : "person-row");
      const initial = Array.from(person.displayName || "?")[0] || "?";
      row.append(element("div", "person-avatar", initial));

      const main = element("button", "person-main");
      main.type = "button";
      main.setAttribute("aria-label", "查看 " + person.displayName + " 的档案");
      const nameLine = element("div", "person-name-line");
      nameLine.append(element("span", "person-name", person.displayName));
      if (archived) nameLine.append(element("span", "tag archived", "已归档"));
      const erasing = person.erasureStatus === "pending";
      if (erasing) nameLine.append(element("span", "tag erasure-pending", "彻底清理中"));
      main.append(nameLine);
      main.append(element("div", "person-note", person.notes || "暂无备注 · 最近更新 " + formatDate(person.updatedAt)));
      main.addEventListener("click", () => openPerson(person.id));
      row.append(main);

      const meta = element("div", "person-meta");
      meta.append(element("span", "", "人格档案 "));
      meta.append(element("b", "", person.profileCount || 0));
      meta.append(element("span", "", "证据 "));
      meta.append(element("b", "", person.evidenceCount || 0));
      if (Number(person.unreviewedEvidenceCount || 0) > 0) {
        meta.append(element("span", "tag", "待核验 " + person.unreviewedEvidenceCount));
      }
      row.append(meta);

      const actions = element("div", "person-actions");
      if (archived && !erasing) {
        const restore = element("button", "row-button", "恢复");
        restore.type = "button";
        restore.addEventListener("click", () => restorePerson(person.id));
        actions.append(restore);
      } else {
        const detail = element("button", "row-button", "查看");
        detail.type = "button";
        detail.addEventListener("click", () => openPerson(person.id));
        actions.append(detail);
      }
      row.append(actions);
      list.append(row);
    });
  }

  async function loadPeople() {
    const requestId = ++state.listRequestId;
    state.loading = true;
    renderPeople();
    const params = new URLSearchParams();
    if (state.query) params.set("q", state.query);
    if (state.includeArchived) params.set("includeArchived", "1");
    try {
      const result = await api("/api/admin/people?" + params.toString());
      // Ignore stale responses when a newer search/filter request has started.
      if (requestId !== state.listRequestId) return;
      state.people = result.people || [];
      state.loading = false;
      renderPeople();
    } catch (error) {
      if (requestId !== state.listRequestId) return;
      state.loading = false;
      renderPeople();
      toast(error.message, true);
    }
  }

  function openCreate() {
    $("#create-form").reset();
    createDialog.showModal();
    $("#create-name").focus();
  }

  async function createPerson(event) {
    event.preventDefault();
    const submit = $("#create-submit");
    const displayName = $("#create-name").value.trim();
    const notes = $("#create-notes").value.trim();
    if (!displayName) {
      $("#create-name").focus();
      return;
    }
    submit.disabled = true;
    submit.textContent = "正在创建…";
    try {
      const result = await api("/api/admin/people", { method: "POST", body: { displayName, notes } });
      createDialog.close();
      toast("人物档案已创建。");
      state.query = "";
      $("#search-input").value = "";
      state.includeArchived = false;
      $("#show-archived").checked = false;
      await loadPeople();
      if (result.person && result.person.id) openPerson(result.person.id);
    } catch (error) {
      toast(error.message, true);
    } finally {
      submit.disabled = false;
      submit.textContent = "创建档案";
    }
  }

  function setMetric(container, number, label) {
    const metric = element("div", "metric");
    metric.append(element("strong", "", number));
    metric.append(element("span", "", label));
    container.append(metric);
  }

  function renderErasureStatus(person) {
    const pending = person.erasureStatus === "pending";
    const archived = !!person.archivedAt;
    $("#erase-section").hidden = !state.isOwner;
    $("#erase-status").className = "erase-status" + (pending ? " pending" : "");
    $("#erase-button").hidden = pending || !state.isOwner;
    $("#erase-check-button").hidden = !pending || !state.isOwner;
    $("#erase-button").disabled = state.erasureSubmitting;
    $("#erase-status").textContent = pending
      ? "清理申请已登记。人物写入已冻结，已有分享链接已撤销，排队或运行中的导入任务已取消。后台会分批清理原始对象及版本，再清除人物关联数据；在完成前此人物会保持冻结。登记时间：" + formatDate(person.erasureRequestedAt) + "。"
      : "尚未申请清理。此操作不可逆，会删除此人物的活动资料；备份、平台日志及外部服务副本不保证同时消失。";
    $("#detail-name").disabled = pending;
    $("#detail-notes").disabled = pending;
    $("#save-button").hidden = archived || pending;
    $("#archive-button").hidden = archived || pending;
    $(".share-section").hidden = !state.isOwner || pending || archived;
    $(".submission-section").hidden = !state.isOwner || pending;
    $(".profile-section").hidden = pending;
    $(".import-section").hidden = pending;
    $(".evidence-section").hidden = pending;
    $(".generation-section").hidden = !state.isOwner || pending;
  }

  async function openPerson(id) {
    // Drop the previous person's answer sheet before even starting the next detail request.
    state.submissionRequestId += 1;
    state.submissions = [];
    state.submissionQuestionLabels = {};
    state.submissionLoading = false;
    state.generationRequestId += 1;
    state.generationStatus = null;
    state.generationLoading = false;
    state.generationBusy = false;
    renderGenerationPanel();
    try {
      const result = await api("/api/admin/people/" + encodeURIComponent(id));
      state.activePerson = result.person;
      $("#detail-title").textContent = result.person.displayName || "人物档案";
      $("#detail-id").textContent = result.person.id;
      $("#detail-name").value = result.person.displayName || "";
      $("#detail-notes").value = result.person.notes || "";

      const metrics = $("#detail-metrics");
      metrics.replaceChildren();
      setMetric(metrics, result.evidenceSummary.total, "证据条目");
      setMetric(metrics, result.evidenceSummary.unreviewed, "待核验");
      setMetric(metrics, result.profiles.length, "人格档案");

      const profileList = $("#profile-list");
      profileList.replaceChildren();
      $("#profile-count").textContent = result.profiles.length + " 条";
      if (!result.profiles.length) {
        profileList.append(element("p", "profile-empty", "暂未建立人格档案。"));
      } else {
        result.profiles.forEach((profile) => {
          const item = element("div", "profile-item");
          item.append(element("strong", "", profile.title || "未命名人格档案"));
          item.append(element("span", "", "更新于 " + formatDate(profile.updatedAt)));
          profileList.append(item);
        });
      }

      $("#archive-button").textContent = "归档人物";
      renderErasureStatus(result.person);
      state.evidenceQuery = "";
      state.evidenceState = "";
      state.evidenceTotal = Number(result.evidenceSummary.total || 0);
      $("#evidence-search").value = "";
      $("#evidence-state-filter").value = "";
      $("#evidence-count").textContent = state.evidenceTotal + " 条";
      detailDialog.showModal();
      if (result.person.erasureStatus === "pending") {
        state.evidence = [];
        state.importJobs = [];
      } else {
        $("#share-created-result").hidden = true;
        $("#share-created-url").value = "";
        if (state.isOwner && !result.person.archivedAt) loadShareLinks(true);
        if (state.isOwner) {
          loadSubmissions(true);
          loadGeneration(true);
        }
        loadEvidence(true);
        loadImports(true);
      }
    } catch (error) {
      toast(error.message, true);
    }
  }

  const evidenceSourceLabels = {
    chat_text: "聊天文本",
    chat_image: "聊天图片",
    audio: "音频",
    questionnaire: "问卷",
    manual_note: "人工备注",
    other: "其他来源",
  };
  const evidenceStateLabels = {
    unreviewed: "待核验",
    verified: "已核验",
    corrected: "已校正",
    rejected: "已排除",
  };

  function renderEvidence() {
    const container = $("#evidence-list");
    container.replaceChildren();
    container.setAttribute("aria-busy", state.evidenceLoading ? "true" : "false");
    $("#evidence-load-more").hidden = !state.evidenceCursor;
    $("#evidence-load-more").disabled = state.evidenceLoading;
    $("#evidence-load-more").textContent = state.evidenceLoading ? "正在读取…" : "加载更多证据";

    if (state.evidenceLoading && !state.evidence.length) {
      container.append(element("p", "evidence-loading", "正在读取证据…"));
      return;
    }
    if (!state.evidence.length) {
      const message = state.evidenceQuery || state.evidenceState
        ? "没有符合当前筛选条件的证据。"
        : "暂时还没有采集到证据条目。";
      container.append(element("p", "evidence-empty", message));
      return;
    }

    state.evidence.forEach((item) => {
      const card = element("article", "evidence-card");
      const head = element("div", "evidence-card-head");
      const labels = element("div", "evidence-labels");
      labels.append(element("span", "tag", evidenceSourceLabels[item.sourceType] || "其他来源"));
      labels.append(element("span", "tag evidence-state " + (item.verificationState || "unreviewed"),
        evidenceStateLabels[item.verificationState] || "状态未知"));
      head.append(labels);
      const detailButton = element("button", "row-button", "查看详情");
      detailButton.type = "button";
      detailButton.addEventListener("click", () => openEvidenceDetail(state.activePerson.id, item.id));
      head.append(detailButton);
      card.append(head);

      const excerpt = item.excerptPreview || "（没有文字片段）";
      card.append(element("p", "evidence-excerpt", excerpt));

      const meta = element("div", "evidence-meta");
      if (item.speaker) meta.append(element("span", "", "发言人：" + item.speaker));
      meta.append(element("span", "", "记录于 " + formatDate(item.createdAt)));
      if (item.occurredAt) meta.append(element("span", "", "发生于 " + formatDate(item.occurredAt)));
      meta.append(element("span", "", "修订 " + Number(item.revisionCount || 0) + " 次"));
      card.append(meta);
      container.append(card);
    });
  }

  async function openEvidenceDetail(personId, evidenceId) {
    const requestId = ++state.evidenceDetailRequestId;
    try {
      const result = await api(
        "/api/admin/people/" + encodeURIComponent(personId) + "/evidence/" + encodeURIComponent(evidenceId),
      );
      if (requestId !== state.evidenceDetailRequestId || state.activePerson?.id !== personId) return;

      const evidence = result.evidence;
      state.activeEvidenceDetail = evidence;
      const editForm = $("#evidence-edit-form");
      editForm.hidden = true;
      editForm.reset();
      const personFrozen = state.activePerson.erasureStatus === "pending";
      $("#evidence-edit-toggle").hidden = !!state.activePerson.archivedAt || personFrozen;
      $("#evidence-edit-hint").textContent = personFrozen
        ? "人物正在彻底清理，相关内容已冻结"
        : (state.activePerson.archivedAt ? "已归档人物的证据只允许查看" : "原始来源与 provenance 不可修改");
      $("#evidence-edit-speaker").value = evidence.speaker || "";
      $("#evidence-edit-excerpt").value = evidence.excerpt || "";
      $("#evidence-edit-context").value = evidence.contextText || "";
      $("#evidence-edit-occurred-at").value = evidence.occurredAt || "";
      $("#evidence-edit-state").value = evidence.verificationState;
      const sourceLabel = evidenceSourceLabels[evidence.sourceType] || "其他来源";
      const stateLabel = evidenceStateLabels[evidence.verificationState] || "状态未知";
      $("#evidence-detail-title").textContent = sourceLabel + " · " + stateLabel;
      $("#evidence-detail-id").textContent = evidence.id;

      const tags = $("#evidence-detail-tags");
      tags.replaceChildren();
      tags.append(element("span", "tag", sourceLabel));
      tags.append(element("span", "tag evidence-state " + evidence.verificationState, stateLabel));
      if (evidence.speaker) tags.append(element("span", "tag", "发言人：" + evidence.speaker));
      tags.append(element("span", "tag", "当前版本 " + evidence.currentRevisionNumber));
      tags.append(element("span", "tag", "记录于 " + formatDate(evidence.createdAt)));
      if (evidence.occurredAt) tags.append(element("span", "tag", "发生于 " + formatDate(evidence.occurredAt)));

      $("#evidence-detail-excerpt").textContent = evidence.excerpt || "（没有原始文字片段）";
      $("#evidence-detail-context").textContent = evidence.contextText || "（没有额外上下文）";
      $("#evidence-detail-provenance").textContent = JSON.stringify(evidence.provenance || {}, null, 2);

      const revisions = $("#evidence-detail-revisions");
      revisions.replaceChildren();
      $("#evidence-revision-count").textContent = result.revisions.length + " 条";
      if (!result.revisions.length) {
        revisions.append(element("p", "revision-empty", "尚无独立修订快照。"));
      } else {
        result.revisions.forEach((revision) => {
          const item = element("details", "revision-item");
          const summary = element("summary", "", "第 " + revision.revisionNumber + " 版 · " + formatDate(revision.createdAt));
          item.append(summary);
          const details = [];
          if (revision.changeReason) details.push(revision.changeReason);
          if (revision.createdByEmail) details.push("操作人：" + revision.createdByEmail);
          item.append(element("p", "revision-note", details.join(" · ") || "未填写修订说明"));
          item.append(element("pre", "evidence-detail-text revision-json", JSON.stringify(revision.snapshot, null, 2)));
          revisions.append(item);
        });
      }

      evidenceDetailDialog.showModal();
    } catch (error) {
      if (requestId === state.evidenceDetailRequestId) toast(error.message, true);
    }
  }

  async function refreshActivePersonSummary(personId) {
    const result = await api("/api/admin/people/" + encodeURIComponent(personId));
    if (state.activePerson?.id !== personId) return;
    state.activePerson = result.person;
    const metrics = $("#detail-metrics");
    metrics.replaceChildren();
    setMetric(metrics, result.evidenceSummary.total, "证据条目");
    setMetric(metrics, result.evidenceSummary.unreviewed, "待核验");
    setMetric(metrics, result.profiles.length, "人格档案");
  }

  async function submitEvidenceRevision(event) {
    event.preventDefault();
    if (!state.activePerson || state.activePerson.erasureStatus === "pending" || !state.activeEvidenceDetail || state.evidenceEditSubmitting) return;

    const submit = $("#evidence-edit-submit");
    const personId = state.activePerson.id;
    const evidenceId = state.activeEvidenceDetail.id;
    const payload = {
      speaker: $("#evidence-edit-speaker").value,
      excerpt: $("#evidence-edit-excerpt").value,
      contextText: $("#evidence-edit-context").value,
      occurredAt: $("#evidence-edit-occurred-at").value.trim() || null,
      verificationState: $("#evidence-edit-state").value,
      changeReason: $("#evidence-edit-reason").value.trim(),
    };

    state.evidenceEditSubmitting = true;
    submit.disabled = true;
    submit.textContent = "正在保存…";
    try {
      const result = await api(
        "/api/admin/people/" + encodeURIComponent(personId) +
        "/evidence/" + encodeURIComponent(evidenceId) + "/revisions",
        { method: "POST", body: payload },
      );
      toast("已保存为第 " + result.evidence.revisionNumber + " 版，原始快照已保留。");
      evidenceDetailDialog.close();
      await loadPeople();
      await refreshActivePersonSummary(personId);
      await loadEvidence(true);
      await openEvidenceDetail(personId, evidenceId);
    } catch (error) {
      toast(error.message, true);
    } finally {
      state.evidenceEditSubmitting = false;
      submit.disabled = false;
      submit.textContent = "保存为新版本";
    }
  }

  async function loadEvidence(reset) {
    if (!state.activePerson) return;
    const requestId = ++state.evidenceRequestId;
    const personId = state.activePerson.id;
    if (reset) {
      state.evidence = [];
      state.evidenceCursor = null;
    }
    state.evidenceLoading = true;
    renderEvidence();

    const params = new URLSearchParams({ limit: "50" });
    if (state.evidenceQuery) params.set("q", state.evidenceQuery);
    if (state.evidenceState) params.set("state", state.evidenceState);
    if (!reset && state.evidenceCursor) params.set("cursor", state.evidenceCursor);

    try {
      const result = await api("/api/admin/people/" + encodeURIComponent(personId) + "/evidence?" + params.toString());
      if (requestId !== state.evidenceRequestId || state.activePerson?.id !== personId) return;
      state.evidence = reset ? (result.evidence || []) : state.evidence.concat(result.evidence || []);
      state.evidenceCursor = result.nextCursor || null;
      state.evidenceLoading = false;
      renderEvidence();
    } catch (error) {
      if (requestId !== state.evidenceRequestId || state.activePerson?.id !== personId) return;
      state.evidenceLoading = false;
      renderEvidence();
      toast(error.message, true);
    }
  }

  const IMPORT_RULES = {
    chat_text: { accept: ".txt,.md,.markdown,.json,text/plain,text/markdown,application/json", mimes: ["text/plain", "text/markdown", "application/json"] },
    chat_image: { accept: ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp", mimes: ["image/jpeg", "image/png", "image/webp"] },
    audio: { accept: ".wav,.mp3,.ogg,audio/wav,audio/x-wav,audio/mpeg,audio/ogg", mimes: ["audio/wav", "audio/x-wav", "audio/mpeg", "audio/ogg"] },
    questionnaire: { accept: ".json,application/json", mimes: ["application/json"] },
    other: { accept: ".pdf,.zip,.bin,application/pdf,application/zip,application/octet-stream", mimes: ["application/pdf", "application/zip", "application/octet-stream"] },
  };
  const IMPORT_EXTENSION_MIMES = {
    txt: "text/plain", text: "text/plain", md: "text/markdown", markdown: "text/markdown",
    json: "application/json", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
    webp: "image/webp", wav: "audio/wav", mp3: "audio/mpeg", ogg: "audio/ogg",
    pdf: "application/pdf", zip: "application/zip", bin: "application/octet-stream",
  };

  function renderShareLinks() {
    const container = $("#share-link-list");
    container.replaceChildren();
    container.setAttribute("aria-busy", state.shareLoading ? "true" : "false");
    $("#share-link-count").textContent = state.shareLinks.length + " 条";
    if (state.shareLoading && !state.shareLinks.length) {
      container.append(element("p", "import-empty", "正在读取分享链接…"));
      return;
    }
    if (!state.shareLinks.length) {
      container.append(element("p", "import-empty", "还没有分享链接。"));
      return;
    }
    state.shareLinks.forEach((link) => {
      const card = element("article", "share-link-card");
      const head = element("div", "share-link-head");
      head.append(element("strong", "", link.surveyMode === "quick" ? "速写版 · 52 题" : "深描版 · 204 题"));
      const expired = !!link.expiresAt && Date.parse(link.expiresAt) <= Date.now();
      const full = Number(link.submissionCount || 0) >= Number(link.maxSubmissions || 1);
      const status = link.revokedAt ? "已撤销" : (expired ? "已过期" : (full ? "已达次数上限" : "已创建"));
      const cls = link.revokedAt ? "revoked" : (expired ? "expired" : (full ? "full" : ""));
      head.append(element("span", "share-link-status" + (cls ? " " + cls : ""), status));
      card.append(head);
      const expiry = link.expiresAt ? "有效至 " + formatDate(link.expiresAt) : "永不过期";
      card.append(element("div", "share-link-meta",
        "创建于 " + formatDate(link.createdAt) + " · " + expiry +
        " · 提交 " + Number(link.submissionCount || 0) + "/" + Number(link.maxSubmissions || 1) + " 次"));
      if (link.revokedAt) {
        card.append(element("div", "share-link-meta", "撤销于 " + formatDate(link.revokedAt)));
      } else {
        const actions = element("div", "share-actions");
        const revoke = element("button", "row-button", "撤销链接");
        revoke.type = "button";
        revoke.addEventListener("click", () => revokeShareLink(link));
        actions.append(revoke);
        card.append(actions);
      }
      container.append(card);
    });
  }

  async function loadShareLinks(showLoading) {
    if (!state.activePerson) return;
    const requestId = ++state.shareRequestId;
    const personId = state.activePerson.id;
    state.shareLoading = !!showLoading;
    if (showLoading) {
      // Never leave a previous person's share list visible while the next request is pending.
      state.shareLinks = [];
      renderShareLinks();
    }
    try {
      const result = await api("/api/admin/people/" + encodeURIComponent(personId) + "/shares");
      if (requestId !== state.shareRequestId || state.activePerson?.id !== personId) return;
      state.shareLinks = result.shareLinks || [];
      state.shareLoading = false;
      renderShareLinks();
    } catch (error) {
      if (requestId !== state.shareRequestId || state.activePerson?.id !== personId) return;
      state.shareLoading = false;
      renderShareLinks();
      toast(error.message, true);
    }
  }

  async function createShareLink() {
    if (!state.activePerson || state.activePerson.erasureStatus === "pending" || state.shareCreating) return;
    const maxSubmissions = Number($("#share-max-submissions").value);
    if (!Number.isInteger(maxSubmissions) || maxSubmissions < 1 || maxSubmissions > 100) {
      toast("最多提交次数必须是 1–100 的整数。", true);
      return;
    }
    const expiryValue = $("#share-expiry-days").value;
    const payload = {
      surveyMode: $("#share-survey-mode").value,
      expiresInDays: expiryValue === "never" ? null : Number(expiryValue),
      maxSubmissions,
    };
    const button = $("#share-create-button");
    const personId = state.activePerson.id;
    state.shareCreating = true;
    button.disabled = true;
    button.textContent = "正在创建…";
    try {
      const result = await api("/api/admin/people/" + encodeURIComponent(personId) + "/shares", {
        method: "POST", body: payload,
      });
      $("#share-created-url").value = new URL(result.path, window.location.origin).href;
      $("#share-created-result").hidden = false;
      await loadShareLinks(false);
      toast("分享链接已创建，可以发给参与者填写原版问卷。");
    } catch (error) {
      toast(error.message, true);
    } finally {
      state.shareCreating = false;
      button.disabled = false;
      button.textContent = "创建分享链接";
    }
  }

  async function revokeShareLink(link) {
    if (!state.activePerson || state.activePerson.erasureStatus === "pending" || !link?.id) return;
    if (!window.confirm("确定撤销这条分享链接吗？撤销后持有该链接的人将不能再使用它。")) return;
    const personId = state.activePerson.id;
    try {
      await api("/api/admin/people/" + encodeURIComponent(personId) +
        "/shares/" + encodeURIComponent(link.id) + "/revoke", { method: "POST" });
      toast("分享链接已撤销。");
      await loadShareLinks(true);
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function copyCreatedShareLink() {
    const input = $("#share-created-url");
    if (!input.value) return;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(input.value);
      else {
        input.focus();
        input.select();
        if (!document.execCommand("copy")) throw new Error("clipboard_unavailable");
      }
      toast("已复制分享链接，可以发给参与者填写原版问卷。");
    } catch {
      input.focus();
      input.select();
      toast("自动复制不可用，链接已选中，请手动复制。", true);
    }
  }


  function renderSubmissions() {
    const container = $("#submission-list");
    container.replaceChildren();
    container.setAttribute("aria-busy", state.submissionLoading ? "true" : "false");
    $("#submission-count").textContent = state.submissions.length + " 份";
    if (state.submissionLoading && !state.submissions.length) {
      container.append(element("p", "profile-empty", "正在读取答卷…"));
      return;
    }
    if (!state.submissions.length) {
      container.append(element("p", "profile-empty", "还没有参与者提交答卷。"));
      return;
    }

    state.submissions.forEach((submission, index) => {
      const details = element("details", "submission-card");
      const summary = element("summary");
      const modeLabel = submission.surveyMode === "quick" ? "速写版 · 52 题" : "深描版 · 204 题";
      summary.append(element("span", "", modeLabel + " · " + formatDate(submission.submittedAt)));
      summary.append(element("span", "submission-meta",
        "第 " + (state.submissions.length - index) + " 份 · 已答 " +
        Object.keys(submission.answers || {}).length + " 题"));
      details.append(summary);

      const answerList = element("div", "submission-answer-list");
      const labels = state.submissionQuestionLabels[submission.surveyMode] || [];
      const answers = submission.answers || {};
      labels.forEach((question) => {
        if (!Object.prototype.hasOwnProperty.call(answers, question.id)) return;
        const row = element("div", "submission-answer-row");
        row.append(element("strong", "", question.label));
        const value = answers[question.id];
        const formatted = Array.isArray(value) ? value.join("、") :
          (typeof value === "number" ? value + "/5" : String(value));
        row.append(element("p", "", formatted));
        answerList.append(row);
      });
      if (!answerList.childElementCount) {
        answerList.append(element("p", "submission-empty-answer", "没有可显示的回答。"));
      }
      details.append(answerList);
      container.append(details);
    });
  }

  async function loadSubmissions(showLoading) {
    if (!state.activePerson || !state.isOwner) return;
    const requestId = ++state.submissionRequestId;
    const personId = state.activePerson.id;
    state.submissionLoading = !!showLoading;
    if (showLoading) renderSubmissions();
    try {
      const result = await api("/api/admin/people/" + encodeURIComponent(personId) + "/submissions");
      if (requestId !== state.submissionRequestId || state.activePerson?.id !== personId) return;
      state.submissions = result.submissions || [];
      state.submissionQuestionLabels = result.questionLabels || {};
      state.submissionLoading = false;
      renderSubmissions();
    } catch (error) {
      if (requestId !== state.submissionRequestId || state.activePerson?.id !== personId) return;
      state.submissionLoading = false;
      renderSubmissions();
      toast(error.message, true);
    }
  }


  function renderSkillResult(skill) {
    const container = $("#skill-result");
    container.replaceChildren();
    if (!skill?.result) { container.hidden = true; return; }
    container.hidden = false;
    const result = skill.result;
    const head = element("div", "skill-result-head");
    head.append(element("strong", "", (result.name || skill.title || "未命名 Skill") +
      (skill.revisionNumber ? " · 第 " + skill.revisionNumber + " 版" : "")));
    if (result.tagline) head.append(element("p", "", result.tagline));
    if (skill.updatedAt) head.append(element("p", "", "最近生成：" + formatDate(skill.updatedAt)));
    container.append(head);
    if (Array.isArray(result.keywords) && result.keywords.length) {
      const tags = element("div", "skill-keywords");
      result.keywords.forEach((keyword) => tags.append(element("span", "skill-keyword", keyword)));
      container.append(tags);
    }
    const fullGroup = element("div", "skill-output-group");
    fullGroup.append(element("label", "", "完整人格提示词"));
    const full = element("textarea", "skill-output");
    full.readOnly = true;
    full.value = result.system_prompt || "";
    fullGroup.append(full);
    container.append(fullGroup);
    const compactGroup = element("div", "skill-output-group");
    compactGroup.append(element("label", "", "轻量版提示词"));
    const compact = element("textarea", "skill-output compact");
    compact.readOnly = true;
    compact.value = result.compact_prompt || "";
    compactGroup.append(compact);
    container.append(compactGroup);
    if (Array.isArray(result.voice_samples) && result.voice_samples.length) {
      const samples = element("div", "skill-samples");
      samples.append(element("label", "", "语感样例"));
      result.voice_samples.forEach((sample) => samples.append(element("p", "skill-sample", sample)));
      container.append(samples);
    }
    const actions = element("div", "skill-actions");
    const copyFull = element("button", "row-button", "复制完整提示词");
    copyFull.type = "button";
    copyFull.addEventListener("click", () => copySkillText(result.system_prompt || ""));
    const copyCompact = element("button", "row-button", "复制轻量版");
    copyCompact.type = "button";
    copyCompact.addEventListener("click", () => copySkillText(result.compact_prompt || ""));
    const download = element("button", "row-button", "导出 Markdown");
    download.type = "button";
    download.addEventListener("click", () => downloadSkillMarkdown(result));
    actions.append(copyFull, copyCompact, download);
    container.append(actions);
  }

  function renderGenerationPanel() {
    const statusNode = $("#generation-status");
    const modelNode = $("#generation-model-label");
    const speakerSelect = $("#generation-speaker");
    const button = $("#generate-skill-button");
    const testButton = $("#ai-test-button");
    const testStatus = $("#ai-connection-status");
    const data = state.generationStatus;
    if (!data) {
      statusNode.textContent = state.generationLoading ? "正在读取问卷、聊天证据与服务配置…" : "尚未读取生成状态。";
      modelNode.textContent = "模型配置未知";
      button.disabled = true;
      testButton.disabled = true;
      testButton.textContent = state.aiTestBusy ? "正在测试…" : "测试 AI 连接";
      testStatus.textContent = state.aiTestMessage ||
        "连接测试只发送通用的「请回复 OK」请求，不会发送问卷、聊天记录或人物资料。";
      renderSkillResult(null);
      return;
    }
    modelNode.textContent = data.ai?.configured
      ? "服务已配置 · " + (data.ai.provider || "兼容接口") + " / " + (data.ai.model || "")
      : "AI 服务未配置";
    const previousSpeaker = speakerSelect.value;
    speakerSelect.replaceChildren();
    const speakers = Array.isArray(data.speakerStats) ? data.speakerStats : [];
    if (!speakers.length) {
      speakerSelect.append(new Option("没有已核验的发言人", ""));
      speakerSelect.disabled = true;
    } else {
      speakerSelect.disabled = false;
      speakers.forEach((item) => speakerSelect.append(
        new Option(item.speaker + " · " + item.evidenceCount + " 条证据", item.speaker)
      ));
      const retained = speakers.find((item) => item.speaker === previousSpeaker);
      const preferred = speakers.find((item) =>
        item.speaker.toLocaleLowerCase() === String(data.person?.displayName || "").toLocaleLowerCase()
      );
      speakerSelect.value = retained?.speaker || preferred?.speaker || speakers[0].speaker;
    }
    const messages = [];
    if (!data.ai?.configured) {
      messages.push("后台 AI 尚未配置。请在 Worker Secret 中添加 SOULPRINT_API_KEY；默认模型为 DeepSeek deepseek-chat。");
    } else {
      messages.push("AI 服务已配置：" + (data.ai.model || "模型未知") + "。");
    }
    if (!data.survey) messages.push("还没有参与者提交问卷。");
    else {
      const modeLabel = data.survey.surveyMode === "quick" ? "速写版" : "深描版";
      messages.push("最近问卷：" + modeLabel + "，已答 " + data.survey.answeredCount + " / " +
        data.survey.questionCount + " 题（" + formatDate(data.survey.submittedAt) + "）。");
      if (!data.survey.validation?.ok) {
        messages.push("问卷还未达到生成最低完成度：" + (data.survey.validation?.errors || []).join(" "));
      }
    }
    const speakerCount = speakers.reduce((sum, item) => sum + Number(item.evidenceCount || 0), 0);
    messages.push("可用聊天证据：" + speakerCount + " 条（仅已核验 / 已校正的聊天文本）。");
    messages.push("生成时只会选取你指定的本人发言人；其他发言人不会作为本人语言样本。");
    statusNode.className = "generation-status" +
      (!data.ai?.configured || !data.survey || !data.survey.validation?.ok || !speakers.length ? " error" : "");
    statusNode.textContent = messages.join("\n");
    const ready = data.ai?.configured && data.survey?.validation?.ok && speakers.length > 0 &&
      !data.person?.archivedAt && data.person?.erasureStatus === "active";
    button.disabled = !ready || state.generationBusy || state.generationLoading;
    button.textContent = state.generationBusy ? "正在生成并保存…" : "生成最终 Skill";
    testButton.disabled = !data.ai?.configured || state.aiTestBusy || state.generationLoading;
    testButton.textContent = state.aiTestBusy ? "正在测试…" : "测试 AI 连接";
    testStatus.textContent = state.aiTestMessage ||
      "连接测试只发送通用的「请回复 OK」请求，不会发送问卷、聊天记录或人物资料。";
    testStatus.className = "ai-test-status" + (state.aiTestMessage
      ? (state.aiTestError ? " error" : " success") : "");
    renderSkillResult(data.currentSkill);
  }

  async function loadGeneration(showLoading) {
    if (!state.activePerson || !state.isOwner) return;
    const requestId = ++state.generationRequestId;
    const personId = state.activePerson.id;
    state.generationLoading = !!showLoading;
    if (showLoading) renderGenerationPanel();
    try {
      const result = await api("/api/admin/people/" + encodeURIComponent(personId) + "/generation");
      if (requestId !== state.generationRequestId || state.activePerson?.id !== personId) return;
      state.generationStatus = result;
      state.generationLoading = false;
      renderGenerationPanel();
    } catch (error) {
      if (requestId !== state.generationRequestId || state.activePerson?.id !== personId) return;
      state.generationLoading = false;
      $("#generation-status").className = "generation-status error";
      $("#generation-status").textContent = error.message;
      $("#generate-skill-button").disabled = true;
      toast(error.message, true);
    }
  }


  async function testAIConnection() {
    if (!state.generationStatus?.ai?.configured || state.aiTestBusy) return;
    state.aiTestBusy = true;
    state.aiTestError = false;
    state.aiTestMessage = "正在发送不含人物资料的通用连接测试…";
    renderGenerationPanel();
    try {
      const result = await api("/api/admin/ai/test", { method: "POST", body: {} });
      state.aiTestError = false;
      state.aiTestMessage = "连接成功：" + result.provider + " / " + result.model + "。未发送任何人物资料。";
      toast("AI 服务连接测试成功。");
    } catch (error) {
      state.aiTestError = true;
      state.aiTestMessage = error.message;
      toast(error.message, true);
    } finally {
      state.aiTestBusy = false;
      renderGenerationPanel();
    }
  }

  async function generateSkill() {
    if (!state.activePerson || !state.generationStatus || state.generationBusy) return;
    const personId = state.activePerson.id;
    const targetSpeaker = $("#generation-speaker").value;
    const portraitStyle = $("#generation-portrait").value;
    if (!targetSpeaker) { toast("请先选择聊天记录中的本人发言人。", true); return; }
    const ai = state.generationStatus.ai || {};
    const warning = "即将把最近一次公开问卷与发言人「" + targetSpeaker +
      "」的已核验 / 已校正聊天证据，发送到后台配置的 AI 服务商（" +
      (ai.model || "默认模型") + "）生成最终 Skill。是否继续？";
    if (!window.confirm(warning)) return;
    state.generationBusy = true;
    renderGenerationPanel();
    try {
      await api("/api/admin/people/" + encodeURIComponent(personId) + "/generation", {
        method: "POST", body: { targetSpeaker, portraitStyle },
      });
      toast("最终 Skill 已生成并保存。");
      await loadGeneration(false);
    } catch (error) {
      toast(error.message, true);
      state.generationBusy = false;
      renderGenerationPanel();
    } finally {
      state.generationBusy = false;
      renderGenerationPanel();
    }
  }

  async function copySkillText(value) {
    if (!value) return;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
      else throw new Error("clipboard_unavailable");
      toast("已复制提示词。");
    } catch {
      toast("自动复制不可用，请在提示词文本框中手动选中并复制。", true);
    }
  }

  function downloadSkillMarkdown(result) {
    const markdown = [
      "# " + (result.name || "人格 Skill"), "",
      result.tagline || "", "",
      "## 完整提示词", "", result.system_prompt || "", "",
      "## 轻量版", "", result.compact_prompt || "", "",
      "## 语感样例", "",
      ...(Array.isArray(result.voice_samples) ? result.voice_samples.map((sample) => "- " + sample) : []),
      "",
    ].join("\n");
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = element("a");
    anchor.href = objectUrl;
    anchor.download = "Persona-Skill-" +
      String(result.name || "persona").replace(/[\\/:*?\"<>|]/g, "_").slice(0, 40) + ".md";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
    toast("Markdown 已导出。");
  }

  const IMPORT_JOB_LABELS = {
    queued: "等待处理", running: "处理中", succeeded: "已完成",
    failed: "处理失败", cancelled: "已取消",
  };
  const IMPORT_FILE_LABELS = {
    pending_upload: "待上传", uploaded: "已上传", failed: "上传失败", deleted: "原始文件已删除",
  };

  function formatBytes(value) {
    const bytes = Number(value) || 0;
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KiB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MiB";
  }

  function applyImportAccept() {
    const sourceKind = $("#import-source-kind").value;
    $("#import-file-input").setAttribute("accept", IMPORT_RULES[sourceKind].accept);
  }

  function inferImportContentType(file, sourceKind) {
    const reported = String(file.type || "").trim().toLowerCase().split(";")[0].trim();
    const extension = String(file.name || "").split(".").pop().toLowerCase();
    const inferred = IMPORT_EXTENSION_MIMES[extension] || "";
    const allowed = IMPORT_RULES[sourceKind].mimes;
    if (allowed.includes(reported)) return reported;
    if (allowed.includes(inferred)) return inferred;
    if (sourceKind === "other" && (!reported || reported === "application/octet-stream")) {
      return "application/octet-stream";
    }
    return "";
  }

  function renderSelectedImportFiles() {
    const container = $("#import-selected-list");
    container.replaceChildren();
    const files = Array.from($("#import-file-input").files || []);
    if (!files.length) {
      container.append(element("p", "import-empty", "尚未选择文件。"));
      $("#import-upload-button").disabled = true;
      return;
    }
    files.forEach((file) => {
      const row = element("div", "import-selected-row");
      const details = element("div");
      details.append(element("strong", "", file.name));
      details.append(element("small", "", formatBytes(file.size) + " · " + (file.type || "浏览器未识别 MIME")));
      row.append(details);
      container.append(row);
    });
    $("#import-upload-button").disabled = state.importUploading;
    $("#import-upload-button").textContent = "校验并上传 " + files.length + " 个文件";
  }

  function renderImportProgress(items) {
    const container = $("#import-progress");
    container.replaceChildren();
    items.forEach((item, index) => {
      const row = element("div", "import-progress-row");
      row.dataset.fileIndex = String(index);
      const head = element("div", "import-progress-head");
      const details = element("div", "import-progress-main");
      details.append(element("strong", "", item.file.name));
      details.append(element("small", "", formatBytes(item.file.size)));
      head.append(details);
      const status = element("span", "import-status", item.statusText || "等待校验");
      status.dataset.importStatus = "1";
      head.append(status);
      row.append(head);
      const progress = element("progress", "import-progress-bar");
      progress.max = 100;
      progress.value = Number(item.progress) || 0;
      row.append(progress);
      container.append(row);
    });
  }

  function updateImportProgress(items, index, statusText, progress, statusClass) {
    const item = items[index];
    item.statusText = statusText;
    if (progress !== undefined) item.progress = progress;
    const row = $("#import-progress").querySelector('[data-file-index="' + index + '"]');
    if (!row) return;
    const status = row.querySelector("[data-import-status]");
    status.textContent = statusText;
    status.className = "import-status" + (statusClass ? " " + statusClass : "");
    const bar = row.querySelector("progress");
    if (bar && progress !== undefined) bar.value = progress;
  }

  function renderImports() {
    const container = $("#import-job-list");
    container.replaceChildren();
    container.setAttribute("aria-busy", state.importLoading ? "true" : "false");
    $("#import-task-count").textContent = state.importJobs.length + " 个任务";
    if (state.importLoading && !state.importJobs.length) {
      container.append(element("p", "import-empty", "正在读取导入记录…"));
      return;
    }
    if (!state.importJobs.length) {
      container.append(element("p", "import-empty", "暂无导入记录。"));
      return;
    }

    state.importJobs.forEach((job) => {
      const card = element("article", "import-job-card");
      const head = element("div", "import-job-head");
      head.append(element("strong", "", formatDate(job.createdAt) + " · " + Number(job.fileCount || 0) + " 个文件"));
      head.append(element("span", "import-status", IMPORT_JOB_LABELS[job.status] || job.status || "状态未知"));
      card.append(head);

      const files = state.importManifestFiles.filter((file) => file.jobId === job.id);
      const activeFiles = files.filter((file) => !file.deletedAt);
      const uploaded = activeFiles.filter((file) => file.uploadStatus === "uploaded").length;
      const pending = activeFiles.filter((file) => file.uploadStatus === "pending_upload").length;
      const failed = activeFiles.filter((file) => file.uploadStatus === "failed").length;
      const deleted = files.length - activeFiles.length;
      card.append(element("p", "import-job-meta",
        "当前文件 " + activeFiles.length + " 个 · 已上传 " + uploaded + " · 待上传 " + pending +
        " · 失败 " + failed + (deleted ? " · 已删除 " + deleted : "") +
        " · " + formatBytes(job.totalBytes)));
      if (job.errorCode) {
        card.append(element("p", "import-job-meta import-error-note", friendlyError(job.errorCode)));
      }
      const fileList = element("div", "import-file-list");
      files.forEach((file) => {
        const row = element("div", "import-file-row");
        const details = element("div", "import-file-main");
        details.append(element("strong", "", file.originalFilename || "未命名文件"));
        details.append(element("small", "", formatBytes(file.sizeBytes) + " · " + file.contentType));
        row.append(details);
        const statusText = file.deletionStatus === "pending"
          ? "原始文件清理待完成"
          : (IMPORT_FILE_LABELS[file.uploadStatus] || "状态未知");
        const statusClass = file.deletionStatus === "pending" || file.uploadStatus === "failed" ? "failed" :
          (file.uploadStatus === "uploaded" ? "uploaded" : "");
        row.append(element("span", "import-status" + (statusClass ? " " + statusClass : ""), statusText));
        if (file.deletionStatus === "pending") {
          const retryDetails = file.deletionErrorCode
            ? "清理状态：" + friendlyError(file.deletionErrorCode)
            : "系统已登记清理请求，将自动重试确认对象是否已删除。";
          row.append(element("small", "import-delete-note", retryDetails));
        }
        if (!file.deletedAt && file.deletionStatus === "active") {
          const remove = element("button", "row-button", "删除原始文件");
          remove.type = "button";
          remove.addEventListener("click", () => deleteImportFile(file));
          row.append(remove);
        }
        fileList.append(row);
      });
      card.append(fileList);
      container.append(card);
    });
  }

  async function deleteImportFile(file) {
    if (!state.activePerson || !file?.id) return;
    const confirmed = window.confirm(
      "确定删除原始文件“" + (file.originalFilename || "未命名文件") +
      "”吗？这会清理对象存储中的原始文件，但不会删除已经提取的证据片段或历史修订。"
    );
    if (!confirmed) return;
    const personId = state.activePerson.id;
    try {
      const result = await api(
        "/api/admin/people/" + encodeURIComponent(personId) + "/imports/" +
        encodeURIComponent(file.id) + "/delete",
        { method: "POST" },
      );
      if (result.deletionStatus === "pending") {
        toast("删除请求已登记；原始文件清理暂未确认，系统会自动重试。");
      } else {
        toast("原始文件已删除；已有证据和修订记录仍保留。");
      }
      await loadImports(true);
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function loadImports(showLoading) {
    if (!state.activePerson) return;
    const requestId = ++state.importRequestId;
    const personId = state.activePerson.id;
    state.importLoading = !!showLoading;
    if (showLoading) renderImports();
    try {
      const result = await api("/api/admin/people/" + encodeURIComponent(personId) + "/imports?limit=25");
      if (requestId !== state.importRequestId || state.activePerson?.id !== personId) return;
      state.importJobs = result.jobs || [];
      state.importManifestFiles = result.files || [];
      state.importLoading = false;
      renderImports();
    } catch (error) {
      if (requestId !== state.importRequestId || state.activePerson?.id !== personId) return;
      state.importLoading = false;
      renderImports();
      toast(error.message, true);
    }
  }

  async function sha256File(file) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("当前页面环境不支持安全 SHA-256，请使用 HTTPS 或更新的浏览器。");
    }
    const digest = await window.crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function uploadFileWithProgress(personId, fileId, file, contentType, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/admin/people/" + encodeURIComponent(personId) +
        "/imports/" + encodeURIComponent(fileId) + "/upload", true);
      xhr.withCredentials = true;
      xhr.setRequestHeader("Content-Type", contentType);
      xhr.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100));
      });
      xhr.addEventListener("load", () => {
        let payload = {};
        try { payload = JSON.parse(xhr.responseText || "{}"); } catch {}
        if (xhr.status < 200 || xhr.status >= 300 || payload.ok === false) {
          const error = new Error(friendlyError(payload.error));
          error.status = xhr.status;
          error.code = payload.error;
          reject(error);
          return;
        }
        resolve(payload);
      });
      xhr.addEventListener("error", () => reject(new Error("网络中断，文件上传未能完成；可重新选择原文件后重试。")));
      xhr.addEventListener("abort", () => reject(new Error("文件上传已中断。")));
      xhr.send(file);
    });
  }

  async function uploadSelectedFiles() {
    if (!state.activePerson || state.activePerson.erasureStatus === "pending" || state.importUploading) return;
    const selected = Array.from($("#import-file-input").files || []);
    if (!selected.length) {
      toast("请先选择要导入的文件。", true);
      return;
    }
    if (selected.length > 10) {
      toast("每次最多选择 10 个文件。", true);
      return;
    }
    const totalBytes = selected.reduce((sum, file) => sum + file.size, 0);
    if (selected.some((file) => file.size < 1 || file.size > 50 * 1024 * 1024)) {
      toast("单个文件必须大于 0 且不超过 50 MiB。", true);
      return;
    }
    if (totalBytes > 100 * 1024 * 1024) {
      toast("本次选择的文件总量超过 100 MiB。", true);
      return;
    }

    const sourceKind = $("#import-source-kind").value;
    const items = [];
    const seenHashes = new Set();
    state.importUploading = true;
    $("#import-upload-button").disabled = true;
    $("#import-upload-button").textContent = "正在校验并上传…";
    try {
      for (const file of selected) {
        const contentType = inferImportContentType(file, sourceKind);
        if (!contentType) {
          throw new Error("文件格式与所选资料类型不匹配：" + file.name);
        }
        items.push({ file, contentType, sha256: null, fileId: null, progress: 0, statusText: "等待校验" });
      }
      renderImportProgress(items);

      for (let index = 0; index < items.length; index += 1) {
        updateImportProgress(items, index, "计算 SHA-256…", 0);
        const item = items[index];
        item.sha256 = await sha256File(item.file);
        if (seenHashes.has(item.sha256)) {
          throw new Error("本次选择中存在内容完全相同的重复文件：" + item.file.name);
        }
        seenHashes.add(item.sha256);
        updateImportProgress(items, index, "校验完成", 0);
      }

      const existingByHash = new Map();
      state.importManifestFiles
        .filter((file) => !file.deletedAt && file.deletionStatus === "active")
        .forEach((file) => existingByHash.set(file.sha256, file));
      const newItems = [];
      for (const item of items) {
        const existing = existingByHash.get(item.sha256);
        if (!existing) {
          newItems.push(item);
          continue;
        }
        if (Number(existing.sizeBytes) !== item.file.size) {
          throw new Error("文件内容哈希相同，但大小记录不一致；为保护原记录，已停止上传。");
        }
        if (existing.uploadStatus === "uploaded") {
          item.fileId = existing.id;
          item.contentType = existing.contentType;
          item.statusText = "已存在，跳过上传";
          item.progress = 100;
          updateImportProgress(items, items.indexOf(item), item.statusText, 100, "uploaded");
          continue;
        }
        if (!["pending_upload", "failed"].includes(existing.uploadStatus)) {
          throw new Error("该文件当前状态不允许重试，请先刷新导入记录。");
        }
        item.fileId = existing.id;
        item.contentType = existing.contentType;
      }

      if (newItems.length) {
        const manifest = await api("/api/admin/people/" + encodeURIComponent(state.activePerson.id) + "/imports", {
          method: "POST",
          body: {
            idempotencyKey: window.crypto.randomUUID(),
            files: newItems.map((item) => ({
              sourceKind,
              originalFilename: item.file.name,
              contentType: item.contentType,
              sizeBytes: item.file.size,
              sha256: item.sha256,
            })),
          },
        });
        newItems.forEach((item) => {
          const registered = (manifest.files || []).find((file) => file.sha256 === item.sha256);
          if (!registered) throw new Error("服务器没有返回对应的文件登记记录，请刷新后检查。");
          item.fileId = registered.id;
        });
      }

      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        if (item.statusText === "已存在，跳过上传") continue;
        updateImportProgress(items, index, "正在上传 0%", 0);
        try {
          await uploadFileWithProgress(
            state.activePerson.id,
            item.fileId,
            item.file,
            item.contentType,
            (progress) => updateImportProgress(items, index, "正在上传 " + progress + "%", progress),
          );
          updateImportProgress(items, index, "上传并校验成功", 100, "uploaded");
        } catch (error) {
          item.failed = true;
          updateImportProgress(items, index, "上传失败：" + error.message, item.progress, "failed");
        }
      }

      await loadImports(false);
      const failures = items.filter((item) => item.failed).length;
      if (failures) {
        toast(failures + " 个文件未完成上传。保留当前选择，点击“校验并上传”可重试。", true);
      } else {
        toast("文件上传完成，服务器已执行对象完整性校验。");
        $("#import-file-input").value = "";
        renderSelectedImportFiles();
        $("#import-progress").replaceChildren();
      }
    } catch (error) {
      toast(error.message, true);
      await loadImports(false);
    } finally {
      state.importUploading = false;
      $("#import-upload-button").disabled = !$("#import-file-input").files.length;
      $("#import-upload-button").textContent = "校验并上传";
    }
  }

  async function savePerson(event) {
    event.preventDefault();
    if (!state.activePerson || state.activePerson.erasureStatus === "pending") return;
    const save = $("#save-button");
    save.disabled = true;
    save.textContent = "正在保存…";
    try {
      await api("/api/admin/people/" + encodeURIComponent(state.activePerson.id), {
        method: "PATCH",
        body: { displayName: $("#detail-name").value.trim(), notes: $("#detail-notes").value.trim() },
      });
      detailDialog.close();
      toast("档案信息已保存。");
      await loadPeople();
    } catch (error) {
      toast(error.message, true);
    } finally {
      save.disabled = false;
      save.textContent = "保存修改";
    }
  }

  async function archivePerson() {
    if (!state.activePerson || state.activePerson.erasureStatus === "pending") return;
    if (!window.confirm("归档后，这个人物会从默认列表中隐藏，但证据与人格历史不会删除。继续归档吗？")) return;
    const button = $("#archive-button");
    button.disabled = true;
    try {
      await api("/api/admin/people/" + encodeURIComponent(state.activePerson.id) + "/archive", { method: "POST" });
      detailDialog.close();
      toast("人物已归档；历史资料仍保留。");
      await loadPeople();
    } catch (error) {
      toast(error.message, true);
    } finally {
      button.disabled = false;
    }
  }

  async function refreshErasureStatus() {
    if (!state.activePerson) return;
    const personId = state.activePerson.id;
    const button = $("#erase-check-button");
    button.disabled = true;
    button.textContent = "正在检查…";
    try {
      const result = await api("/api/admin/people/" + encodeURIComponent(personId));
      if (state.activePerson?.id !== personId) return;
      state.activePerson = result.person;
      renderErasureStatus(result.person);
      if (result.person.erasureStatus === "pending") {
        $("#erase-status").textContent += " 最近检查：仍处于待清理状态；这不代表失败或完成，系统会按计划继续重试。";
      }
      await loadPeople();
    } catch (error) {
      if (error.status === 404) {
        detailDialog.close();
        await loadPeople();
        toast("该人物档案已从活动管理系统中移除。按隐私政策，系统不会保留逐人的完成回执。");
        return;
      }
      toast(error.message, true);
    } finally {
      button.disabled = false;
      button.textContent = "刷新清理状态";
    }
  }

  async function erasePerson() {
    if (!state.isOwner || !state.activePerson || state.erasureSubmitting || state.activePerson.erasureStatus === "pending") return;
    const person = state.activePerson;
    const warning = "即将不可逆地清除「" + person.displayName + "」的活动资料：包括原始文件及对象版本、证据及修订、人格档案及修订、问卷提交、分享链接、导入任务/事件和相关审计记录。系统只保留不含人物身份的全局计数。备份、平台日志和第三方副本可能仍按各自规则保留。" +
      "\n\n清理会先冻结写入，再由后台分批处理；未完成前人物会保持冻结。确定继续吗？";
    if (!window.confirm(warning)) return;
    const typed = window.prompt("这是不可逆操作。请原样输入 ERASE_PERSON_DATA 以继续：", "");
    if (typed !== "ERASE_PERSON_DATA") {
      toast("确认文字不匹配，未提交清理申请。", true);
      return;
    }

    state.erasureSubmitting = true;
    const button = $("#erase-button");
    button.disabled = true;
    button.textContent = "正在登记申请…";
    try {
      const result = await api(
        "/api/admin/people/" + encodeURIComponent(person.id) + "/erase",
        { method: "POST", body: { confirmation: "ERASE_PERSON_DATA" } },
      );
      if (state.activePerson?.id === person.id) {
        state.activePerson.erasureStatus = result.erasureStatus || "pending";
        renderErasureStatus(state.activePerson);
      }
      toast(result.alreadyRequested
        ? "该人物已有清理申请，仍在后台处理中。"
        : "清理申请已登记。人物已冻结，但彻底清理尚未完成。");
      await refreshErasureStatus();
      await loadPeople();
    } catch (error) {
      toast(error.message, true);
    } finally {
      state.erasureSubmitting = false;
      button.disabled = false;
      button.textContent = "申请彻底清除";
    }
  }

  async function restorePerson(id) {
    try {
      await api("/api/admin/people/" + encodeURIComponent(id) + "/restore", { method: "POST" });
      toast("人物档案已恢复。");
      await loadPeople();
    } catch (error) {
      toast(error.message, true);
    }
  }

  $("#create-button").addEventListener("click", openCreate);
  $("#empty-create-button").addEventListener("click", openCreate);
  $("#create-form").addEventListener("submit", createPerson);
  $("#detail-form").addEventListener("submit", savePerson);
  $("#archive-button").addEventListener("click", archivePerson);
  $("#erase-button").addEventListener("click", erasePerson);
  $("#erase-check-button").addEventListener("click", refreshErasureStatus);
  $("#share-create-button").addEventListener("click", createShareLink);
  $("#share-copy-button").addEventListener("click", copyCreatedShareLink);
  $("#submission-refresh-button").addEventListener("click", () => loadSubmissions(true));
  $("#ai-test-button").addEventListener("click", testAIConnection);
  $("#generate-skill-button").addEventListener("click", generateSkill);
  $("#generation-refresh-button").addEventListener("click", () => loadGeneration(true));
  $("#generation-speaker").addEventListener("change", renderGenerationPanel);
  $("#import-source-kind").addEventListener("change", applyImportAccept);
  $("#import-file-input").addEventListener("change", renderSelectedImportFiles);
  $("#import-upload-button").addEventListener("click", uploadSelectedFiles);
  $("#import-clear-button").addEventListener("click", () => {
    if (state.importUploading) return;
    $("#import-file-input").value = "";
    $("#import-progress").replaceChildren();
    renderSelectedImportFiles();
  });
  $("#import-refresh-button").addEventListener("click", () => loadImports(true));

  $("#evidence-search").addEventListener("keydown", (event) => {
    // The search control lives inside the person edit form; Enter must not save it.
    if (event.key === "Enter") event.preventDefault();
  });
  $("#evidence-search").addEventListener("input", (event) => {
    state.evidenceQuery = event.target.value.trim();
    window.clearTimeout(state.evidenceTimer);
    state.evidenceTimer = window.setTimeout(() => loadEvidence(true), 220);
  });
  $("#evidence-state-filter").addEventListener("change", (event) => {
    state.evidenceState = event.target.value;
    loadEvidence(true);
  });
  $("#evidence-load-more").addEventListener("click", () => loadEvidence(false));
  detailDialog.addEventListener("close", () => {
    state.evidenceRequestId += 1;
    state.evidenceDetailRequestId += 1;
    state.importRequestId += 1;
    state.shareRequestId += 1;
    state.submissionRequestId += 1;
    state.generationRequestId += 1;
    state.generationStatus = null;
    state.generationLoading = false;
    state.generationBusy = false;
    renderGenerationPanel();
    state.submissions = [];
    state.submissionQuestionLabels = {};
    state.submissionLoading = false;
    renderSubmissions();
    state.shareLinks = [];
    state.shareLoading = false;
    $("#share-created-result").hidden = true;
    $("#share-created-url").value = "";
    renderShareLinks();
    state.activePerson = null;
  });
  evidenceDetailDialog.addEventListener("close", () => {
    state.evidenceDetailRequestId += 1;
    state.activeEvidenceDetail = null;
    $("#evidence-edit-form").hidden = true;
  });
  $("#evidence-edit-toggle").addEventListener("click", () => {
    $("#evidence-edit-form").hidden = !$("#evidence-edit-form").hidden;
  });
  $("#evidence-edit-cancel").addEventListener("click", () => {
    $("#evidence-edit-form").hidden = true;
    $("#evidence-edit-reason").value = "";
  });
  $("#evidence-edit-form").addEventListener("submit", submitEvidenceRevision);
  $("#refresh-button").addEventListener("click", loadPeople);
  $("#erasure-diagnostics-refresh").addEventListener("click", loadErasureDiagnostics);
  $("#show-archived").addEventListener("change", (event) => {
    state.includeArchived = event.target.checked;
    loadPeople();
  });
  $("#search-input").addEventListener("input", (event) => {
    state.query = event.target.value.trim();
    window.clearTimeout(state.timer);
    state.timer = window.setTimeout(loadPeople, 220);
  });

  document.querySelectorAll("[data-close]").forEach((button) => {
    button.addEventListener("click", () => {
      const dialog = document.getElementById(button.dataset.close);
      if (dialog && dialog.open) dialog.close();
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) {
      event.preventDefault();
      $("#search-input").focus();
    }
    if (event.key === "Escape") {
      if (evidenceDetailDialog.open) {
        event.preventDefault();
        evidenceDetailDialog.close();
        return;
      }
      if (createDialog.open) createDialog.close();
      if (detailDialog.open) detailDialog.close();
    }
  });

  async function initializeAdmin() {
    try {
      const identity = await api("/api/admin/me");
      state.isOwner = identity.admin?.role === "owner";
    } catch (error) {
      toast(error.message, true);
    }
    if (state.isOwner) {
      $("#erasure-diagnostics").hidden = false;
      await loadErasureDiagnostics();
    }
    await loadPeople();
  }

  applyImportAccept();
  initializeAdmin();
})();`;