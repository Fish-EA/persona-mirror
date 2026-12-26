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

### 阶段 2.11：人物资料彻底清理（政策已确认，技术设计中）

用户已选择 A 政策：人物本人提出要求时，删除其所有关联资料及相关审计记录；完成后只保留不可关联到个人的全局汇总计数。

- 归档人物不是删除；逐文件删除原始对象不是人物级彻底清理。
- 清理前冻结该人物全部新增写入入口、撤销分享链接、取消导入任务和失效租约。
- 枚举并清理 Tigris 中该人物前缀下的所有对象，包含 D1 清单中未记录的孤立对象；失败可恢复重试。
- D1 最终清理必须按外键依赖顺序在单个事务内删除分享/问卷、证据和修订、人格档案和修订、任务/文件事件、manifest、jobs、对象元数据、该人物关联审计、清理请求及人物主记录。
- append-only 保护默认保留；只允许在 Owner 授权、单一人物的有效 erasure request 期间删除该人物相关记录。
- 全局审计记录和其他人物记录不得被清理流程影响。
- 完成后只留无人物映射的全局计数，不留逐人回执或可反查映射。
- D1 Time Travel、Tigris 版本/备份、Cloudflare Logs/Traces 的保留边界必须查明；恢复旧备份不得重新带回已擦除资料。
- 详细设计：`docs/PERSON_DATA_ERASURE.md`。
- 第一轮只读盘点已完成：Worker 人物写入口与 scheduled 后台写入路径、D1 人物关联表、audit_log target_type 映射、Tigris object key 规则、浏览器本地 localStorage/sessionStorage/IndexedDB，以及 AI 服务商 / ATiLink 外部副本边界均已记录。
- 当前 Worker 尚未提供公开分享/问卷提交 API；`share_links` 与 `survey_submissions` 是已建表但尚未接入的预留结构。
- 当前 Tigris 代码只支持按 object key 删除，尚未支持按人物前缀枚举全部对象；需要先验证 ListObjectsV2 / 对象版本行为及孤立对象清理。
- 参与者设备上的问卷、生成结果、声音样本、下载 ZIP，以及 AI 服务商和 ATiLink 本地副本，不会因删除 D1/Tigris 自动消失；要分别设计参与者自助清理和外部副本说明。
- 下一步：核对 ATiLink 服务端实现与 AI 供应商保留/删除流程；查明 D1 Time Travel、Tigris 版本/备份及 Cloudflare Logs/Traces 保留；随后补全写入口冻结矩阵和 migration 0006 设计。
- Tigris 官方文档已确认 ListObjectsV2 / ListObjectVersions 能力；Soft Delete 若启用，普通 DELETE 仅产生可恢复版本（7–90 天，首次启用默认 7 天），永久 purge 必须使用版本 ID；Snapshot 中 live DELETE 不会清除快照副本；Object Lock / Legal Hold 可能阻止删除。
- 当前 Tigris Bucket 的 Soft Delete、retention window、Snapshot 类型、Object Lock / Legal Hold 实际配置未知。现有 Worker 的 `deletion_status='deleted'` 只代表常规 DELETE 成功/404，不代表永久 purge。
- Snapshot Bucket 的不带 versionId DELETE 只创建 delete marker，旧版本仍可能可读；按 versionId 删除才会从 Bucket 和所有快照中移除指定版本。若同时启用 Soft Delete，还需 purge 对应的 deleted version。官方提供 ListBuckets + `X-Tigris-Snapshot` 列举快照、ListObjectsV2 + `X-Tigris-Snapshot-Version` 检查快照内容。
- D1 Time Travel 官方说明为 Free 7 天 / Paid 30 天，账户计划未知；恢复旧时间点可能复活擦除前数据。无逐人墓碑前，需讨论不含 personId 的全局恢复水位，但它会限制可恢复的历史窗口。
- Worker Logs 目前持久化、10% 采样、query-string redaction 开启；官方最长保留 7 天。Invocation Logs 仍包含 path/headers，不含 body；query redaction 不能清除路径 ID。
- 当前仅政策确认和设计草案；尚未创建 migration 0006，尚未改代码、执行删除或部署。已应用 migrations 0001–0005 不得修改。

## AI 岗位调度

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

## AI 服务商与分享问卷的目标数据流

