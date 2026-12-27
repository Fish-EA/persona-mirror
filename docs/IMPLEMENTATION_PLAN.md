# Persona Mirror 改造实施计划

目标仓库：Fish-EA/persona-mirror（用户自己的 Fork）
开发分支：feature/cloud-foundation
上游仓库：只读参考，禁止推送或提交。

## 不可退化原则

- 保留原有 52 题速写版、204 题深描版、七个章节、三种生成风格。
- 保留完整/轻量提示词、语感样例、JSON 与 Markdown/TXT 导出。
- 保留声音采样室、WAV 规范化、ZIP 样本包及 ATiLink 集成。
- 保留独立 HTML 构建与原有桌面/移动端体验。
- 管理端与原问卷入口分离，不向 public/index.html 注入管理逻辑。
- 已应用的 D1 migration 不修改，只追加新 migration。

## 产品优先级（2026-12-27 决策修订）

**公开分享链接与参与者问卷提交是高优先级核心流程，不是可选扩展。** 本项目的实际使用闭环是：Owner 建立人物档案并生成专属链接 → 参与者打开链接填写问卷并提交 → Owner 查看答卷、整理资料并生成/交付人格结果。

本项目是单 Owner、少量参与者、可能短期运行的网站。精简方向是减少不必要的后台运维和高级自动化，不是删掉公开分享与问卷提交主流程。

首个可用版本优先采用简单方案：
- **原问卷体系直接复用，不另造精简题库**：沿用现有 52 题速写版 / 204 题深描版、七个章节、题目顺序、题干、选项、题型与原有视觉设计。公开模式只做必要的访问权限和提交流程适配，不擅自删题、改题或用另一套问卷替代。
- **后台聊天记录上传必须保留**：人物详情中的「资料导入」面板继续供 Owner 上传聊天记录和其他资料；保留现有上传、完整性校验、任务记录、原始文件管理与文本提取能力。当前自动提取支持聊天 TXT / Markdown / JSON；截图、音频、PDF / ZIP 等可以按现有规则存原始文件，但 OCR、转写及对应格式解析尚未接入，不能把“上传成功”误说成“已解析”。
- Owner 可为某个人物创建、查看、撤销分享链接；链接使用高熵随机 token，D1 只保存 token hash，并支持有效期和提交次数上限。
- 参与者无需登录、无需配置模型或提供 API Key；仅凭分享链接访问被授权的原版问卷。
- 参与者提交后，答卷进入对应人物的私有管理空间；Owner 可以查看答卷、继续上传聊天记录，并决定何时生成、修订或交付最终结果。
- **问卷答题解析与聊天记录分析必须汇入同一份最终 Skill**：生成时同时读取结构化问卷答案和从聊天记录提取/核验的证据，统一判断人格特征、语言习惯与情境差异，交叉印证并处理冲突；不得输出两份互相独立的人格结果再让 Owner 自行拼接。最终仍生成同一份完整 Skill，并保留轻量版与语感样例等原项目结果形态。
- 第一版只需要一个服务端默认 AI 提供商/模型配置；可在同一条生成流程中完成两类资料的综合分析，多岗位模型路由、供应商目录、逐链接模型覆盖和预算评分不阻塞主流程。
- 公开结果页不是提交成功的必要条件。只有 Owner 明确决定发布时，才开放结果访问；不可把管理数据或其他人物资料暴露给持有链接的参与者。

首版安全底线：token 不可预测且只存哈希；链接可撤销/过期；公开 API 严格校验问卷内容、提交大小、提交次数并限流；并发提交不能突破次数上限；答题页面不返回 personId、Owner 备注、证据、其他答卷或内部任务信息；答卷内容在提交前明确告知用途和保存范围。所有管理查询仍走 Cloudflare Access + Owner 校验。

现有 `share_links` 与 `survey_submissions` 表已在 migration 0001 建立，但目前 Worker 尚无公开链接读取与问卷提交业务路由；数据库表存在不代表功能已经完成。


## 阶段 1：云端基础与安全

- 平台：Cloudflare Workers + D1；原始上传素材使用 Tigris 私有对象存储。
- D1 保存档案元数据、答卷、权限、任务和版本；Tigris 私有 Bucket 保存原始上传文件。
- 管理员身份由 Cloudflare Access 提供，Worker 只信任 ctx.access.getIdentity() 返回的运行时身份。
- Worker-level Access 应用与 Owner-only 策略已配置，且部署复核仍关联当前 Worker。
- 应用层使用 ADMIN_OWNER_EMAIL 和 ADMIN_EMAIL_ALLOWLIST 做精确邮箱匹配；首个 Owner 只在首次认证管理员请求时 bootstrap。
- 未配置 Owner 和邮箱白名单时，管理 API 默认关闭。
- 独立应用密码 / 应用层 MFA 尚未实现；正式公开入口前仍须完成安全验收。
- AI 与 Tigris 密钥只保存在 Worker Secrets，不进入浏览器、仓库或日志。
- 管理写接口有严格 Origin 校验、8 KB JSON 请求体限制、每管理员每小时 40 次写入限额和审计记录。
- 开发与生产资源隔离；没有用户明确确认，不绑定正式域名、不触碰 DNS 或现有 Worker 路由。

## 阶段 2：管理员档案工作台与「采集室」

### 已实现并部署到开发 Worker

- 管理页面由当前 Worker 提供：/admin、/admin/styles.css、/admin/app.js；未修改原有 public/index.html。
- 页面及每个静态资源请求都执行 Cloudflare Access 与应用层 Owner 白名单校验。
- 页面使用严格同源 CSP、no-store、noindex，不加载第三方脚本，不使用档案数据拼接 innerHTML。
- 手机端支持人物档案列表、搜索、新建、查看详情、编辑名称/备注、软归档和恢复。
- 人物详情展示关联人格档案、证据数与待核验数。
- 证据只读面板支持来源类型、发言人、片段预览、发生时间、核验状态和修订次数；支持关键词、核验状态筛选和游标分页。
- 证据列表每页默认 50 条，最大 100 条；只返回截断后的 excerpt 预览，不返回完整上下文或 provenance JSON。
- 查询排除已删除证据；分页使用 created_at + id 作为稳定的降序游标。
- 点击证据可打开只读详情窗口，查看完整 excerpt、上下文、provenance 来源信息，以及最近最多 50 条历史 revision 快照。
- 详情 API 使用人物 ID + 证据 ID 双重过滤，避免跨人物读取；已删除证据不返回。
- 证据 UI 当前只读，不允许直接覆盖原始证据或历史快照。
- 搜索请求有递增 request ID，旧请求晚返回时不会覆盖新结果；证据搜索框 Enter 不会触发人物资料表单提交。
- 管理 API 支持档案 CRUD（软归档/恢复）、按人物读取证据列表与证据详情/修订历史、登记导入清单和查询导入任务；档案/证据/导入登记写入 append-only audit_log。
- CI：commit f51df474ae977ae40cf6c411ed1994d2b5d7b901，run 52001394730 成功；npm test 与独立 HTML build 均成功。
- 当前 Cloudflare 生效 Worker Version ID：cb349883-dacc-4446-afef-8a17e6ba3b3e；Deployment ID：caa872fc-f37f-4850-8b4c-ab54ac3b2565，流量比例 100%。
- 部署时保留了原 D1 与 8 个 Secret 绑定；兼容日期、10% 日志/追踪采样和查询字符串脱敏保持不变。
- Worker-level Access 与 Owner-only 策略未变；workers.dev、Preview、Custom Domain、Routes 与 DNS 均关闭，当前没有对外可访问入口。

