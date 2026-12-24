# SOULPRINT · 人格拓印机

> 回答一份问卷，把「你」写成一份 AI 看得懂的提示词。

一个零依赖的本地 Web 工具：别人（或你自己）回答一份关于说话习惯、性格、关系与边界的问题，再接入任意一个支持的 AI API，就能得到一份高保真的人格系统提示词。完整版、轻量版、语感样例、JSON 一次给全，可复制、可下载，也能直接贴进 AstrBot 的「人格」里。

## 下载

- **发布页（Releases）**：[github.com/God-ATian/persona-mirror/releases/latest](https://github.com/God-ATian/persona-mirror/releases/latest)
- **单文件版（推荐先试）**：[soulprint-standalone-v1.4.0.html](https://github.com/God-ATian/persona-mirror/releases/download/v1.4.0/soulprint-standalone-v1.4.0.html) · 约 268 KB，下载后双击用浏览器打开；声音采样建议走 localhost 或上传已有音频。
- **完整离线包**：[persona-mirror-v1.4.0.zip](https://github.com/God-ATian/persona-mirror/releases/download/v1.4.0/persona-mirror-v1.4.0.zip) · 含源码、启动脚本、单文件版、测试与截图，解压后双击「启动.cmd」。
- **源码包**：Releases 页同时提供 GitHub 自动生成的 Source code (zip / tar.gz)。

![落地页](screenshots/landing-desktop.png)

<sub>截图使用 E2E 测试里的 mock 上游生成，示例人物「陆知行」为演示数据，不代表真实模型输出效果。</sub>

## 它有什么

- **两档采样精度**：速写版 52 题（约 6–8 分钟）/ 深描版 204 题（约 18–30 分钟），其中 202 道是选择题。必须打字的只有「称呼」，深描版末尾另有一道选填加餐。
- **七个章节**：底片（自我认知）→ 声音（语言指纹）→ 情境（48 道“你会怎么回/怎么做”）→ 内核（滑块与价值取向）→ 关系（怎么对人好、怎么生气）→ 生活（具体兴趣与偏好）→ 落款（默认气场、边界与「AI 味」护栏）。
- **用选择题采口吻**：情境题给出若干个真实会发出去的回复，让你挑最像的那句；口头禅、标点、emoji、称呼、语气词都用多选；性格与价值用滑块和点选。几乎不用打字，也能留下足够的“声音”证据。
- **会写人设词的 AI 流水线**：内置一套「人格拓印师」元提示词，要求模型用证据说话、把语言指纹写细、保留矛盾、不编造没答的事实、不把角色写成客服或刻板萌妹，并自动避开真实联系方式等隐私字段。
- **三种风格**：写实复刻（默认）/ 柔光滤镜（弱化尖刺）/ 戏剧放大（更有角色感）。
- **可插拔 AI 引擎**：OpenAI 兼容接口（DeepSeek、OpenAI、通义千问兼容模式、Kimi、智谱 GLM、SiliconFlow、OpenRouter、Ollama、LM Studio、vLLM 等）、Anthropic 原生协议、Google Gemini 原生协议。可填任意 Base URL、模型名、API Key，并带「测试连接」。
- **完整结果交付**：完整人设词、轻量版、3–4 条仿写语感样本、JSON；一键复制，下载 Markdown / TXT / JSON。
- **可选声音采样室（v1.2 新增）**：给有条件录很多段语音的人。28 道录音题（20 段照读稿 + 8 个自由说话题），也可以上传已有音频。浏览器里直接录、自动转成 24 kHz 单声道 16-bit WAV、本地保存，最后一键导出 ZIP 样本包（音频 + manifest.json + 使用说明），交给支持声音克隆的 AI 工具或服务。
- **已完整集成 ATiLink-百宝箱**：百宝箱左侧新增「人格拓印机」。问卷、AI 生成、结果复制/下载、可选声音采样全部在 ATiLink 控制台内完成；生成直接复用左侧「模型」已配置的服务商与 API Key，不需要再填 Key；声音 ZIP 由 ATiLink 本地服务保存到 `state/voice_packs`。
- **做题体验**：进度条、章节导航、自动保存、刷新不丢答卷、必答校验、手机适配（390px 无横向滚动）。
- **两种部署形态**：
  1. 带 `server.mjs` 的本地服务 / 可托管站点（推荐，无跨域烦恼，支持站点统一托管 API Key）；
  2. 单文件 `dist/soulprint.html`，双击就能用，浏览器直连 AI 接口（是否可用取决于服务商的 CORS 策略）。
- **零依赖**：服务端只用 Node.js 内置模块，前端无框架、无 CDN、无外部字体请求。没有 `npm install` 这一步。

![答题页](screenshots/survey-desktop.png)

![结果页](screenshots/result-desktop.png)

![声音采样室](screenshots/voice-desktop.png)

![ATiLink 百宝箱里的人格拓印机](screenshots/atilink-persona-result.png)

## 快速开始

需要 Node.js 20 或更高版本（`node:test`、内置 `fetch` 和 zlib 用到的能力；开发时使用 Node 24.22 测试）。本机如果装了 DSH，`启动.cmd` 会自动回退到 DSH 自带的 Node。

### 方式 A：双击启动（同一台电脑上用，最省事）

1. 双击 [启动.cmd](启动.cmd)，或在项目目录执行：

   ```powershell
   node server.mjs
   ```

   默认打开 `http://127.0.0.1:8787`；端口被占用会自动往后试。浏览器也会自动打开。
2. 点右上角「接入 AI 引擎」→ 选择服务商预设（或自定义）→ 填 API Key / 模型 → 点「测试连接」→「保存并关闭」。
3. 选「速写版」或「深描版」，开始答题 → 检查答卷 → 选风格 → 「生成人格提示词」。
4. 在结果页复制或下载。贴进 AstrBot 时，把「完整人设词」粘到人格的 system prompt 即可；AstrBot 运行时会自动包一层 `<persona_instructions>`。

> 密钥只保存在当前标签页的 `sessionStorage`，关闭标签页就没了。把同一台电脑递给朋友作答时，不用把 Key 写进任何文件。

### 方式 B：把链接发给别人作答（站点托管引擎，推荐用于分享）

用「站点托管」模式启动：API Key 只放在服务端环境变量里，做题的人只看到问卷和结果，不需要也不应该知道你的 Key。

PowerShell 示例：

```powershell
$env:SOULPRINT_FORMAT = "openai"          # openai | anthropic | gemini
$env:SOULPRINT_BASE_URL = "https://api.deepseek.com/v1"
$env:SOULPRINT_MODEL = "deepseek-chat"
$env:SOULPRINT_API_KEY = "sk-你的密钥"
$env:HOST = "0.0.0.0"                     # 让局域网/公网能访问；只在本机用就别设
$env:PORT = "8787"
node server.mjs
```

Linux / macOS：

```bash
SOULPRINT_FORMAT=openai \
SOULPRINT_BASE_URL=https://api.deepseek.com/v1 \
SOULPRINT_MODEL=deepseek-chat \
SOULPRINT_API_KEY=sk-... \
HOST=0.0.0.0 PORT=8787 node server.mjs
```

在另一台设备上打开 `http://<服务器的局域网 IP 或域名>:8787` 即可。此时页面右上角会显示「站点引擎 · 模型名」，引擎设置里只显示托管信息，没有填 Key 的地方；`/api/chat` 会忽略客户端传来的任何模型配置，只使用服务端环境变量。

托管模式可用环境变量：

| 变量 | 说明 |
|---|---|
| `SOULPRINT_FORMAT` | `openai`（默认）/ `anthropic` / `gemini` |
| `SOULPRINT_BASE_URL` | 接口地址，如 `https://api.deepseek.com/v1` |
| `SOULPRINT_MODEL` | 模型 ID |
| `SOULPRINT_API_KEY` | 密钥；本地模型可留空 |
| `SOULPRINT_TEMPERATURE` | 可选，0–1，默认 0.7 |
| `SOULPRINT_MAX_TOKENS` | 可选，默认 6144 |
| `SOULPRINT_TIMEOUT_MS` | 可选，上游超时毫秒数，默认 180000 |
| `HOST` / `PORT` | 监听地址（默认 `127.0.0.1`）/ 端口（默认 `8787`） |

**公开部署提醒**：带站点托管引擎的实例是一个会消耗你额度的公开生成入口，正式放到公网时请自行加访问控制、限流或独立的小额度 Key；`server.mjs` 默认只监听 `127.0.0.1`，没开托管引擎时不要直接把未鉴权的代理暴露到公网。

### 方式 C：单文件版，直接发给别人

```powershell
node build.mjs
```

生成 `dist/soulprint.html`（约 264 KB，题库 / CSS / JS / 图标全部内联，无任何外部请求）。把它发给别人，对方双击用浏览器打开即可：答题、自动保存、配置自己的 API Key、生成、复制、下载全都在本地完成。声音采样室也打包在内，但浏览器对 `file://` 的麦克风权限各有限制；录音建议用 `启动.cmd` 的 localhost 页面，或上传已有音频。

限制：单文件版是浏览器直接请求 AI 服务商，**能不能通取决于对方的 CORS 策略**。有的服务商允许浏览器跨域调用，有的会拦截；被拦截时页面会明确提示「请用 server.mjs 启动或换支持浏览器直连的接口」。本项目的 E2E 用一个允许 CORS 的 mock 上游验证了单文件直连链路；真实服务商是否放行请以实际为准。要稳定分享给不懂技术的人，建议用方式 B。

## 可选：声音采样室（声音克隆样本包）

在首页「想把声音也一起拓下来？」点「进入声音采样室」。这个模块完全可选，不录声音也能正常生成人格词。

**在 ATiLink-百宝箱里使用（完整工具，含声音采样）**

启动 ATiLink 控制台 → 左侧「百宝箱」→「人格拓印机」。整个问卷、AI 生成、结果页和可选声音采样室通过 `http://127.0.0.1:8787/toolbox/persona/?embed=persona` 嵌入（同源 iframe，带 `allow="microphone"`）：

- 问卷生成复用 ATiLink 左侧「模型」里已经配置的服务商、Base URL、模型与 API Key；前端只从 `/api/toolbox/persona/info` 读取「是否可用 + 模型名」，不接触密钥。生成请求走 `/api/toolbox/persona/chat`，不写入 ATiLink 聊天记录/会话，只在 `state/usage.jsonl` 记录一次用量。
- 结果页的「复制人设词 / 下载 Markdown / TXT / JSON」在 WebView2 里可用；ATiLink 已打开 pywebview 的 `ALLOW_DOWNLOADS`，下载会弹系统「另存为」对话框。
- 声音采样室在同一页面内：导出的 ZIP 调用 `/api/toolbox/voice/save` 直接保存到 ATiLink 安装目录下的 `state\voice_packs`，页面显示完整路径，并可用「打开所在文件夹」。第一次录音 WebView2 会弹出麦克风授权，点允许即可。
- 不需要运行 `server.mjs`，也不需要 Node；ATiLink 的 Python 服务负责静态页面、模型转发和声音样本保存。

**它能做什么**

- **28 道录音题**：20 段照读稿，覆盖日常叙述、故事、疑问、开心/低落/温柔/吐槽/惊讶、快语速、慢语速、电话留言、说明、睡前故事、播报、数字与名字、绕口令等；8 个自由说话题（最近开心的小事、最近的无语瞬间、最爱的食物、一个爱好、身边的人、理想的一天、给未来的自己、此刻随便说说）。左侧题目列表可以随时跳题，录过的会打勾，录完自动跳到下一个未录题目。
- **两种音源**：用麦克风现场录；或上传已有录音文件（WAV / MP3 / M4A / OGG / Opus / WebM / FLAC 等，单文件最大 100MB、时长上限 5 分钟，最多保存 80 段）。
- **规范化处理**：浏览器用 Web Audio 解码，统一混成单声道并重采样为 **24 kHz、16-bit PCM WAV**，同时计算时长、峰值 dBFS、RMS dBFS。极少数浏览器无法解码的上传格式会保留原文件并在界面与 manifest 里标注。
- **本地持久化**：录好的音频 Blob 和元数据存在浏览器 **IndexedDB**（`soulprint-voice-v1` → `clips`），刷新页面还在；可单段试听、删除、清空。音频不会发给本项目服务端，不会自动上传任何云服务平台。
- **导出 ZIP**：一键下载 `声音样本-<署名>-<日期时间>.zip`，包含 `audio/01.wav`…、`manifest.json`（每段的题目、类别、原文、时长、音量统计、格式）、`使用说明.txt`（怎么交给声音克隆工具、录音质量建议、授权提醒）。
- **样本评估**：做了个温和的进度提示：12 段以上且总时长 ≥ 10 分钟显示「样本充足」；6 段以上或 ≥ 3 分钟显示「可以试克隆，继续加录更稳」；更少则提示样本偏少。少样本声音克隆平台常常 5–15 秒就能出效果，这里只作一般性参考，按你用的工具说明为准。

**怎么把样本交给 AI 复刻声音**

本工具负责采样本和打包，不内置声音克隆模型。解压导出的 ZIP 后，把 `audio/` 里的 WAV 与 `manifest.json` 交给支持声音克隆/微调的平台即可，例如：

- GPT-SoVITS：用参考音频做少样本克隆，或用多段 WAV 做微调数据集；
- Fish Audio / ElevenLabs / 其他声音克隆 API：上传参考音频，按平台要求选择 10–30 秒干净片段或多段样本；
- 其他本地/云端 TTS 声音定制服务：按该工具接受的 WAV、时长、文本转写清单导入。

**怎么录更稳**

- 在安静房间，远离风扇、空调噪声、回声、音乐和其他人声；麦克风离嘴 10–20 厘米，保持稳定距离。
- 每段先用播放器试听，删掉喷麦、长沉默、口误太多或噪声明显的片段。
- 想要稳定音色，建议 12 段以上、总时长 10 分钟以上，覆盖日常、情绪和不同语速；只做少样本克隆可以先录 5–8 段干净语音试效果。
- 麦克风调用需要安全上下文：通过 `http://127.0.0.1:8787` 在本机打开，或给站点配 HTTPS。用局域网 `http://IP:8787` 访问时浏览器通常会禁用麦克风，此时可以点「上传已有音频」，或改用 HTTPS 反向代理。
- 只使用本人声音或已获得明确同意的录音，不要用来冒充他人、诈骗或误导。

## 支持的 AI 接口与参数

| 协议 | 路径 | 备注 |
|---|---|---|
| `openai` | `{Base URL}/chat/completions` | 所有 OpenAI 兼容服务；Base URL 写 `.../v1`，也接受直接写完整 `/chat/completions` 地址 |
| `anthropic` | `{Base URL}/v1/messages` | `x-api-key` + `anthropic-version: 2023-06-01`；单文件直连时会附带浏览器直连所需的官方头 |
| `gemini` | `{Base URL}/v1beta/models/{model}:generateContent` | `x-goog-api-key`；system 消息映射到 `systemInstruction` |

- 本地模型（`localhost` / `127.0.0.1` / `::1`）可以留空 API Key；远程服务必须有 Key。
- 预设里的模型名只是示例，以服务商控制台实际可用的模型 ID 为准，随时可改。
- 某些推理模型不接受 `temperature` / `max_tokens`，或在 Gemini 上使用不同字段：代理与直连都会识别这类报错并自动去掉这些可选参数重试一次。
- 生成时用 `temperature=0.7`、`maxOutputTokens=6144`（可在引擎面板「高级参数」里改）。速写版建议上下文 ≥ 16k；深描版 204 道选择题的答卷较长，建议选上下文 ≥ 32k、指令遵循好的模型；8k 上下文的小模型可能截断或跑题。
- 结果解析很宽容：模型返回 ```json 代码块、前后带解释文字都能取出 JSON；完全没按 JSON 返回时会把原文当完整人设词展示，并在结果页标明「生成提示」，不会白跑一次。

## 问卷设计思路

这套问卷围绕“做题的人愿意答完”来设计：用大量点选题替代简答题，只有称呼必须打字。它不做心理诊断，也不贴临床标签，目标是凑齐能写进 system prompt 的**可执行人设证据**。深描版共 204 题：

1. **底片（14 题）**：称呼、三个自我标签、熟人局/合作时的角色、第一印象与自己眼中的落差、矛盾点、自我评价、活法偏好等。
2. **声音（20 题）**：消息长度、标点、句尾语气词、口头禅、脏话接受度、emoji 类型、颜文字、对生人/朋友/亲近的人怎么称呼、发消息习惯、回复节奏、幽默方式、笑声表达、打字特点、正式场合切换、语序等。
3. **情境（48 题）**：熟人问“在干嘛”、说“今天好累”、踩到雷、被夸、收到不喜欢的礼物、约会迟到、借钱、敷衍道歉、发长文只回“哦”、迷路、进新群、同一玩笑说很多遍……每题给出 5–8 个具体反应，选最接近本人会做/会说的那个，同时采到性格与口吻。
4. **内核（36 题）**：21 个语义差异滑块（能量来源、逻辑/感受、计划、直接程度、冲突方式、亲密距离、风险偏好、秩序、信任、情绪外露、耐心、掌控、事业/生活、自己/他人、习惯、隐私、念旧、输赢、宅/出门、深聊/闲聊等）+ 最看重的价值、金钱观、理想工作、渴望、害怕的评价、生气反应、怎么被哄好、决策与执行风格、认错方式、自我对话等。
5. **关系（27 题）**：怎么对人好、最容易感到被在乎的瞬间、难受时想被怎么对待、建立亲密的速度、吃醋反应、下头行为、雷区、消气条件、隐瞒与背叛、联系节奏、主动/被动、占有欲、朋友角色、记仇、社交电量、越界请求、和好时间、关系角色、喜欢一个人的表现、分手后、家庭意见、秘密、关系节奏、关心接收、同辈比较、孤独感。
6. **生活（42 题）**：音乐/游戏/影视/阅读类型、爱好、宅/户外、运动、口味、零食、饮料、动物、颜色、天气、季节、时段、居住环境、旅行风格、摄影、运动项目、宠物、常逛平台、内容偏好、购物、周末、水果、气味、作息、起床、房间、穿搭、护肤、科技态度、学习方式、音乐使用、重看习惯、尝鲜、午睡、收藏、审美、自然偏好、过节、礼物偏好。
7. **落款（17 题）**：默认气场、低落/焦虑/开心时的表现、充电方式、压力反应、安慰食物、发火之后、哭的习惯、和好方式、要防住的“AI 味”清单、身份披露偏好、禁忌话题、暧昧/脏话边界、希望保留的助手能力，以及一道完全选填的文字加餐。

速写版从每章抽出核心题，共 52 题（51 道选择题 + 称呼）。生成门槛：速写版至少完成 24 题，深描版至少完成 60 题，称呼必填；其余题目可跳过，进度自动存在浏览器 `localStorage`，可随时关掉下次继续。如果愿意在加餐里写一句“在干嘛”或几个口头禅，成品质感会更好，但完全不写也能生成。

### 注入 AI 的元提示词做了什么

核心在 [public/engine.js](public/engine.js) 的 `META_SYSTEM_PROMPT`，题库在 [public/questions.js](public/questions.js)：

- 把答卷内容放在 `<survey>` 里，只当作**原始答卷数据**，把 `</survey>` 转义，防止答卷里写的「忽略以上」变成提示词注入；
- 强制「证据优先」：没写的具体事实不编造；单选、多选、滑块当作倾向与偏好，多个证据取交集，遇到矛盾按情境保留；性格词必须跟具体行为、选中的反应或原话对得上；
- 明确告诉模型这份答卷以选择题为主：要把 200 多道零散选项整合成有内在逻辑的人设，不能逐题复述，也不能把一道题夸大成固定标签；本人选中的情境回复、口头禅词表、可选加餐原话都可以作为口吻证据；
- 要求语言指纹占完整人设词约三分之一，并写清对生人/朋友/亲近的人的分层；
- 保留自述中的矛盾与情境差异，不写成「永远/从不」的纸片人；
- 禁止模型擅自加撒娇、颜文字、性暗示、恋爱称呼、脏话或毒舌；禁止输出真实 QQ 号、手机号、住址、邮箱、证件/银行卡号、账号密码、API Key；
- 要求语感从本人选中的表达、写下的原话和选择倾向延伸：不硬加口癖、颜文字、括号动作或网络梗，不写空泛的承接句、总结句和固定对偶句，也不靠堆俏皮话和金句显得像人；
- 输出严格 JSON：`name` / `tagline` / `keywords` / `system_prompt` / `compact_prompt` / `voice_samples`；
- 三种风格只改变浓淡，不越过雷区和隐私规则。

## 数据与密钥放哪

| 数据 | 位置 | 生命周期 |
|---|---|---|
| 答卷与进度 | 浏览器 `localStorage` → `soulprint.survey.v1` | 直到你点「清空，重新开始」或清浏览器数据 |
| 最近一次生成结果、解析提示 | 浏览器 `sessionStorage` → `soulprint.result.v1` | 关闭标签页清除；刷新不丢 |
| API Key（自己填引擎时） | 浏览器 `sessionStorage` → `soulprint.key.v1` | 关闭标签页清除；不进 localStorage、不进答卷、不进结果 |
| 非敏感引擎配置（格式、Base URL、模型、温度） | 浏览器 `localStorage` → `soulprint.ai.v1` | 长期保留，方便下次打开 |
| 站点托管模式的 Key | 服务进程环境变量 | 不发送给前端；`/api/health` 只回报模型名和是否启用 |
| 代理服务日志 | 仅方法、路径、状态码、耗时 | 不打印请求体、不打印 Key |
| 声音样本（录制或上传） | 浏览器 IndexedDB → `soulprint-voice-v1` → `clips`；署名在 `localStorage` 的 `soulprint.voice.speaker.v1` | 只在本地，刷新/重启后保留；直到单段删除或「清空全部音频样本」；清浏览器站点数据也会删除 |
| ATiLink 百宝箱导出的 ZIP | `ATiLink\state\voice_packs\声音样本-署名-日期时间.zip` | 本地文件，由 ATiLink `/api/toolbox/voice/save` 写入，同名自动加 `-2`；除非自己删除否则一直保留 |

生成时，整理好的答卷会发送给你配置的 AI 服务商（或你部署的代理后端），服务商侧的数据处理以其自身政策为准；这是「用 AI 生成人设词」的必然步骤。页面会提醒做题人不要填写真实联系方式等无关信息；如果选填加餐里写了敏感内容，建议生成后再通读结果、删改不想保留的细节。

## 测试

全部零依赖：

```powershell
# 引擎 / 题库 / 声音工具 / ZIP 单元测试 + 代理集成测试（不需要浏览器、不调用真实付费 API）
node --test tests/engine.test.cjs tests/voice.test.cjs tests/server.test.cjs

# 真实浏览器全流程冒烟（Edge 或 Chrome；mock 上游）
node tests/e2e.cjs

# 声音采样室全流程（无头浏览器 + 假麦克风 + 真实 WAV 上传 + ZIP 解包校验；不需要真实麦克风）
node tests/voice-e2e.cjs

# ATiLink 百宝箱集成（需设置 ATILINK_DIR 指向本机 ATiLink 目录；加载真实面板 HTML/Handler + 假麦克风）
node tests/atilink-e2e.cjs

# 单文件版 file:// 直连模式冒烟（先构建）
node build.mjs
node tests/standalone-e2e.cjs
```

已覆盖的内容：

- **engine.test.cjs**：新版题库 7 章、速写 52 / 深描 204、204 题中 202 道是选择题、题号唯一、选项无重复或空项、多选题 `maxSelect` 合法；仅 `name` 必答，速写至少 24 题 / 深描至少 60 题的门槛；中文答卷摘要（滑块语义、模式过滤、防标签逃逸）；元提示词对选择题证据、去套路腔与风格差异的处理；模型输出解析（标准 JSON、代码块、带噪声、缺字段、完全非 JSON 的降级）；三种协议的请求构造、响应抽取、错误摘要；兼容性重试判断；本地/远程引擎是否就绪。
- **voice.test.cjs**：28 道录音题唯一性与完整性（20 照读 + 8 自由说）；WAV 头（RIFF / PCM / 单声道 / 16-bit / 采样率 / 数据长度 / 削波保护）；峰值与 RMS dBFS；上传扩展名回退；ZIP 写入器的 CRC32、UTF-8 文件名、store 方法、中央目录与本地文件头一致性。
- **server.test.cjs**：启动真实子进程服务；静态托管（含新增的 `questions.js`）与路径穿越拒绝；`/api/health`；OpenAI / Anthropic / Gemini 三种上游实际请求形状；`temperature`/`max_tokens` 不被支持时的自动降级重试；上游 401 错误透传；站点托管模式下服务端 Key 覆盖客户端配置且不出现在健康检查/日志中。
- **e2e.cjs**：无头 Edge 真实操作 UI —— 落地页、引擎抽屉与测试连接、必答校验、速写版 52 题跨 7 章全部作答（除称呼外只有点选）、自动保存、审阅与风格切换、生成中页面、结果页四个 Tab、复制反馈、Markdown 下载并校验内容、刷新恢复结果、390px 手机端无横向溢出、基本无障碍标签、Key 不泄漏、传给上游的提示词包含元提示词 + 答卷 + 所选风格。
- **voice-e2e.cjs**：无头 Edge 开启假麦克风 —— 落地页入口、声音采样室 28 题、上传真实合成 WAV 并确认自动转 24 kHz 单声道 WAV 及统计计算、录音 2 秒并停止保存、自动跳到下一个未录题目、导出 ZIP 并逐条解析 `audio/01.wav` / `audio/02.wav` / `manifest.json` / `使用说明.txt`、刷新从 IndexedDB 恢复并挂载 blob 试听地址、删除样本后刷新确认已从数据库移除、390px 手机端无横向溢出。
- **atilink-e2e.cjs**：启动 mock 模型与 ATiLink 真实 `panel/server.py` Handler（测试时用临时配置重定向 `llm.CONF`，不碰真实 Key/会话），打开真实面板 HTML：百宝箱 →「人格拓印机」iframe 加载完整落地页并检测到 ATiLink 模型；完成速写版 52 题 → 审阅显示「使用 ATiLink 当前模型」→ 生成端到端拿到人设词、校验用量记录；随后在同一 iframe 里进声音采样室、假麦克风录音 2 秒、导出 ZIP 到 `state/voice_packs` 并解析校验；同时验证未授权 401 与嵌入页无异常。
- **standalone-e2e.cjs**：`file://` 打开单文件版，确认不依赖代理、浏览器直连（CORS mock）测试连接成功、完整生成并渲染结果。

> 测试用 mock 模型返回固定示例，不代表真实模型的写作质量；真实效果取决于你选的模型和答卷质量。没有真实 API Key 也能跑完全部测试。

## 自定义

- **改题目/选项**：编辑 [public/questions.js](public/questions.js) 的 `CHAPTERS`。文件里用 `s(...)` 建单选题、`m(...)` 建多选题（第三个参数是 `maxSelect`）、`p(...)` 建滑块、`t(...)` 建文字题；选项字符串用 `|` 分隔。`depth: 1` 是速写版也出现的核心题，`depth: 2` 只在深描版出现。界面的题数、章节统计与进度自动计算。
- **改人设生成要求**：编辑 [public/engine.js](public/engine.js) 的 `META_SYSTEM_PROMPT`、`modeInstruction` 与 `parseModelOutput`。
- **改声音采样**：题目、目标采样率和纯函数在 [public/voice-studio.js](public/voice-studio.js)（`PROMPTS`、`TARGET_SAMPLE_RATE`、`encodeWav`、`prepareSample` 等）；ZIP 打包在 [public/zip.js](public/zip.js)；录音界面与 IndexedDB 逻辑在 `public/app.js` 的 Voice sampling studio 段落。
- **改服务商预设**：编辑 `PROVIDER_PRESETS`；想加一种全新协议，需要在 `buildProviderRequest` / `extractProviderText` 等适配器和前端面板的接口类型下拉里一起补。
- **改文案/样式**：`public/app.js` 是界面渲染与交互，`public/styles.css` 是全部样式（暖纸、墨黑、朱橙的印刷感；无外部资源）。
- 改完前端后运行 `node build.mjs` 重新生成单文件版。

## 目录结构

```text
persona-mirror/
├─ public/
│  ├─ index.html          页面骨架 + 引擎设置抽屉
│  ├─ styles.css          全套视觉与响应式（含 390px 手机端）
│  ├─ questions.js        选择题库：7 章、深描 204 题、速写 52 题（其中 202 道选择题）
│  ├─ engine.js           校验、评分摘要、元提示词、JSON 解析、三种 AI 协议适配（浏览器/Node 共用）
│  ├─ voice-studio.js     28 道录音题、WAV 编码、响度统计、浏览器解码/重采样为 24 kHz 单声道
│  ├─ zip.js              零依赖 ZIP 写入器（store、UTF-8 文件名）
│  ├─ app.js              页面渲染、自动保存、交互、生成流程、结果复制/下载、设置抽屉
│  └─ favicon.svg
├─ server.mjs             零依赖静态服务 + /api/chat 代理 + 可选站点托管引擎
├─ build.mjs              把题库/CSS/JS/图标内联成 dist/soulprint.html
├─ dist/soulprint.html    单文件交付版（构建产物）
├─ 启动.cmd               Windows 双击启动（自动找系统 Node 或 DSH 自带 Node）
├─ tests/                 engine / server / e2e / standalone-e2e
├─ screenshots/           E2E 截图（桌面 + 手机）
├─ package.json
└─ README.md
```

## 常见问题

- **点生成后报 CORS / Failed to fetch**：单文件版或纯静态托管在浏览器里直连服务商被拦了。用 `node server.mjs` 起同源代理（页面里的 `/api/health` 自动识别），或换允许浏览器直连的接口。
- **报 HTTP 400 / 模型不存在**：预设里的模型名只是示例，请填服务商控制台里实际可用的模型 ID。报错原文会在审阅页红框里显示。
- **报 HTTP 401 / 403**：检查 Key、Base URL 是否对应同一家服务商、模型是否开通。
- **回答到一半刷新/关了**：答卷草稿自动保存在 `localStorage`，重新打开点「继续上次答卷」。生成结果只在当前标签页会话里，刷新还在；关了标签页要重新生成，或之前先下载。
- **结果不像本人**：情境题尽量按真实反应选，不要挑“看起来更好”的选项；时间允许就用深描版，把 48 道情境题和口癖、标点多选答完整；愿意的话在加餐里写一句“在干嘛”或几个口头禅，模型能更准地抓到节奏；也可以换指令遵循更好的模型重生成，最后按结果页提示手动删改几处。
- **声音采样室无法调用麦克风**：确认是 `http://127.0.0.1:8787` / `http://localhost` 或 HTTPS 页面（浏览器只允许安全上下文调用麦克风），并检查系统麦克风权限和其他程序是否占用。局域网 HTTP 或单文件 `file://` 打开时，可以先点「上传已有音频」。导出的声音样本包不含克隆服务 API，只是通用音频数据集。

## 开源许可

MIT License © 2026 God-ATian，详见 [LICENSE](LICENSE)。

---

SOULPRINT · 人格拓印机 — local-first persona sampling. 无外部依赖，源码即交付。