- 答题者只填写问卷，不选择 AI 服务商、模型、Base URL 或 API Key。
- 网站由唯一 Owner（用户本人）运营；Owner 在同一管理后台维护服务商连接、密钥、模型目录、预算/限额和项目默认策略。
- Owner 创建人物/分享链接时，可以使用项目默认策略或指定单链接策略 / 已启用模型覆盖；无需“分享者”独立角色、管理员申请或第二层审批。朋友仅作为答题者。
- 后台按 AI 岗位自动调度：图片 OCR、聊天分析、证据汇总、最终人格生成、结果复核。先过能力和上下文硬门槛，再按质量/均衡/成本策略评分；没有合格模型时明确停止，不静默降级。
- 凭据只在服务端保存；管理界面不得回显完整密钥，前端/分享链接/D1 明文字段/日志/Git 不得出现明文 Key。
- 管理员可编辑供应商目录，需设计服务端加密存储、密钥轮换和撤销；当前 `src/ai/role-router.mjs` 只有独立路由逻辑，还没有供应商管理、凭据存储或真实执行接入。
- 详细目标设计：`docs/AI_PROVIDER_AND_ROLE_ROUTING.md`。
- 当前独立 SOULPRINT 的客户端 AI 配置仍可用于单机模式；不要将该旧路径套用到未来分享链接问卷。

## 阶段 3：证据采集与人格生成

- 朋友分享链接、答卷提交及初始结果访问。
- 文本/图片/压缩包导入、OCR、发言人映射、去重、人工核验。
- 语言指纹与证据库、人工修正、版本比较及最终结果发布。
- 将 AI 岗位调度接入真实任务流水线，补上模型目录与供应商密钥的管理员管理。
- 建立原始上传素材的私有对象存储链路、短时授权和删除/保留策略。
- Tigris 尚未完成真实 PUT/GET/DELETE 测试，也没有上传个人素材。

## 剩余工作量估算（2026-12-27，里程碑口径）

这是针对「Cloudflare 网站版：Owner 管理 → 创建分享链接 → 朋友填写问卷 → 后台多模型处理 → 交付结果」的粗略估算，不是工期承诺。每一项还会拆成多个代码提交、测试和用户确认。

### 到文字问卷 MVP（可安全邀请朋友使用）

1. **收尾设计与基础核验**：Tigris Bucket 实际配置、D1 恢复策略、AI 服务商数据处理边界、Owner 单人权限模型定稿。
2. **人物级彻底清理基础**：新增 migration 0006、人物冻结状态、写入口/定时任务并发保护、受控 append-only 删除例外、失败恢复与隔离测试。
3. **Tigris 完整清理能力**：按人物前缀列举对象、版本/Soft Delete/Snapshot 检查与永久清理、与 D1 清单对账、使用无个人信息临时对象做真实网络验收。
4. **Owner AI 管理后台**：服务商连接与密钥安全存储、模型目录、能力/价格/预算、项目默认策略、单链接策略覆盖。
5. **分享链接管理**：Owner 创建/禁用链接、绑定人物、设定问卷范围/有效期/策略、随机不可猜 token 与访问限额。
6. **公开问卷与提交**：朋友只答题；提交校验、速率/滥用保护、重复提交控制、知情说明与隐私说明。
7. **真实 AI 多岗位流水线**：将 role-router 接入 D1 任务，分配模型处理问卷、证据汇总、人格生成和复核；预算、重试、超时与失败处理。
8. **结果交付和追溯**：结果访问授权、版本/修订、来源记录、导出、基本管理页。
9. **端到端验收与发布准备**：Owner/答题者权限、跨人物隔离、资料清理演练、恢复演练、真实 Tigris 与 AI 服务商验证、移动端与费用限制；最后再单独确认正式域名。

**粗略估计：约 9 个大里程碑，拆成约 20–30 个可独立验证的小任务 / 提交。** 前 1–3 项是数据保护底座，建议先完成，再接收朋友的真实资料。4–8 项是主要产品功能，9 是上线前验收。实际实现中可并行准备文档、测试和界面，但涉及不可逆删除/存储配置的步骤必须先确认。

### 完整功能扩展（不阻塞文字问卷 MVP）

- 图片 OCR / 截图文字识别与人工复核。
- PDF / ZIP 内容提取与安全扫描。
- 音频转写、说话人映射和声音样本管理。
- 更复杂的证据归并、事实冲突标注和人格复核。
- 成本分析、供应商降级策略、备份与灾难恢复自动化。

这些扩展大约再拆 4–6 个大里程碑，具体取决于支持的文件格式和质量要求。项目现有独立 SOULPRINT 已有问卷/生成人格功能，但不能将其等同于 Cloudflare 网站版的分享链接、Owner AI 管理和多岗位后端流水线。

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