### 真实验收边界与下一步

- 已在真实 D1 上只读验证迁移记录、核心表结构，以及人物/人格/证据查询，包括证据列表筛选/分页、证据详情和 revision 查询。
- 详情与 revision 查询使用不存在的探测 ID，均为零行写入；没有访问任何个人证据内容。
- 当前真实 D1 中 people、profiles、evidence、audit_log、admin_users 计数均为 0；本轮没有写入或修改真实数据。
- 真实 D1 CRUD/审计端到端、浏览器 UI 和 Access 登录流程尚未完成；没有公开入口是因为 workers.dev、Preview、Routes、Custom Domain 和 DNS 均保持关闭。
- 如需浏览器联调，先获得明确授权，再使用受 Access Owner-only 策略保护的入口；不为测试擅自开启 workers.dev、Preview 或 DNS。
- 追加式人工校正与核验状态工作流已实现并部署：内容修正必须设为 corrected；单独改变核验状态同样创建新 revision。
- 操作理由必填；source_type 和 provenance 不可修改。首次校正会在缺少旧历史时补录原始 revision 1，再创建新 revision。
- 更新、revision 追加与审计记录在一个 D1 batch 中执行，并以 current_revision_number 做乐观并发控制；旧 revision 与审计记录受 append-only 触发器保护。
- 真实 D1 EXPLAIN 已验证四类校正事务 SQL 可解析，但尚未对真实 D1 执行写入。真实业务表当前仍为空。
- 导入清单与任务登记 API 已实现并部署；D1 migration 0003 已应用。Tigris 上传代理与 SHA-256 校验接口也已实现并部署，CI 72/72 通过。下一步实现可恢复的后台任务消费（领取、租约、重试/退避、失败终态、取消），再做 TXT/JSON/Markdown 解析与证据拆分，之后接 OCR 和发言人映射。

### 阶段 2.5：导入清单登记（已实现并部署）

- 新增 D1 migration 0003（已在 persona-mirror-dev 执行并登记 checksum），包括导入任务幂等指纹、重试/租约字段、文件 manifest、append-only job events。
- 新增 POST/GET /api/admin/people/:personId/imports；要求 Cloudflare Access/Owner-only，写请求严格 Origin。
- 通过 SHA-256 做同一人物的文件内容去重；同一 idempotency key + 同一请求指纹返回原任务，不重复创建；复用 key 但内容不同返回 409。
- 文件限制：最多 10 个/任务，单文件 50 MiB，合计 100 MiB；按 source kind 限定 MIME，校验文件名、大小、SHA-256 和对象键格式。
- 此阶段只登记元数据，状态为 queued / pending_upload，明确 uploadEnabled=false；没有接受文件字节，也没有开放外部上传接口。
- 真实 D1 已验证 migration 和 SQL 解析；未插入任何真实任务/文件数据。CI 66/66 通过，独立 HTML build 通过。
- 下一步上传阶段：实现短时签名上传授权（仅精确 object key / 方法 / MIME / 短时有效）、上传完成回调；由 Worker 对存储对象实际 HEAD/GET 验证字节数、Content-Type 与 SHA-256，验证成功后才转为 uploaded；失败对象要有清理策略。
- 上传完成后建立 job lease/claim、心跳/租约超时、尝试次数上限、退避重试、失败终态和取消；再做 TXT/JSON/Markdown 提取与证据切分，不立即混入 OCR。
- 任何真实 Tigris PUT/GET/DELETE 测试仅使用临时虚拟文件并立即清理，不上传真实人物素材。

### 阶段 2.6：流式上传与对象完整性校验（代码已部署，真实网络验收待做）

- 新增 POST /api/admin/people/:personId/imports/:fileId/upload，仅接受同源 POST，要求准确 Content-Length、MIME 与预登记清单一致。
- Worker 不向浏览器暴露预签名 URL；以请求流将文件转发到 Tigris，避免浏览器跨域配置与直接接触存储凭据。
- Tigris SigV4 使用虚拟主机式地址 bucket.t3.storage.dev；PUT 将 Content-Type、x-amz-checksum-sha256 与 x-amz-meta-sha256 纳入签名，Tigris 校验实际字节 SHA-256。
- 上传后执行短时签名 HEAD，核验对象字节数、Content-Type、SHA-256 元数据；若返回对象 checksum header，也必须匹配。
- 验证通过后通过 D1 batch 更新文件状态、创建 storage_objects 记录、追加 upload_completed 事件及 audit_log；失败会标记 failed 并追加失败事件，可重试。
- 并发上传完成时重新读取 manifest 状态，避免晚到的重试删除先到请求已经确认的对象。
- 模拟 S3 测试覆盖签名、流式 PUT/HEAD、checksum 拒绝与清理；Worker 测试覆盖上传成功、重复请求、跨源/大小/MIME/缺少 Content-Length 拒绝。
- CI：commit dd338f435bb32259cc54765c2119c72cab2ef62e，72/72 通过，独立 HTML build 通过。
- 真实 D1 上 11 条新增上传流程 SQL EXPLAIN 成功，全部 changed_db=false / rows_written=0。业务数据仍为空。
- 尚未执行真实 Tigris PUT/HEAD/DELETE 请求；不开放 workers.dev、Preview 或公网 Route，直到获得单独授权并完成登录联调。
- 导入 UI 与文件级状态恢复已在阶段 2.7 实现；任务租约/claim/retry/recovery 已在阶段 2.8 实现。部署及 Access 浏览器端到端验证需单独记录，不把 CI 模拟测试当作真实上传验证。

### 阶段 2.7：采集室文件导入界面与断点恢复（已部署到开发 Worker，浏览器验收待完成）

- 人物详情增加资料导入区，支持聊天文本、聊天图片、音频、问卷 JSON 与其他文件分类。
- 前端执行文件类型和大小检查：每任务 1–10 个文件、单文件 1–50 MiB、合计不超过 100 MiB；MIME 不明确时按允许的文件扩展名推断，不符合白名单则拒绝。
- 浏览器逐文件计算 SHA-256，再提交 manifest；文件体通过同源 XHR 发给 Worker，显示每个文件的上传进度。上传请求不直接暴露 Tigris 凭据或预签名 URL。
- 导入记录同时显示任务摘要与文件级 manifest。刷新后重新选择相同文件，按 SHA-256 匹配既有 fileId：uploaded 自动跳过，pending_upload / failed 复用旧记录重试，不重复创建任务。
- 文件名、错误信息和其他数据均通过 DOM textContent 写入，不使用 innerHTML；界面包含移动端布局。
- CI：commit f51df474ae977ae40cf6c411ed1994d2b5d7b901，run 52001394730 成功；npm test 与独立 HTML build 均成功。
- 已部署到 persona-mirror-dev-api：Version Number 16，Version ID 816c403c-2498-4947-bb5b-5c6fd8da07c7，Deployment ID 8f6b92c1-4944-4270-a2c8-7316b899d44c，100% 流量。新版本保留原 D1 与 8 个 Secret binding 名称，observability/logging 与 compatibility date/usage model 未变；没有读取 Secret 值。workers.dev、Preview、Route、Custom Domain 与 DNS 均保持关闭。
- 尚未通过 Access 受保护的浏览器入口做 UI E2E；尤其需验证浏览器 XHR 是否自动提供后端强制要求的 Content-Length，并验证文件上传进度/失败恢复体验。部署并不等于实际文件上传验收。
- CI：commit 48ff71b8a6fd17805cd6d8407dfe1930ea1e28ea，run 52001653873 成功；npm test 与独立 HTML build 均通过。\n- 尚未连接真实 Tigris 执行 PUT/HEAD/DELETE；不上传个人聊天或人物素材进行测试。

### 阶段 2.8：导入任务租约、领取与失败恢复（已实现并部署；后续由阶段 2.9 接入自动处理）

- 新增并应用 D1 migration 0004：给 ingestion_jobs 增加 lease_token，并建立 token 唯一索引、running 过期租约扫描索引。0003 不修改。
- POST /api/admin/imports/claim 在严格同源、Cloudflare Access/Owner-only 保护下领取最早可执行的 import 任务；仅当该人物全部活动 manifest 文件均已 uploaded 才可领取。
- 领取通过 D1 条件 UPDATE 防止并发重复领取，attempts 加一，生成随机 leaseToken，初始租约 10 分钟；仅向管理员返回当前租约 token 和该任务文件清单。
- POST /api/admin/people/:personId/imports/:jobId/heartbeat 需要有效且未过期 leaseToken 才能续租；complete / fail 需要相同 token、running 状态和未过期租约，使用 CAS 防止旧消费者写回。
- fail 可指定安全 errorCode 与是否可重试；可重试任务按 30s、60s、120s…指数退避，封顶 30 分钟，达到 max_attempts 或明确不可重试则进入 failed。
- 管理员可取消 queued/running 任务；取消会清除 leaseToken，使迟到的消费者无法完成或覆盖状态。failed 任务可手动 retry，重置当前尝试周期并追加事件/审计。
- Cloudflare scheduled() 每 5 分钟运行一次，只回收 lease_expires_at 已过期的 running 任务；仍有尝试次数则排队重试，否则标记 failed。Cron 表达式为 `*/5 * * * *`（UTC）。
- ingestion_job_events 追加 created/processing_started/processing_succeeded/retry_scheduled/processing_failed/cancelled 等状态事件；对应的管理操作写入 audit_log。日志不保存租约 token。
- CI：commit 313d18ee815678f796f818e0ca42e75ab859d5e9，run 52002982929 成功；覆盖租约辅助函数、claim/heartbeat/complete/fail/retry/recovery 和独立 HTML build。
- Worker 已部署到 persona-mirror-dev-api：Version 17，Version ID 8b684133-6afd-4777-997d-5d34ce38d777，Deployment ID a898ca86-9004-4693-84d8-d9218ccebd87，流量 100%。原 D1 与 8 个 Secret binding 保持；observability/compatibility date/usage model 未变。
- 真实 D1 对 claim、过期回收、heartbeat、complete、fail、cancel、manual retry 的 9 条核心 SELECT/UPDATE 语句使用 EXPLAIN 验证成功，均 rows_written=0。migration ledger 已登记 0004；people、ingestion_jobs、ingestion_file_manifest、ingestion_job_events、storage_objects、audit_log 当前均为 0 行。
- 阶段 2.8 的原始实现只负责租约回收；自动内容处理在阶段 2.9 接入。TXT/Markdown/JSON 与证据切分已由阶段 2.9 完成；OCR、音频转写和真实 Tigris 网络验收仍未完成。

### 阶段 2.9：文本提取与证据入库（已实现并部署；真实存储验收待完成）

- 新增 src/ingestion/extract.mjs：支持 TXT、Markdown、常见聊天导出 JSON（messages 数组与 mapping 对象）及问卷 JSON；识别明确提供的 speaker/role 和时间戳，不把任意 JSON 元数据当成聊天证据。
- 文本按段落切成最多 4,000 字符的 excerpt，附近 context 最多 6,000 字符；TXT/Markdown 保留规范化原文的行号/字符范围；JSON 保留记录索引，不伪造原始偏移。
- 新增 src/ingestion/processor.mjs：对 Tigris 对象执行签名 GET，解析前重新验证字节数、SHA-256、Content-Type 和 UTF-8；使用确定性证据 ID 支持安全重试。
- 证据、初始 revision 1、任务完成状态、任务事件与操作审计日志在同一个 D1 batch 内提交，并以当前 leaseToken 与有效期限制所有写入；失败按原有指数退避规则重新排队或进入 failed。
- 首版限制：文本单文件 2 MiB、单任务 8 MiB、最多 150 条证据；上传 UI 明确提示这一点。截图/音频/PDF/ZIP 等暂不进行 OCR、转写或解析；混合任务含不支持文件时整体失败，不会写入部分证据。
- scheduled() 每 5 分钟先恢复过期租约，再最多处理 1 个已上传任务；复用 D1 ingestion_jobs，不创建 Cloudflare Queues 等额外队列资源。
- CI：commit 81f18e3f3aba9c07a79f67fec1de0885d4520dff，run 52005919519 成功；全部测试和独立 HTML 构建通过。
- 真实 D1 上 8 条新增 SQL EXPLAIN 成功，均 rows_written=0 / changed_db=false；所有业务表仍 0 行。真实 Tigris GET 和真实 Cron 处理尚未验收。
- Worker Version 19：ID d7b5cb6d-3193-4b9e-b42d-62e7db33db4a；Deployment ID 6f0b356b-d9c6-4d8c-ae5b-2df573f91d11，100% 流量。D1/8 个 Secret binding、observability、兼容日期、usage model 保持；workers.dev/Preview 仍关闭。

### 阶段 2.10：原始资料删除与留存管理（已实现并部署）

- 新增 D1 migration 0005，追踪删除状态、尝试次数、下次清理时间和安全错误码；新增 append-only ingestion_file_events 记录文件删除生命周期。
- Owner-only API 对单个文件登记删除请求，严格同源与写入限额保护；软删除 manifest 后清理 Tigris 原始对象，成功后 tombstone 状态改为 deleted。
- 删除失败会进入 pending，由每 5 分钟 scheduled() 最多回收 25 个待清理文件，指数退避从 30 秒起步、封顶 30 分钟。404 作为对象已不存在处理。
- queued 任务最后一个活动文件被删除后自动取消；running 任务拒绝删除。删除并发上传时，上传完成 SQL 也会检查 deletion_status，避免对象被删除后重新写成 uploaded。
- UI 为每个活动文件增加删除操作，显示清理待完成状态和已删除历史。此操作仅清理原始文件对象，不删除已形成的证据内容或 revision 历史。
- CI：删除逻辑 commit 693e92a44514199902fc7f9d62647e4d60467fdc / run 52007232327 成功；状态 UI 收尾 commit 438a63acca06060ed47c761fad379197885e9461 / run 52007639476 成功；全部测试与独立 HTML build 通过。
- 真实 D1 migration 0005 已应用并记录 checksum；10 条新增 SQL EXPLAIN 全部 rows_written=0。真实 Tigris DELETE 与浏览器 Access E2E 尚未执行。
- Worker Version 21：ID 5266d330-49c1-4d6f-9adc-bf53084b4b4d；Deployment ID 0c69d409-82f1-4564-a99f-1d34dcd9ec81，100% 流量。导入任务状态、删除重试提示已修正；原 D1、8 个 Secret binding、Cron、Access 与关闭中的 workers.dev/Preview 设置保持不变。

### 阶段 2.11：人物资料彻底清理（主体代码已实现，真实环境验收待完成）

用户已选择 A 政策：人物本人提出要求时，删除其在项目活动主系统中的全部关联资料及相关审计记录；完成后只保留不可关联到个人的全局汇总计数。

**已在 `feature/cloud-foundation` 实现并通过隔离测试：**
- 新增 migration 0006：人物 active/pending 状态、写入冻结触发器、受控 append-only 历史/审计删除例外、仅含全局计数的汇总表，以及上传操作租约表。
- Worker Owner-only 冻结入口：要求同源与 `ERASE_PERSON_DATA` 明确确认；冻结后撤销分享链接并取消排队/运行中的导入任务。
- 写入口和 Cron 路径检查 pending；上传操作租约防止清理扫描与在途上传竞争。
- Tigris 模块实现人物前缀对象列表、Snapshot 版本 / delete marker 处理、Soft Delete 独立枚举与 purge、分批 Cron 续跑；Fork、权限拒绝、不完整响应和异常状态 fail closed。
- 最新人工审查修复了列表 XML 的 fail-open 风险：普通对象与版本列表都必须有正确根节点、明确的 `IsTruncated` 值；截断页必须带分页 marker。HTTP 200 但缺字段的响应会停止清理，不会把它当作空目录。
- D1 清理在 Tigris 对象视图全部处理完成后，使用一个 batch 事务按依赖顺序清除人物关联数据；提交前核对所有登记 object key 是否属于该人物前缀，不匹配就暂停并保留 pending。
- Owner 管理 UI 已加入清理范围提示、二次确认与输入确认短语、pending 状态、编辑/导入/证据操作冻结，以及手动状态刷新。
- 运行时代码验证基准 commit `5dd1f81cc0f60eb0f2b8faabf64c4669f7d12310` 的 Actions run `52036581886` completed / success；121/121 tests pass，独立 HTML build success。管理 UI 检查为静态脚本断言/语法解析/HTML/CSS 结构检查，不是浏览器 E2E。

**仍未完成 / 不可对真实人物宣称已可用：**
- 真实 D1 仍只应用 migrations 0001–0005；0006 仅在开发分支，尚未 apply。
- Cloudflare Worker 仍是 Version 21；新清理代码和管理 UI 尚未 deploy。
- Tigris Bucket 的 Snapshot、Soft Delete、Fork、Object Lock / Legal Hold 实际配置未知；尚未发起真实 Tigris 网络请求或临时对象验收。
- 没有真实人物对象或 D1 资料被删除。
- D1 Time Travel / 备份恢复、Cloudflare Logs、ATiLink / AI 服务商留存和设备本地副本仍需核实；恢复策略不得复活已清理资料。
- 当前 UI 不持久化逐人失败详情；长期 pending 时只能显示未完成。匿名化故障诊断设计稿已建立（`docs/PERSON_ERASURE_DIAGNOSTICS.md`），但全局计数表、更新逻辑、只读 API 与管理 UI 尚未实现。
- 真实 Tigris 临时对象验收手册已建立（`docs/TIGRIS_TEMPORARY_OBJECT_VALIDATION.md`），当前仅是步骤与停止条件，没有发起真实请求。
- 真实环境迁移、部署或临时对象验证必须单独向用户说明影响并取得明确授权。正式域名 `fishe.qzz.io`、DNS、Worker Route、Custom Domain、workers.dev / Preview 继续保持未改动。

详细实现状态与政策边界见 `docs/PERSON_DATA_ERASURE.md`、`docs/DEV_STATUS.md` 和 `docs/SESSION_HANDOFF.md`。
## AI 岗位调度（后续扩展，不阻塞分享问卷 MVP）

初始岗位：
1. 图片识别 / OCR 复核
2. 聊天记录分批分析
3. 人格证据汇总
4. 最终人格生成
5. 结果复核 / 事实一致性检查

- 配置模型时记录供应商、模型 ID、能力声明、上下文窗口、输入/输出价格、视觉支持和可用状态。
- 系统先按岗位硬性能力门槛筛选，再按质量/均衡/成本策略评分；管理员可手动覆盖岗位。
- 没有合格模型时明确报错，不静默降级。
- 自动推荐只提供可解释建议；未经实测的模型标记为估算，不宣称质量保证。
- 当前 role-router 仅为独立模块，尚未接入真实生成流水线。

## AI 服务商与分享问卷的长期完整数据流

- 答题者只填写问卷，不选择 AI 服务商、模型、Base URL 或 API Key。
- 网站由唯一 Owner（用户本人）运营；Owner 在同一管理后台维护服务商连接、密钥、模型目录、预算/限额和项目默认策略。
- Owner 创建人物/分享链接时，可以使用项目默认策略或指定单链接策略 / 已启用模型覆盖；无需“分享者”独立角色、管理员申请或第二层审批。朋友仅作为答题者。
- 后台按 AI 岗位自动调度：图片 OCR、聊天分析、证据汇总、最终人格生成、结果复核。先过能力和上下文硬门槛，再按质量/均衡/成本策略评分；没有合格模型时明确停止，不静默降级。
- 凭据只在服务端保存；管理界面不得回显完整密钥，前端/分享链接/D1 明文字段/日志/Git 不得出现明文 Key。
- 管理员可编辑供应商目录，需设计服务端加密存储、密钥轮换和撤销；当前 `src/ai/role-router.mjs` 只有独立路由逻辑，还没有供应商管理、凭据存储或真实执行接入。
- 详细目标设计：`docs/AI_PROVIDER_AND_ROLE_ROUTING.md`。
- 当前独立 SOULPRINT 的客户端 AI 配置仍可用于单机模式；不要将该旧路径套用到未来分享链接问卷。
- MVP 阶段只需一个服务端默认模型配置和基本费用/请求限制；复杂岗位路由、供应商目录与单链接策略覆盖属于后续增强，不能反过来阻塞公开问卷。

## 阶段 3：公开分享与问卷提交（高优先级）

这是 Cloudflare 网站版的核心使用流程，必须优先完成，而不是等 OCR、多模型岗位调度等扩展全部就绪后再做。

### 3.1 Owner 分享链接管理

- 已在开发分支实现 Owner-only 创建、列表、撤销 API 与人物详情管理面板；只返回一次性链接路径，列表不返回 token 或 token hash。
- 新增 migration 0007，为每条链接记录原版问卷模式（quick / deep）；该 migration 仅在代码分支，尚未应用到真实 D1。
- 在人物详情中创建该人物专属分享链接，支持查看、撤销、设置有效期和最大提交次数。
- 复用 migration 0001 已有的 `share_links` 表；先核对字段与索引是否足够，确有缺口才追加 migration，不修改已应用的 0001–0005。
- 使用 256-bit 密码学安全随机 token；数据库只保存 SHA-256 token hash。原始 token 只在创建时返回给 Owner，不写日志、不进入审计详情或其他数据库字段。
- 不建立“分享者”角色；只有 Owner 管理链接，朋友仅是答题者。

### 3.2 公开问卷访问

- 增加不要求登录的公开页面/API，但每次访问都必须用 token hash 定位有效链接，并检查撤销、过期、提交次数和关联人物是否仍可用。
- 只返回问卷所需内容，不向参与者暴露 personId、Owner 备注、档案统计、证据、其他提交、内部任务或管理 API 数据。
- 原样复用现有 52 题速写版 / 204 题深描版题库、七章节、题目设计与原有答题视觉；公开答题模式只隐藏后台管理、AI 服务商/模型/API Key 设置和声音采样管理，不另做一套缩水问卷。
- 提交前明确说明答卷用途、处理方式和保存范围；不把答题者的同意藏在普通使用条款里。

### 3.3 答卷提交与 Owner 查看

- 服务端校验题目 ID、答案类型、选项合法性、长度、总请求大小和问卷版本；不能只相信浏览器校验。
- 提交必须原子检查剩余提交次数，防止多人/重复请求并发突破上限；重复点击应返回安全、明确的结果。
- 复用 migration 0001 的 `survey_submissions` 表保存答卷；只在必要时追加字段或索引。
- Owner 在人物详情中查看对应答卷，并能区分未处理/已处理状态（如需状态字段，再以最小 migration 增加）；参与者不能查看别人的答卷。
- 提交内容先归属正确人物，并作为正式生成输入保留原始结构化答案；后台上传的聊天记录经现有文本提取形成证据。Owner 查看/核验资料后，可触发一次统一生成：同一生成上下文同时包含问卷答案与聊天证据，产出一份最终 Skill。第一版不强制自动 OCR 或复杂多任务调度，但不能把聊天记录上传或综合分析从主流程中删掉。

### 3.4 结果生成与访问

- MVP 使用一个服务端默认 AI 提供商/模型配置；密钥只在 Worker Secrets 或经审查的安全服务端配置中，不发送到浏览器。
- 先实现 Owner 可触发的一条简单统一生成路径：同时读取问卷结构化答案与该人物已导入、已提取的聊天记录证据，生成同一份最终 Skill，完成基本结果展示和导出；失败时允许清楚地重试，不要求先建设多岗位调度平台。
- 公开结果访问与问卷提交分开授权。只有 Owner 选择发布、且链接权限明确允许时，参与者才能访问结果；默认先不公开结果。
- 不把多供应商管理、模型目录、质量/成本评分、复杂预算分析作为第一版上线前置条件。

### 首版暂不作为阻塞项的扩展

- 图片 OCR、PDF/ZIP 解析、音频转写、说话人映射。
- 多模型岗位路由、多个供应商的管理面板和单链接模型覆盖。
- 复杂任务队列、跨任务调度、细粒度运维统计和自动化灾难恢复。
- 复杂公开结果门户、参与者账号体系、二级管理员或分享者角色。

资料导入、证据修订、人物彻底删除等现有能力继续保留；实际会接收哪类原始素材，就必须先完成对应的存储、知情说明和删除验收。若首版只接收问卷文本，不因未启用 OCR/原始文件上传而阻塞发布。

## 剩余工作量估算（2026-12-27，按精简 MVP 重新排序）

目标调整为：**Owner 建档 → 创建分享链接 → 朋友填写并提交问卷 → Owner 查看答卷 → 使用一个默认模型生成结果 → 导出/按授权发布。**

### 首个可用版本的必要工作

1. **分享链接管理**：创建、复制、撤销、有效期、提交次数上限；token 高熵且数据库只存 hash。
2. **公开问卷模式**：复用现有 52/204 题库，移动端可用，不要求参与者登录或配置 AI。
3. **安全提交与 Owner 收件箱**：服务端完整校验、限流、防重复/并发超额、Owner 按人物查看答卷。
4. **最简结果生成**：使用一个默认服务端模型，由 Owner 触发生成；支持基本结果查看和导出。
5. **数据保护与验收**：问卷用途告知、跨人物隔离、撤销/过期/提交次数测试、人物彻底删除覆盖答卷、备份恢复边界说明。
6. **发布准备**：Access Owner 登录、手机端公开答题 E2E、AI 费用上限和真实服务端链路验证；正式域名仍单独确认。

这六项是围绕一个主流程拆分的里程碑，不再预先估算必须建设 20–30 个后台任务。实现时优先复用现有问卷、D1 表和 Worker，不为未出现的规模增加独立基础设施。

### 后续扩展，不阻塞文字问卷 MVP

- 已有聊天文本上传与 TXT / Markdown / JSON 自动提取不属于后续扩展，须随首版后台保留；后续扩展仅指聊天截图 OCR、PDF/ZIP 内容解析、音频转写与更复杂格式支持。
- 更复杂的自动证据归并、细粒度事实冲突标注和独立人格复核流程；首版统一 Skill 生成仍须综合使用问卷与已提取聊天证据。
- 多模型岗位路由、多个供应商、模型能力/价格目录和成本评分。
- 音频转写与声音采样管理（声音采样相关修改继续按用户此前要求暂缓）。
- 更复杂任务队列、批量处理、长期运维诊断和灾难恢复自动化。

这些能力只有在真实使用需要时才扩展；现有代码可以保留，但不要求全部启用后才开放分享问卷。

## 阶段 4：发布前验收

- 移动端体验与无障碍验收。
- 权限边界、安全测试、成本限额和备份恢复演练。
- Access 浏览器登录端到端验证与真实 D1 / Tigris 验证。
- 正式部署和域名绑定必须单独确认，不默认发布。

## 部署边界

- 所有提交仅发生在用户 Fork 的 feature/cloud-foundation 分支。
- 不向上游仓库提交，不自动创建 Pull Request。
- 开发环境与生产环境分离。
- 计划正式访问域名：fishe.qzz.io。当前 qzz.io 不在本 Cloudflare 账户的 Zones 中，暂不添加 DNS 记录或 Worker 路由。
- 将来绑定前，先确认 qzz.io 的 DNS 管理位置与现有记录；若需切换 Zone/Nameservers，先导出现有 DNS 记录并取得用户明确确认。
- 不擅自开启 workers.dev、Preview、自定义域名或任何公网路由。


## 最新产品边界补充（2026-12-27：原题库、聊天导入与统一 Skill）

本节是用户最新确认的产品要求；若本文较早段落的简化措辞与本节冲突，以本节为准。

1. **问卷不缩水**：分享答题使用原项目的题库与设计，保留 52 题速写版 / 204 题深描版、七章节、题序、题目内容、选项、控件类型和视觉语言。不得擅自重新设计精简版。
2. **后台聊天记录上传保留为核心能力**：Owner 仍在人物详情页上传聊天记录。已实现的上传、哈希校验、私有对象存储、任务状态、TXT / Markdown / JSON 提取继续保留。其他格式可以保留原始文件上传，但未实现的 OCR / 转写 / 解析必须明确标注为未接入。
3. **一个最终 Skill，两类输入**：问卷答案分析与聊天记录分析最终汇入同一份 Skill。问卷回答提供自我描述、选择倾向及情境反应；聊天记录提供真实表达、互动语境和语言指纹证据。统一生成时要区分证据来源、保留矛盾、避免仅凭少量聊天片段推断事实，并把引用/来源追溯留在内部证据清单中。
4. **不要求首版建设复杂 AI 中台**：首版可以使用一个服务端默认模型完成统一分析与生成；不得以多模型岗位调度为由拆分为两份互不相干的最终人格，也不得把聊天上传和综合生成降为可有可无的以后功能。
5. 现有声音采样室继续保持原状；本次产品范围调整不授权修改录音 UI、IndexedDB、声音 ZIP 或 ATiLink 声音包。


## 分享链接管理第一步实现记录（2026-12-27）

- 开发分支已加入 Owner-only 分享链接创建、列表和撤销接口，以及人物详情中的管理面板。
- 创建时可选原版速写版 / 深描版、有效期（1–365 天或不过期）和最大提交次数（1–100）；权限固定为 survey_only。
- Token 为 32 字节随机值；D1 仅存 SHA-256 哈希，原始 token 仅在创建响应里返回一次。列表只显示配置、次数和状态，不暴露 token/hash。
- 新增 migration 0007 的 survey_mode 列；不修改已应用的 migration 0001–0006。迁移尚未在真实 D1 执行。
- 公开 /s/:token 页面和答卷 API 尚未接入，因此管理界面会明确提示新链接暂不可发给参与者。
- 本记录只描述代码分支实现；须以本次 CI 为准，不代表已部署或真实 Cloudflare 联调。


## 公开问卷与提交闭环实现记录（2026-12-27）

- 公开页面 `/s/:token` 使用原版 `public/questions.js` 题库及 `public/styles.css` 设计资源，按原版深度规则提供速写版 / 深描版；不加载 AI 设置、声音采样、原结果生成或浏览器答卷持久化。
- `GET /api/share/:token` 只返回问卷模式和题库内容，不暴露人物 ID/姓名。
- `POST /api/share/:token` 验证 question ID、题型、选项、文本长度、多选上限和必答项；数据库条件式单条插入再次检查撤销、过期、人物状态及提交次数。
- Owner 人物详情增加「参与者答卷」列表，可按原题目标签查看提交内容。
- 新增行为仅在 Git 分支；真实 D1 尚未 apply 0006/0007，Worker 未部署，链接目前不是线上可访问资源。


## 统一 Skill 生成实现记录（2026-12-27）

- 复用原 `public/engine.js` 的人格系统提示词、答卷整理、模型请求适配与结果解析；扩展生成上下文以同时包含原版问卷和目标发言人的聊天证据，不再产生两份独立人格报告。
- 新增 `src/ai/persona-generator.mjs`，复用 `SOULPRINT_FORMAT / SOULPRINT_BASE_URL / SOULPRINT_MODEL / SOULPRINT_API_KEY / SOULPRINT_TIMEOUT_MS` 服务端配置名；默认 DeepSeek OpenAI 兼容接口与 `deepseek-chat`。API Key 只从 Worker Secret 读取，不写 D1/浏览器/日志。
- Worker Owner-only `GET/POST /api/admin/people/:id/generation`：状态返回最近问卷完成度、可用发言人及当前 Skill；生成需指定本人 speaker，并且只使用该 speaker 的 verified/corrected chat_text 证据。
- 生成前验证最新问卷达到原版引擎最低要求（quick 至少 24 题、deep 至少 60 题且必答姓名）；未核验/已排除证据不进入模型。问卷与证据按同一上下文合并发送，限制证据片段数量/长度并脱敏常见邮箱、手机号、身份号码与凭据格式。
- 结果写入现有人格档案及 append-only `persona_revisions`，保存完整/轻量提示词、语感样例、JSON 结果与内部证据来源清单；审计只记录 revision/提交 ID、证据数量、模型标识及风格，不保存原文或 prompt。
- Owner 人物详情新增生成面板，显示 AI 配置与输入完备度，生成前二次确认，支持查看完整与轻量提示词、复制和导出 Markdown。
- 本次不新增 migration；代码仍仅在 `feature/cloud-foundation`，真实 Worker/D1 未变，未读取或设置任何真实 Secret，未部署或开放公网。图片/OCR、音频转写仍不属于当前文本证据路径。


## 参与者 AI 处理知情同意补充（2026-12-27）

- 公开问卷介绍页明确说明：创建者可能将参与者答卷与其已核验聊天证据发送给后台配置的 AI 服务商，用于生成统一 Skill；不同服务商的数据处理和保留规则可能不同。
- 开始答题前的必选确认文案明确覆盖两项：向创建者提交问卷，以及同意创建者为 Skill 生成将问卷与核验后的聊天证据发送给后台 AI 服务商处理。未确认不能开始答题。
- 该改动仍为代码分支更新；未部署、未向真实参与者发送链接。


## AI 服务连接测试准备（2026-12-27）

- Owner-only `POST /api/admin/ai/test` 使用服务端现有 Worker Secret 和模型配置，调用原引擎的通用 OK 测试消息；不读取人物、问卷、聊天证据，也不写人格档案或人物审计。
- 成功响应只返回 provider/model 和是否收到响应，不返回原始模型输出或密钥；连接测试输出 token 上限为 16，并受管理员每小时 40 次写操作限额约束。
- Owner 生成面板增加「测试 AI 连接」按钮，显示连接成功/失败状态；未设置 `SOULPRINT_API_KEY` 时禁用。未设置真实 Secret，也未部署或测试真实服务商。


---

## 最新开发环境检查与发布准备结果（2026-12-27）

> 本节是截至本日期的最新真实环境记录；若前文较早时间点仍写着 migrations 0006/0007 未应用、Worker 未配置构建器或分享流程仅完成代码，则以前文为历史快照、本节为当前状态。此节不代表已向朋友开放服务。

### 已完成

- 真实 D1 `persona-mirror-dev`（UUID `a3f4a68f-6804-497a-8ae2-e62051468ced`）现已应用 migrations **0001–0007**。
- Migration 0006 的 SHA-256：`47e00bf17417b87814dbe23ace5f82e56389107f8323624597b7aa4d6b21d59a`；0007：`4659ba134e5f67d4a87080eeb638eaa5b531fe4e0b669a477fd6d97a2d331b24`。应用后已读回 `schema_migrations`、人物擦除字段/触发器、全局匿名诊断表、`share_links.survey_mode` 和默认值 `deep`。
- 应用迁移前取得 D1 Time Travel bookmark：`0000006e-00000000-0000514e-deba0315493bcea24fdf5a84d2c8d0e9`。迁移前人物、分享链接、答卷、导入文件清单、存储对象、导入任务和审计记录均为 0 条；本次没有改写或删除人物/答卷数据。
- 新增 `cloudflare.config.ts`，固定指向开发 Worker `persona-mirror-dev-api` 与上述 D1；Cron 保持每 5 分钟；日志/追踪开启；`workersDev=false`、`previewUrls=false`，不声明任何 HTTP Route 或 Custom Domain。
- 配置明确声明当前 Worker 已存在的 8 个 Secret binding 名称（管理员邮箱白名单/Owner 配置与 Tigris 存储设置）；不读取或写入这些 Secret 值。尚未配置的 `SOULPRINT_API_KEY` 不在配置中设为必需项，避免 AI 未接通时阻塞公开问卷代码部署。
- 根 `package.json` 固定 Node 最低版本 22.19.0、`cf@1.4.0`、`wrangler@4.177.0`；增加 `build:worker`。新增 `public/package.json` 的 CommonJS 范围，避免原始问卷/引擎/声音室 UMD 文件因根目录 ESM 设置而改变模块解释。声音采样文件本身未修改。
- CI 增加 Worker 构建和部署干跑：`npm run build:worker`、`npx cf deploy --prebuilt --dry-run`。

### 最新 CI 验证

- 开发分支 HEAD：`ea6fd26faead4b8e5493c4a8592ac05084363e48`。
- GitHub Actions run `52054878253` completed / success：**163/163 tests pass，0 failed，0 skipped**；独立 HTML 构建成功（270.1 KiB）；Cloudflare Worker 构建成功；Cloudflare deploy dry-run 成功。
- Dry-run 报告 Worker bundle 561.91 KiB（gzip 127.12 KiB），识别到 D1 binding `DB -> persona-mirror-dev`，并明确标记 dry-run/no traffic changes。该步骤没有上传版本、部署、创建流量切分或修改 URL。
- 旧 run `52054490363` 因缺少 Wrangler build tool 失败；随后添加固定 Wrangler 依赖并通过 `52054718129`，最新完整 dry-run 结果以 `52054878253` 为准。

### 尚未完成的发布门槛（不要误报）

1. **Worker 尚未部署。** Cloudflare 仍运行旧 Version 21（Version ID `5266d330-49c1-4d6f-9adc-bf53084b4b4d`）。dry-run 通过不代表新代码在线上。真实 deploy 会将 Worker 新版本部署为 100% 流量；尚未发生该动作。
2. **真实 AI Provider 尚未连接。** Worker 没有 `SOULPRINT_API_KEY`。用户需要自行在 Cloudflare Worker 的 Settings → Variables and Secrets 中新增 Secret，名称为 `SOULPRINT_API_KEY`；值不要发到聊天、Git 或 CI。完成后才可做真实连接探针和统一 Skill 生成验收。
3. **公开业务 E2E 尚未执行。** 当前 `workers.dev` 关闭、Preview 关闭、Worker Routes / Custom Domains 均为空；现有 Access 应用记录没有绑定 domain，不能宣称 Owner 登录入口已联调。公开问卷、答卷、Owner 后台、聊天导入与 Skill 生成还没有通过真实 HTTP 入口联验。
4. **Tigris 真实 Bucket 尚未验收。** Worker 里存在 Tigris 配置 Secret binding 名称，但没有读取值、没有请求 Tigris API，也没有合成对象上传/列举/下载/删除/Soft Delete purge。Bucket Snapshot、Fork、Soft Delete、Object Lock、Legal Hold/Retention 实际配置未知；不得自行改变设置。继续按 `docs/TIGRIS_TEMPORARY_OBJECT_VALIDATION.md` 的只读预检与随机测试前缀步骤执行。
5. **正式域名被账户归属阻塞。** 当前 Cloudflare 账户查询不到 `qzz.io` Zone；因此本账户不能直接将 `fishe.qzz.io` 绑定为 Worker Custom Domain。没有修改 DNS、Route、Custom Domain、workers.dev 或 Preview；需要先确认该域名目前由哪个账户/服务管理，并获得明确配置授权。

### 五步执行状态

- 第 1 步（可重复构建/发布配置）：已完成并通过 Worker build + deploy dry-run。
- 第 2 步（D1 / AI Secret / Worker 更新）：D1 0006、0007 已完成并校验；AI Secret 缺失、Worker 尚未 deploy，故仅部分完成。
- 第 3 步（真实业务联调）：因没有可访问且受 Access 保护的开发入口、AI Key 未配置，尚未执行。
- 第 4 步（Tigris 临时对象 / 擦除安全验收）：离线合成沙盒和 CI 已有；真实 Bucket 验收未执行。
- 第 5 步（正式域名）：`qzz.io` Zone 不在当前 Cloudflare 账户，未绑定，待域名管理位置确认。

后续必须先补齐 AI Secret、可控且受 Access 保护的开发访问入口和 Tigris 只读配置确认，再部署新 Worker 并执行真实问卷 / AI / 对象存储 E2E。正式域名保持最后一步。


## AI 密钥接入与 Cloudflare 当前版本核验（2026-12-27）

- Owner 已在 Cloudflare Dashboard 的 Worker Production 环境创建 `SOULPRINT_API_KEY` Secret。只读核验 Worker binding 清单确认其名称为 `SOULPRINT_API_KEY`、类型为 `secret_text`；没有读取或输出密钥值。
- Dashboard 创建了 Worker Version 22（`47368013-9569-4391-bce7-a597cc6f8288`），当前 Deployment `ff237e8a-0fdd-4895-b091-d308fcf005e0` 指向该版本 100% 流量。版本注释为 `Add secret: SOULPRINT_API_KEY`，属于添加 Secret 后的版本更新，不能视为 GitHub 开发分支代码发布。
- 现有 Cloudflare Access 应用 `Persona Mirror - Development Worker` 使用 Worker 级目标和 Owner-only allow policy。Worker 级 Access 覆盖整个 Worker 的请求；参与者公开问卷路径不能直接沿用此整站登录保护。
- Account workers.dev 子域已存在，但该 Worker 的 `workers.dev` 与 Preview URLs 均仍关闭；没有 HTTP 入口、Worker Route 或 Custom Domain。
- Secret binding 配置提交：`673b0e57b69b2dc30d0e4a1d5503a69fa66b56c6`，新增 `SOULPRINT_API_KEY: bindings.secret()` 声明，未提交密钥值。随后仅有三份交接文档同步提交。
- GitHub Actions run `52059098868` completed / success：163 项测试通过，独立 HTML、Worker build 和 `cf deploy --prebuilt --dry-run` 均通过；dry-run 561.91 KiB（gzip 127.12 KiB），明确 no traffic changes。
- 当前尚未部署该分支代码，尚未执行真实 AI OK 探针；也未启用 workers.dev/Preview、绑定域名、添加路由、改 DNS 或运行真实 Tigris 对象操作。

下一步先确定临时开发入口的 Access 路径策略：管理页面和 `/api/admin/*` 必须 Owner-only；公开参与者流量只允许精确开放 `/s/*`、`/api/share/*` 与 `/share/*`，不得对整个 Worker 设置匿名 bypass。策略验收通过后，才发布分支代码并运行不含人物资料的 AI OK 探针。正式域名仍保持最后一步。


### 临时 Owner-only 开发入口已启用（2026-12-27）

- 经用户明确同意，已启用 Worker `persona-mirror-dev-api` 的 `workers.dev` 子域：`https://persona-mirror-dev-api.1787931679.workers.dev`。
- Worker API 回读：`workers.dev.enabled=true`、`previews_enabled=false`。
- 再次读取现有 Access 应用：目标仍为该 Worker（Worker ID `73819e13c4784cc3a4c805835514c7da`），策略仍为 Owner-only allow，限定 Owner 邮箱；未新增 bypass、未更改策略。
- 此变更仅打开 Worker 的临时主机名，不代表分支新代码已部署。当前 100% 流量仍在 Dashboard 创建的 Version 22（`47368013-9569-4391-bce7-a597cc6f8288`）。
- 外部无登录 HTTP 探测未能由本次工具完成，不能宣称已实测登录跳转/拒绝结果。下一步应由 Owner 浏览器访问入口，完成 Access 登录和未认证拒绝验证；再评估是否部署已通过 CI 的开发分支代码。
- Preview、正式域名、DNS、Worker Routes 均未打开或修改。


### Owner 浏览器健康检查已通过（2026-12-27）

- Owner 在手机浏览器访问临时 workers.dev 的 `/healthz` 并成功收到 HTTP JSON 响应。
- 可见结果：`ok=true`、`database=connected`、`objectStorage.configured=true`、`provider=tigris`、`reason=null`、`adminApi=cloudflare_access_and_email_allowlist_required`。
- 这证明当前浏览器会话可以通过现有 Worker Access 到达健康检查路由，且当前活动版本可以连接 D1。
- `objectStorage.configured=true` 只代表 Worker 识别到 Tigris 配置，不证明真实 Bucket 连通性、对象 PUT/GET、版本枚举或删除/purge。
- 这张截图没有证明匿名无会话请求会被拒绝；该负向测试仍待做。当前活动代码仍是 Dashboard 产生的 Version 22，尚未部署 feature branch 新代码。

下一步：先取得部署 feature branch 新代码到开发 Worker 的单独确认；部署后用当前 Owner-only 临时入口测试健康检查与 `POST /api/admin/ai/test` 纯 OK 探针，再独立进行 Tigris 真实 Bucket 只读预检。公开分享路径的路径级 Access 设计仍需在向参与者开放前完成。


### 开发 Worker 部署授权与执行结果（2026-12-27）

- Owner 已明确授权将当前 `feature/cloud-foundation` 代码部署到开发 Worker `persona-mirror-dev-api`；授权范围不包括正式域名、DNS、Preview URLs 或公开参与者入口。
- 最新代码提交 `a9913d35a063aecbe27aee99ccb594d11f2c6c72` 对应 GitHub Actions run `52060073728` completed / success：163 项测试、独立 HTML build、Worker build、Cloudflare deploy dry-run 全部通过。已生成 1 天保留期的 `cloudflare-worker-build` 产物。
- 为保持 Owner 临时入口，开发配置已设 `workersDev: true`、`previewUrls: false`。线上 Worker 当前 D1 UUID、9 个 Secret binding（含 `SOULPRINT_API_KEY`）及 5 分钟 Cron 已只读核对。
- **本轮实际部署未完成。** 当前执行环境不能将本地 575,396-byte 预构建 Worker bundle 无损传入 Cloudflare multipart upload；Cloudflare connector 也不能读取本地容器文件。拼接校验发现传输内容不完整，因此没有发出上传请求。进一步只读检查发现账户中没有该 Worker 的 Cloudflare Builds 配置或触发器，无法直接触发 Git 集成构建。
- 因此开发 Worker 流量仍为 Dashboard 产生的 Version 22（`47368013-9569-4391-bce7-a597cc6f8288`），Deployment `ff237e8a-0fdd-4895-b091-d308fcf005e0`，100%。没有新 Version、没有流量切换、没有 AI 网络探针。
- 这不是缺少 Owner 授权，也不是 CI 失败；是当前工具会话的本地构建产物传输/部署执行能力阻塞。下一步须在有仓库工作目录的终端执行项目固定 Cloudflare CLI，或建立安全的 GitHub Actions 部署作业；Cloudflare API Key 不能发到聊天。

推荐的 Owner 本地仓库部署步骤（在确认已登录目标 Cloudflare 账户的仓库终端执行）：

```sh
git checkout feature/cloud-foundation
git pull --ff-only
npm ci
npm run build:worker
npx cf deploy --prebuilt
```

部署后先确认 Worker Version / Deployment 与绑定，再由 Owner 浏览器重测 `/healthz`，最后运行不含人物资料的 `POST /api/admin/ai/test` 纯 OK 探针。正式域名和参与者公开访问仍需单独验收。

## GitHub Actions 开发部署通道（2026-12-27）

- 新增 `scripts/deploy-cloudflare-worker.mjs`：从 `.cloudflare/output/v1` 读取 CI 已构建的 Worker 模块，上传 Cloudflare Worker Version，并在校验 D1 与 9 个 Secret binding 均保留后，才将开发 Worker 100% 流量切换到该版本。
- 该部署路径使用 Cloudflare Version Upload API 的 `keep_bindings: ["secret_text"]`，不读取、不复制、不上传现有 secret 值；仅在 metadata 中显式声明既有 D1 binding。脚本不会写入 D1、Tigris、Access、DNS、Routes 或 Custom Domains。
- 上传前后均核验 D1 UUID、预期 Secret 名称/类型、现有 Cron `*/5 * * * *`、workers.dev enabled、Preview URLs disabled。若任何前置校验失败，新版本不会切换到流量。
- GitHub Actions 将只在 push 到 `feature/cloud-foundation` 且部署相关源码/配置变化时执行部署步骤。Secret 只注入最后的部署步骤；PR、main 和其他分支不部署。
- Owner 需要在 Cloudflare 创建只授予该 Account 的 `Workers Scripts Write` API Token，并在 GitHub 仓库 Settings → Secrets and variables → Actions 中保存为 `CLOUDFLARE_API_TOKEN`。不要把 Token 或 DeepSeek API Key 粘贴到聊天，也不要提交到仓库。
- Token 未配置时，CI 和构建照常运行，部署步骤安全跳过。Owner 添加 Secret 后告知下一轮；再触发一次 feature branch 的部署相关提交即可开始部署。


## GitHub Actions 开发 Worker 自动部署就绪（2026-12-27）

- 当前开发分支 HEAD 已加入 `scripts/deploy-cloudflare-worker.mjs` 和 CI 专用部署步骤；仅 push 到 `feature/cloud-foundation` 且所有测试/构建/dry-run 通过后才部署。文档-only push 也会重部署相同代码；`main`、PR、其他分支不部署。
- 部署脚本从 CI 本地 Build Output 上传 Worker Version，使用 `keep_bindings: ["secret_text"]` 保留 9 个 Cloudflare Secret 的既有值，不读取、不上传密钥内容；只显式配置原 D1 UUID，并在切流前检查 9 个 Secret 名称/类型、D1、5 分钟 Cron、workers.dev on、Preview off。
- 100% 流量切换只在新 Version 的 D1/Secret bindings 验收通过之后发生。失败时不创建新流量 Deployment。
- 只需 Owner 创建 Cloudflare 自定义 API Token，权限仅 Account → Workers Scripts → Write，Account Resources 限定到本项目 Cloudflare Account；并在 GitHub 仓库 Actions Repository Secrets 添加 `CLOUDFLARE_API_TOKEN`。Token 绝不能发到聊天或提交到仓库。
- Token 尚未创建/保存；因此自动化当前只完成 CI 验证，未执行真实上传或部署。旧 Worker Version 22 仍保持 100% 流量。Owner 完成 GitHub Secret 配置并告知后，再触发一次新开发分支提交。
- 操作指南：`docs/GITHUB_ACTIONS_DEV_DEPLOY.md`。正式域名、DNS、Preview、Access policy 和参与者公共入口均保持未改动。


## 部署 Token 最小权限修订（2026-12-27）

- 最推荐的 Cloudflare Token 权限为 `Individual Workers Editor`，资源范围只包含 Worker `persona-mirror-dev-api`（Worker ID `73819e13c4784cc3a4c805835514c7da`），而不是整个账户的 Workers product scope。
- Cloudflare 当前 API 文档确认 Worker Version Upload 与 Deployment 创建接口接受 `Individual Workers Editor`；单 Worker scope 是自动部署的最小权限方向。
- 若 Dashboard 的 Token 创建器没有提供单 Worker 资源范围，Owner 应暂停并反馈页面截图；不要自行扩大为整个账户级权限。
- GitHub Actions Repository Secret 名称仍为 `CLOUDFLARE_API_TOKEN`。Token 不得发到聊天。
