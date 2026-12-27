# 开发环境状态

更新时间：2026-12-27

## GitHub

- 仓库：Fish-EA/persona-mirror（用户自己的 Fork）。
- 开发分支：feature/cloud-foundation。
- 上游仓库只读；main 未修改；没有创建 PR 或合并。
- 最近一次运行时代码验证：commit `5dd1f81cc0f60eb0f2b8faabf64c4669f7d12310`，Actions run `52036581886` completed / success；`npm test` 121/121 pass、0 fail / 0 skipped，独立 HTML build 成功。
- 数据库结构通过编号迁移及 SHA-256 checksum 管理；已应用迁移不修改，后续只追加新迁移。

## Cloudflare 开发资源

- 账户：Fish。
- D1：persona-mirror-dev，区域 WNAM，UUID：a3f4a68f-6804-497a-8ae2-e62051468ced。
- 迁移 0001 已执行，checksum：sha256:24eafb21bb8efdbaa3db80b092662e3774296e52e363f078f7e718c5db982c4a。
- 迁移 0002 已执行，checksum：sha256:fcaa71929fb68a39865433495058b8ef1e8e1cf63ea8fe5bf6903c5d4c397a16。\n- 迁移 0003 已执行，checksum：sha256:5b538e966264db4c541bd2362d5d4a75a5b919e235407abe3c1f6eb341b67f8c。
- 迁移 0004 已执行，checksum：sha256:42dc74751d14e29eace53207e0091865dc64942e9a713ef085b51c5f4ba3fae2。
- 迁移 0005 已执行，checksum：sha256:2a54a20df790b987bfcae5e13554d22ccc975fef2b21c161b5dd08d49b2b8a5e。
- Worker：persona-mirror-dev-api。
- 当前生效 Worker Version ID：5266d330-49c1-4d6f-9adc-bf53084b4b4d（Version Number 21）。
- 当前 Deployment ID：0c69d409-82f1-4564-a99f-1d34dcd9ec81，流量比例 100%。21 号版本已接替旧版本成为当前生效版本。
- 当前部署模块：worker.mjs、auth/cloudflare-access.mjs、admin/assets.mjs、ingestion/manifest.mjs、ingestion/jobs.mjs、ingestion/extract.mjs、ingestion/processor.mjs、ingestion/deletions.mjs、storage/provider.mjs、storage/s3-presign.mjs、storage/object-operations.mjs。版本 21 还包含原始资料逐文件删除、待清理重试、文件级追加事件、定时清理，以及导入任务/文件状态与清理错误提示修正。
- 上传时使用 keep_bindings 保留 D1 与 secret_text；部署后核对 DB 仍绑定原开发 D1，8 个 Secret 名称均保留（2 个管理员、6 个 Tigris）。只核对 Secret 名称，不读取或回显密钥值。
- 兼容日期 2026-12-26、standard usage model，以及现有 Logs/Traces（10% sampling、query string redaction）保持不变。
- Cron Trigger：*/5 * * * *（UTC）。scheduled() 依次重试待清理原始文件、回收过期导入租约，再最多领取并处理 1 个已上传的可处理资料任务；复用 D1 记录，不是独立 Cloudflare Queues 服务。实际 Cron 执行尚未通过运行日志确认。
- workers.dev 与 Preview 子域名均关闭；当前没有 Custom Domain、Worker Route 或 DNS 入口，没有公开访问地址。

## Cloudflare Access 与管理员身份

- Zero Trust 组织登录域：little-dream-42d6.cloudflareaccess.com。
- Access 应用：Persona Mirror - Development Worker，ID：ff912356-f497-481d-abf5-b37218a48242，destination type 为 worker，指向当前 Worker。
- Access 策略：Persona Mirror - Owner Only，ID：bd5907d0-bfa6-4c6f-b027-1be2f7c10083；只允许用户指定的 Owner 邮箱，IdP 限定为 Cloudflare Account Members，会话时长 8 小时。
- Worker 使用 ctx.access.getIdentity() 获取平台验证身份，并与 ADMIN_OWNER_EMAIL / ADMIN_EMAIL_ALLOWLIST 做精确邮箱匹配。
- 首个 Owner 仅在首次通过 Access 的管理员请求时 bootstrap；真实 D1 当前 admin_users 记录数为 0，尚未发生浏览器端登录，因此 bootstrap 尚未触发。
- 当前方案依赖 Cloudflare Access + 应用层邮箱白名单；独立应用密码或应用层 MFA 尚未实现，正式公开入口前仍需完成安全验收。
- 所有管理写操作要求 Origin 与请求 URL 的 origin 完全一致；缺失或不匹配的 Origin 会被拒绝。若 Sec-Fetch-Site 存在，也必须为 same-origin。
- JSON 请求体限制为 8 KB；每个管理员每小时最多 40 次写操作；档案、证据更新和核验操作写入 append-only audit_log。

## 「采集室」管理界面与 API

- 管理页面由同一个受 Worker-level Access 保护的 Worker 提供：/admin、/admin/styles.css、/admin/app.js。
- 源码位于 src/admin/assets.mjs；未修改原有 public/index.html、问卷入口或独立 HTML 构建逻辑。
- 页面和 CSS/JS 静态资源请求均再次执行应用层管理员身份校验；使用严格同源 CSP、no-store、noindex，不加载第三方脚本。
- 人物工作台支持移动端列表、搜索、新建、详情、编辑名称/备注、软归档与恢复。
- 人物详情显示关联人格档案、证据条目数与待核验数。
- 证据列表支持关键词与核验状态筛选、游标分页；每条展示来源类型、发言人、片段预览、发生时间、核验状态与修订次数。
- 证据列表每页默认 50 条，最大 100 条；查询排除已删除项目，搜索范围为发言人、证据片段和上下文；列表 API 只返回截断后的 excerpt 预览，不返回完整 context_text 或 provenance_json。
- 证据详情 API：GET /api/admin/people/:personId/evidence/:evidenceId；返回限定于该人物的未删除证据、完整片段/上下文、来源信息以及最多 50 条历史修订快照，按 revision_number 降序。
- 证据详情对人物 ID 与证据 ID 双重限定，不能跨人物读取；已删除证据返回 404。
- 证据详情的“校正 / 核验”表单支持修改 speaker、excerpt、contextText、occurredAt 和 verificationState；source_type 与 provenance 不可修改。
- 每次操作必须填写 2–500 字符理由；JSON 请求仍受 8 KB 上限，文本字段各有长度上限。
- 修改内容或发生时间时，核验状态必须为 corrected；单独改变核验状态也会新增 revision。
- 状态流转：unreviewed → verified/corrected/rejected；verified → corrected/rejected/unreviewed；corrected → verified/rejected/unreviewed；rejected → unreviewed/corrected。
- 如果旧证据没有历史修订，首次修改会先补录原始 revision 1，再生成修改后的 revision 2；若 revision 记录不连续或与 current_revision_number 不一致，则拒绝修改。
- 证据当前字段更新、新 revision 与 audit_log 在单个 D1 batch 中处理，并通过 current_revision_number 乐观并发控制避免覆盖并发修改。
- evidence_revisions 与 audit_log 均由数据库 append-only 触发器保护；审计记录记录操作、revision、字段名、状态变更，不复制证据正文。
- UI 保存后刷新人物列表、待核验计数、证据列表和详情；同一时刻的不同 ISO 时间写法不会生成虚假 revision。
- UI 通过 DOM textContent 写入数据，不使用档案/证据数据构造 innerHTML；快速连续搜索的旧请求不会覆盖新结果。
- 证据搜索框的 Enter 不会触发人物编辑表单提交。
- 人物详情新增资料导入面板：按聊天文本、聊天图片、音频、问卷 JSON、其他文件分类；前端检查 MIME/扩展名、1–10 个文件、单文件 50 MiB 与单任务 100 MiB 上限。
- 浏览器逐文件计算 SHA-256，再登记 manifest；之后通过同源 XHR 上传，并显示单文件进度。文件名等数据均通过 DOM textContent 写入，不使用 innerHTML。
- 导入记录展示任务与文件状态；刷新后重新选择相同文件，会按 SHA-256 找回原文件记录，已上传文件跳过，pending_upload/failed 文件复用原 fileId 重试。
- 管理 API：GET /api/admin/me；GET/POST /api/admin/people；GET/PATCH /api/admin/people/:id；POST /api/admin/people/:id/archive；POST /api/admin/people/:id/restore；GET /api/admin/people/:id/evidence；GET /api/admin/people/:personId/evidence/:evidenceId；POST /api/admin/people/:personId/evidence/:evidenceId/revisions；GET/POST /api/admin/people/:personId/imports（GET 同时返回最近任务及文件级 manifest 状态）；POST /api/admin/people/:personId/imports/:fileId/upload；POST /api/admin/imports/claim；POST /api/admin/people/:personId/imports/:jobId/heartbeat、/complete、/fail、/cancel、/retry。
- 档案归档为软归档，不删除关联证据或人格历史；档案编辑只允许修改名称和备注。
- 最新 CI（run 52002982929）成功；新增租约/退避 helper 测试，以及任务领取、续租、完成、失败重试、租约过期恢复和跨源/令牌格式保护测试；独立 HTML build 通过。

## 真实 D1 验证边界

- 已用 Cloudflare D1 API 只读核对四条 migration ledger 记录、核心表结构，以及人物/人格/证据/导入 API 涉及的 SQL 查询。
- 档案列表、人格档案列表、证据核验汇总、证据列表/筛选/分页、证据详情和修订快照查询均在真实 D1 上成功执行；探测使用不存在的临时 ID，未读取个人资料。
- 证据详情和修订快照的只读查询均为 0 行写入，changed_db=false。
- 校正事务的 UPDATE evidence_items、baseline revision INSERT、新 revision INSERT、audit_log INSERT 四类 SQL 已在真实 D1 上使用 EXPLAIN 成功解析；每次均 changed_db=false、rows_written=0。未对真实 D1 执行写入事务。
- 当前 D1 聚合计数：people=0、persona_profiles=0、evidence_items=0、evidence_revisions=0、audit_log=0、admin_users=0、ingestion_jobs=0、ingestion_file_manifest=0、ingestion_job_events=0、storage_objects=0。
- 迁移 0003 与 0004 已应用；0004 只新增 lease_token 列及唯一索引、过期租约扫描索引。没有创建真实人物、导入任务、文件清单、证据、revision 或管理员业务记录。migration ledger 最新记录为 0004。
- 真实 D1 CRUD/审计端到端、浏览器 UI 交互和 Access 登录流程尚未完成，因为 workers.dev、Preview、Routes、Custom Domain 与 DNS 仍关闭，没有可访问的浏览器入口。
- 不为测试擅自开启 workers.dev、Preview 或 DNS；后续如需浏览器联调，应先取得明确授权并保持 Access Owner-only 保护。

## 导入清单与任务登记（已实现并部署；尚非真实文件上传）

- 已新增并应用 D1 migration 0003：扩展 ingestion_jobs 幂等指纹、最大尝试次数、可执行时间、运行租约/错误/取消时间字段；新增 ingestion_file_manifest 与 ingestion_job_events。
- 清单元数据与任务事件保留审计；文件清单身份字段不可原地修改，事件表禁止 UPDATE/DELETE，文件记录采用软删除。
- 管理 API：POST /api/admin/people/:personId/imports 创建导入登记；GET 同路径返回该人物最近导入任务及文件级 manifest（fileId、SHA-256、MIME、大小、上传状态），不返回对象存储密钥或 objectKey。
- 每个任务最多 10 个文件；单文件上限 50 MiB；单任务合计上限 100 MiB；MIME 类型按来源类型白名单校验；文件名拒绝路径分隔符和控制字符。
- 要求小写 SHA-256；同一请求内重复 hash 拒绝；同一人物已有活动 hash 返回 409；按人物 + 任务类型 + idempotencyKey 保证重复提交不重复建任务，并比较 request_sha256 防止同一 key 被用于不同清单。
- 新任务、文件清单、created 事件与审计日志在单个 D1 batch 中创建；新登记状态为 queued / pending_upload。API 明确返回 uploadEnabled=false。
- 导入清单 API 使用现有 Cloudflare Access、Owner 邮箱白名单、Origin 校验、8 KB JSON 限制和每管理员每小时 40 次写入限制。
- 前端资料导入 UI 已提交并部署到 Worker 16：按来源类型选择文件，前端 SHA-256，创建 manifest，同源逐文件 XHR 上传与进度显示；刷新后依 SHA-256 匹配文件 manifest，继续 pending_upload/failed 文件，跳过 uploaded 文件。
- 文件级 manifest GET 已补齐，任务列表按最近 25 个任务返回，文件记录最多 250 条，failed 也计入待上传统计。
- CI：commit 44c7adec4be36be3884fc69b446905e6f63a693e，66/66 通过；独立 HTML 构建通过。
- 真实 D1 已应用 0003 并核对 checksum、列、表、索引与触发器；导入相关业务表均为 0 行。清单创建与上传登记相关 SQL 使用 EXPLAIN 成功解析，全部 changed_db=false、rows_written=0；本轮再验证了 11 条上传流程 SELECT/UPDATE/INSERT SQL，全部 changed_db=false、rows_written=0。
- 已实现并部署 POST /api/admin/people/:personId/imports/:fileId/upload：受 Access/Owner-only 与严格 Origin 保护；Worker 流式转发请求体，不向浏览器暴露存储凭据或签名 URL；Content-Length 与清单大小必须一致，Content-Type 必须匹配。\n- PUT 签名包括 content-type、x-amz-checksum-sha256 与 x-amz-meta-sha256；Tigris 验证实际接收字节的 SHA-256；之后使用短时签名 HEAD 核验 Content-Length、Content-Type、SHA-256 元数据（若返回 checksum header 也要求一致）。\n- 成功后在 D1 batch 中把 manifest 标记 uploaded、建立 storage_objects 元数据、写 upload_completed 事件与审计记录；失败会标记 failed、写失败事件，允许重试。并发重试会重新读取 manifest 状态，避免后到请求删除已由先到请求确认的对象。\n- Tigris 使用虚拟主机式寻址 bucket.t3.storage.dev；PUT/HEAD/DELETE 签名有效期分别受限为最多 5 分钟或 2 分钟。对象体在 Worker 与 Tigris 之间以流方式转发；未在 Worker 内缓冲整份文件。\n- 单元测试使用模拟 S3 端点覆盖 PUT/HEAD/DELETE、校验失败和清理；CI 72/72 通过。\n- Worker 16 已部署，D1 与 8 个 Secret 名称、compatibility date、standard usage model、observability/logging 设置经 API 只读复核均保持原样；没有读取 Secret 值。部署不改变 Cloudflare Access 配置。\n- 尚未在真实 Tigris 上完成实际 PUT/HEAD/DELETE 网络验证；也没有真实文件、人物素材或测试对象上传。由于 workers.dev、Preview 和公开 Route 仍关闭，没有进行浏览器端到端上传；XHR 对 Content-Length 的实际浏览器行为也尚未通过受保护入口验收。\n- 已实现任务领取与租约状态机：只有同一人物的所有活动文件均已 uploaded 才能领取；领取时尝试次数加一并返回随机 leaseToken，租约 10 分钟；heartbeat 续租必须持有未过期 token；complete/fail 均通过 token + 状态 + 租约时间 CAS 保护。
- 处理失败可按 30 秒起步的指数退避（每次翻倍，封顶 30 分钟）重新排队，达到 max_attempts 或明确不可重试则进入 failed；管理员可取消 queued/running 作业、手动重试 failed 作业（重置当前尝试周期）。取消会清除 leaseToken，使旧消费者无法继续写入。
- 每 5 分钟的 Cron scheduled() 只回收过期租约：未达最大尝试次数则重新排队，达到上限则进入 failed；处理结果、重试、租约过期、取消均追加 ingestion_job_events 与 audit_log。
- 任务管理 API 受 Cloudflare Access/Owner-only 和同源 Origin 保护；claim 请求亦受管理员写入限额保护。
- 原始文件删除 API：POST /api/admin/people/:personId/imports/:fileId/delete；Owner-only、严格同源、管理员写入限额保护。删除先写 manifest tombstone 与 audit/file event，再调用 Tigris DELETE；成功后标记 deletion_status=deleted。若存储不可用或返回失败，保留 deletion_status=pending、退避重试时间与安全错误码。
- 定时任务每 5 分钟最多回收 25 个待清理原始文件，删除成功追加完成事件/审计；删除失败按 30 秒起步的指数退避重试，封顶 30 分钟。重复 DELETE 对象存储按幂等方式处理。
- 若某 queued 任务的所有原始文件均被删除，任务自动进入 cancelled；若任务正在 running，拒绝删除以避免与处理冲突。删除请求与正在上传的文件并发时，manifest deletion_status 会阻止上传成功入库，上传端随后清理可能残留的对象。
- 删除只针对 Tigris 原始文件；已提取的 evidence_items、evidence_revisions 和来源摘要不随原始文件删除。需要另行实现/操作证据清除或个人资料完整擦除。
- queued / pending_upload 不等于已处理；uploaded 也只表示原始对象已通过上传校验，不代表已生成证据。

## 文本资料提取与证据入库（阶段 2.9，已实现并部署）

- 后台处理器由现有 Worker 的 scheduled() 调用；每次定时执行先回收超时租约，再最多领取并处理 1 个可执行任务。使用现有 D1 任务表，不增加 Cloudflare Queues、Workflow 或其他队列服务。
- 当前自动提取范围：聊天文本 TXT、Markdown、聊天导出 JSON，以及问卷 JSON。聊天 JSON 支持常见 messages 数组与按 ID 保存的 mapping 结构；仅在源文件明确提供时保留 speaker/role 和有效时间戳。
- 聊天记录和问卷内容拆成不超过 4,000 字符的证据片段，附近上下文不超过 6,000 字符；保存来源文件名、fileId、SHA-256、提取器版本、记录/段落/分块序号等 provenance。TXT/Markdown 保存规范化原文的行号和字符范围；JSON 不伪造原文件偏移。
- 取回对象后，处理器在解析前重新核对字节数、SHA-256、Content-Type，并使用严格 UTF-8 解码。对象通过现有 Tigris S3 签名 GET 读取，不将 Tigris 凭据或签名 URL 暴露给浏览器。
- 证据写入、初始 evidence_revisions（revision 1）、任务 succeeded 状态、processing_succeeded 事件和操作审计日志在单个 D1 batch 中提交；证据与 revision ID 由文件 ID、SHA-256 和分块序号确定，重试不会重复创建同一份证据。
- 为控制首版资源占用，当前文本处理限制为单文件 2 MiB、单任务 8 MiB、每任务最多 150 条证据。上传层仍接受单文件 50 MiB / 单任务 100 MiB，因此超出文本处理上限的文件可能上传成功但处理失败；采集室界面已明确提示这一区别。
- 聊天截图、音频、PDF、ZIP 和其他格式尚未接入 OCR、转写或解析。此类任务会以暂不支持的错误进入 failed，原始上传对象仍留在存储中；同一任务混入暂不支持类型时，整项任务失败，不会先写入部分证据。
- CI：commit 81f18e3f3aba9c07a79f67fec1de0885d4520dff，run 52005919519 成功；覆盖文本切分、来源位置、ChatGPT mapping JSON、问卷 JSON、无效 JSON、MIME/SHA/大小校验、稳定证据 ID、D1 batch 持久化和指数退避；独立 HTML 构建通过。
- 真实 D1 对新增证据、revision、任务完成、事件、审计与失败重试的 8 条 SQL 使用 EXPLAIN 检查全部成功，rows_written=0、changed_db=false。真实 D1 中 people、profiles、evidence、revisions、imports、events、storage_objects、audit_log、admin_users 仍均为 0 行。
- Worker Version 19（ID：d7b5cb6d-3193-4b9e-b42d-62e7db33db4a）及 Deployment 6f0b356b-d9c6-4d8c-ae5b-2df573f91d11 已部署，100% 流量。D1 与 8 个 secret_text binding 名称、兼容日期、standard usage model 和 10% 日志/追踪采样保持不变；只核对绑定名称，不读取 Secret 值。
- Cron 仍为 */5 * * * *；workers.dev 与 Preview 子域名仍关闭。尚未通过真实 Tigris 网络 GET 或受 Access 保护的浏览器入口验证上传/处理；CI 模拟对象存储测试不等于真实存储联调，尚未观察到真实 Cron 处理任务。

## 原始资料删除与留存管理（阶段 2.10，已实现并部署）

- 新增并应用 D1 migration 0005：ingestion_file_manifest 增加 deletion_status（active/pending/deleted）、delete_attempts、delete_available_at、delete_error_code；新增 append-only ingestion_file_events 和 pending deletion 扫描索引。migration checksum 已登记。
- 管理 API：POST /api/admin/people/:personId/imports/:fileId/delete；要求 Cloudflare Access/Owner-only 与严格 Origin 校验，并受每管理员每小时 40 次写入限额约束。
- 删除请求先将文件 manifest 标记为软删除（upload_status=deleted、deleted_at 与 deletion_status=pending），保留来源元数据；随后尝试 Tigris DELETE。成功后把 deletion_status 置为 deleted 并更新 storage_objects.deleted_at。
- 对象存储删除暂时失败时，manifest 保持 pending，记录安全错误码与下一次重试时间；每 5 分钟 Cron 最多处理 25 个待清理文件，按 30 秒起步指数退避、封顶 30 分钟重试。重复删除 404 视为对象已不存在。
- 文件级事件和 audit_log 记录 delete_requested、delete_completed、delete_retry_scheduled；两个事件表均由数据库触发器保护为 append-only。
- 删除 queued 任务的最后一个活动文件时自动取消该任务；running 任务拒绝删除。删除请求与上传并发时，deletion_status 会阻止上传完成入库；上传端检测到状态改变后清理可能遗留的对象。
- 采集室导入记录显示已删除/清理中的文件，并为活动文件提供逐文件删除操作。界面明确提示：只删除原始对象，不删除已提取的证据片段和历史修订。
- CI：commit 693e92a44514199902fc7f9d62647e4d60467fdc，run 52007232327 成功；覆盖成功删除、删除失败的重试登记、跨源保护、运行任务保护及原有所有测试；独立 HTML 构建通过。
- 真实 D1 已应用并登记 migration 0005；10 条删除/重试核心 SELECT/UPDATE/INSERT SQL 均用 EXPLAIN 验证，rows_written=0、changed_db=false。people、ingestion_jobs、ingestion_file_manifest、ingestion_job_events、ingestion_file_events、storage_objects、evidence_items、evidence_revisions、audit_log、admin_users 当前均为 0 行。
- Worker Version 21（ID：5266d330-49c1-4d6f-9adc-bf53084b4b4d）及 Deployment 0c69d409-82f1-4564-a99f-1d34dcd9ec81 已部署，流量 100%。D1 与 8 个 secret_text binding、兼容日期、standard usage model、10% 日志/追踪采样保持不变。
- 导入任务状态显示已统一为后端真实状态 queued/running/succeeded/failed/cancelled，并能显示安全失败原因与原始文件清理重试提示。
- 尚未做真实 Tigris PUT/GET/DELETE 网络验收，也没有通过受 Access 保护的浏览器入口进行端到端测试；workers.dev 与 Preview 仍关闭。模拟 S3 测试不代表真实存储网络测试。

## AI 岗位调度

- src/ai/role-router.mjs 已提供五类岗位的能力门槛、上下文限制、质量/均衡/成本策略和手动覆盖逻辑。
- 岗位调度尚未接入真实生成流水线或管理界面；模型目录尚无真实模型配置和调用基准。
- 分享链接目标架构已明确：整个网站由唯一 Owner（用户本人）运营；Owner 在管理后台配置 AI 服务商/凭据/模型目录/默认策略，并在创建分享链接时决定使用默认策略或单链接覆盖；朋友只填问卷，不接触服务商配置和密钥。没有独立“分享者”运营角色或管理员申请流程。
- `src/ai/role-router.mjs` 当前是可测试的独立调度模块，不代表已拥有服务商管理、凭据安全存储或真实多模型调用。
- 当前管理后台左侧「证据整理」「模型岗位」均显示“后续开放”；已经实现的主要是人物档案、人物详情、导入/原始文件管理、导入任务、证据查看与人工校正。尚未实现服务商管理、密钥管理、模型目录/岗位 UI、分享链接管理、公开问卷提交和结果访问路由。
- D1 已预建 `model_catalog`、`ai_role_assignments`、`share_links`、`survey_submissions` 表，但仅有表结构不等于这些页面/API 已存在。

- 详细目标设计：`docs/AI_PROVIDER_AND_ROLE_ROUTING.md`。当前独立 SOULPRINT 模式中的客户端 AI 设置与未来分享链接工作流必须分开说明。
- 未经实测的模型评分仅作估算，不代表质量保证。

## 对象存储

- 选择 Tigris S3-compatible Object Storage；用户已确认账户、Bucket 和访问密钥准备完成。
- Worker Secrets 已配置 STORAGE_PROVIDER、STORAGE_BUCKET、STORAGE_ENDPOINT、STORAGE_REGION、STORAGE_ACCESS_KEY_ID、STORAGE_SECRET_ACCESS_KEY。
- 仅核对 Secret 名称，没有读取密钥值。
- 尚未完成真实 Tigris 请求验证，也没有上传个人素材或聊天数据。
- 预签名 GET/PUT 实现尚未开放为 API；需要在鉴权、大小限制、MIME/哈希验证、日志脱敏和删除策略完成后再启用。

## 版本恢复与部署边界

1. 代码：Git commits / feature branches。
2. Schema：numbered SQL migrations + checksum ledger。
3. 单个档案：append-only persona/evidence revisions；修正时新增 revision。
4. 整库：D1 Time Travel；恢复会覆盖目标时间点之后的数据。
5. 所有提交仅发生在用户 Fork 的 feature/cloud-foundation 分支；不上游，不自动创建 PR。
6. 计划正式访问域名：fishe.qzz.io。qzz.io 当前不在本 Cloudflare 账户的 Zones 中，未添加 DNS 记录或 Worker 路由。
7. 将来绑定前，先确认 DNS 管理位置与现有记录；若需切换 Zone/Nameservers，先导出现有 DNS 记录并取得用户明确确认。
8. 不擅自开启 workers.dev、Preview、自定义域名或任何公网路由。


## 下一阶段决策（2026-12-27，早期盘点快照）

> 以下条目记录最初方案设计时的状态；migration 0006、Tigris/D1 清理主体与 Owner UI 已在下方后续阶段实现。真实 D1 apply、真实 Tigris 网络验收和 Worker 部署仍未进行。

- 用户已选择人物级彻底清理政策 A：尊重人物要求删除其全部资料的选择。
- 清理完成后，活动主系统不保留该人物的原始文件、证据及修订、人格档案及修订、问卷提交、分享链接、导入任务及事件、文件事件和关联审计记录。
- 仅允许留下无逐人映射的全局汇总计数；不得保留 personId、姓名、文件名、对象 key、内容、哈希或逐人回执。
- 归档人物和逐文件删除继续保持现有含义，不得误报为人物彻底清理。
- （早期状态）当时仅完成政策与设计；当前分支实现状态见本文后续“合并实现进度”及最新补充。
- 下一步先完成所有写入口冻结清单、Tigris 全对象枚举/删除验证，以及 D1 受控审计删除例外设计；随后再设计 migration 0006。
- 已应用迁移 0001–0005 不得修改；migration 0006 尚未创建。
- 已从官方文档核对 D1 Time Travel 7/30 天（具体账户计划未知）、Cloudflare Workers Logs 最长 7 天、Tigris Soft Delete / 版本 / Snapshot 机制；实际 Tigris Bucket 设置及 D1 账户计划仍待确认，不能声称所有副本即时擦除。
- 本轮只读核对确认当前业务数据表为 0 行；没有创建迁移、写入 D1 业务数据、调用 Tigris 网络操作或部署 Worker。
- 2026-12-27 完成人物资料清理第一轮代码盘点，详见 `docs/PERSON_DATA_ERASURE.md`：已列出 Worker 人物写入 API、scheduled 后台写入路径、当前 D1 人物关联表、audit_log target_type 归属映射，以及浏览器本地存储和 AI / ATiLink 外部副本。
- 当前 `share_links` / `survey_submissions` 表已存在，但 Worker 尚无公开分享/问卷写入路由；未来实现时必须加入人物冻结和清理范围。
- （早期状态）当时仅有单 key 删除；人物前缀枚举、版本删除与 Soft Delete purge 已在后续实现中加入，但仍未做真实 Bucket 网络验收。
- Tigris 官方 S3 API 支持 ListObjectsV2（含 prefix / pagination）与 ListObjectVersions；开发分支已接入这些操作，实际 Bucket 配置与网络行为仍待真实验收。
- Tigris Soft Delete 是 Bucket 级设置；若启用，普通 DELETE 后对象可恢复 7–90 天（首次启用默认 7 天），并继续占用存储。永久清除需按版本 ID + `X-Tigris-Soft-Delete: true` 单独 purge；快照中的旧对象不会被 live DELETE 清除。Object Lock / Legal Hold 也可能阻止删除。当前 Bucket 实际配置未知。
- 目前采集室显示的原始文件 `deleted` 只代表当前代码收到 Tigris DELETE 成功/404；不能据此宣称 Soft Delete 副本、历史版本或 snapshots 已永久清除。
- 补充：Tigris Snapshot Bucket 上，不带 versionId 的普通 DELETE 会创建 delete marker，旧版本仍可能可读；按 versionId 删除才会从 Bucket 与所有快照中移除该版本。若 Soft Delete 同时开启，还需永久 purge 软删除版本。当前 Bucket 类型/配置未核实。
- D1 Time Travel 官方保留期为 Workers Free 7 天 / Paid 30 天；当前账户计划未知。恢复旧时间点是原地覆盖数据库的破坏性操作，可能复活擦除前资料。
- Worker Logs 已持久化、10% 采样、query-string redaction 开启。Cloudflare 官方文档称最长保留 7 天；Invocation Logs 包含 URL/path/headers、不含请求 body，query-string redaction 不会清除 path。当前 Worker 源码无 console.* 自定义日志，但平台 Invocation Logs 仍存在。
- 发现参与者设备数据不在云端：问卷答案存在 localStorage、生成结果存在 sessionStorage、声音 Blob 存在 IndexedDB；ATiLink 还会在其本地安装目录保存导出的声音 ZIP。未来分享链接流程中，答卷会发送给项目后台选定的 AI 服务商，而不是答题者自己选择的服务商；独立 SOULPRINT 的本地模式仍可由使用者自行配置。项目不能把删除 D1/Tigris 宣称为删除 AI 服务商侧副本。
- 当前浏览器声音库没有可靠的逐人物隔离 ID；只能清空整库，尚不能安全地按单个人物选择性清理。后续需要本地清理入口和清晰提示。
- 当前阶段仍为只读盘点：没有创建 migration 0006，没有修改 D1 或 Worker，没有执行 Tigris 网络请求或清理人物数据。


## 人物级彻底清理实施进度（2026-12-27）

> 本节及下方“尚未完成”等内容是主体实现前的阶段快照；后续“合并实现进度”“最新人物擦除校验”和文末“最新补充”覆盖这些旧状态。请按时间顺序读取，勿将旧清单当成当前状态。

### 已提交到开发分支（尚未部署）

- 新增 `migrations/0006_person_erasure_freeze.sql`：为 `people` 增加 `erasure_status`（active / pending）和请求时间；为人物关联写入添加数据库级冻结触发器；将 persona / evidence 修订、文件 manifest、任务事件、文件事件和 audit_log 的原有删除保护改为“只有关联人物处于 pending 时才允许删除”。普通状态仍禁止删除。
- `src/worker.mjs` 新增 `POST /api/admin/people/:personId/erase`：仅 Owner 可调用，必须同源，并需显式确认字符串 `ERASE_PERSON_DATA`。成功后只标记 pending、取消 queued/running 的导入租约并撤销现有分享链接；响应明确说明 `deletionComplete=false`。
- 人物 PATCH / archive / restore、人物导入 manifest 创建、文件上传/单文件删除、导入 job 生命周期接口、Cron 租约恢复与任务领取，都已加入 pending 检查；数据库触发器是处理请求并发写入的最后保护层。
- 测试补充 Owner-only、确认值、Origin、幂等、取消任务、撤销分享、他人人物隔离及冻结后修改拒绝。
- Worker 冻结逻辑与测试提交：`9e9e4d4cb8b2fd4cdf4e2d40d0307b3cd667eb3e`；GitHub Actions run `52031048476` 为 success，`npm test` 与独立 HTML build 均通过。
- Migration 0006 触发器收紧提交：`9ba0f733713eba3f6ca8be05344cac6a331bebc3`；当前已触发 GitHub Actions run `52031361693`，需以该 run 最终状态验收。

### 尚未完成 / 不应对外宣称可擦除

- Migration 0006 **尚未应用**到 D1；真实 Worker 仍是 Version 21，尚未部署本轮分支代码。
- 尚未实现按人物前缀列举 Tigris 对象、分页遍历版本 / delete markers、Soft Delete purge 或处理对象孤儿。
- 尚未实现可恢复的 D1 人物级删除事务；数据库触发器目前只是为后续删除建立受控边界。
- Migration 0006 尚未在隔离 SQLite/D1 环境做真实触发器行为验证；现有 CI 测试主要验证 Worker API 逻辑，不等于迁移在真实 D1 已成功。
- （当时记录）尚未加入管理 UI；该项已在文末“最新补充：Owner 人物清理管理界面”中完成分支代码实现。
- ATiLink / AI 供应商端留存、浏览器本地数据和 D1 Time Travel 恢复策略仍未完成专项方案。
- 按用户要求，声音采样室、录音数据、IndexedDB、ZIP 导出和 ATiLink 声音包本阶段保持现状，不做变更。

### 发布轮次估算

- （当时的早期估算，已过时）预计还需 3–5 轮；后续 Tigris、D1 主体代码和 Owner 管理 UI 已在开发分支完成，当前工作转为代码审查、真实 Tigris 临时对象验收方案、备份/外部副本边界及发布前审批。
- 该估算不代表整套 Cloudflare 网站版已接近公开发布。网站版分享链接、公开问卷、多岗位 AI 流水线、结果交付和整体端到端验收仍是独立里程碑。

## 人物级彻底清理：合并实现进度（2026-12-27）

本节覆盖本文较早的“migration 0006 尚未创建 / Tigris 人物清理尚未实现”等历史条目。

### 已提交到 feature/cloud-foundation 的代码

- Migration 0006 已创建：人物 active/pending 状态、人物关联写入冻结触发器、受控 revision/event/audit 删除例外、仅有 global/completed_count 两列的全局计数表，以及进行中上传租约表。
- Worker Owner-only 冻结接口已实现：要求同源、确认值 ERASE_PERSON_DATA；冻结后撤销分享链接并取消排队/运行的导入任务。人物编辑、归档/恢复、导入登记、上传、文件删除、任务动作和 Cron 都检查冻结状态。
- Tigris 清理模块已实现：人物前缀 ListObjectsV2 / ListObjectVersions、Snapshot 桶按 versionId 删除版本和 delete markers、Soft Delete 独立视图与 versionId purge、分页续跑/小批量处理、Fork / 权限 / 不完整响应 fail-closed。
- D1 擦除模块已实现：Tigris 完成后才执行一个 D1 batch 事务，按依赖顺序删除关联审计、提交/分享、文件/任务事件、evidence 与 revisions、persona profiles 与 revisions、文件清单、storage_objects、ingestion_jobs、upload operation leases 和 person 行；只保留全局清理次数，不保留逐人回执。
- 并发上传保护已实现：上传开始先登记短期 person_storage_operations 租约；冻结后不能新建租约；清理器等待旧租约释放/过期后才扫描对象。PUT 有 15 分钟超时，租约 30 分钟；存储未完成时 person 保留 pending 供 Cron 重试。
- Cron 优先处理一个 pending 人物；实际对象清理失败或未完成时不启动新的导入处理；仅等待在途上传租约时允许其他人物导入继续。
- 声音采样室、录音数据、IndexedDB、声音 ZIP 和 ATiLink 声音包未修改，按用户要求暂缓。

### 测试证据

- 最新完整核心 CI（commit 8a019a8a06eb5e99761943ff3ce5c4c484bf8feb）：run 52033171404 completed/success，118 项测试 118 pass / 0 fail；独立 HTML build 成功。
- 该 CI 包含 SQLite 执行 migration 0006 的真实 DDL / trigger 行为测试，覆盖冻结后拒绝写入、审计/revision 有限制删除、任务取消、分享链接撤销、上传租约阻挡及 global counter 无逐人字段。
- 最新 Worker Cron 小修 commit 8a019a8a06eb5e99761943ff3ce5c4c484bf8feb 的 CI run 52033171404 触发后待最终状态；文档更新提交也会触发新的完整 CI。

### 明确尚未发生的事

- 真实 D1 仍只应用 0001–0005，migration 0006 尚未 apply。
- Cloudflare Worker 仍为 Version 21；分支代码尚未部署。
- 本轮未发起真实 Tigris Bucket 请求，没有上传、删除或清理任何真实对象/人物资料。Bucket 实际 Snapshot / Soft Delete / Fork / Object Lock 设置仍未核实。
- （此处为管理 UI 完成前的历史状态）Owner 清理确认 / pending 状态入口已在文末最新补充中实现；匿名化故障诊断仍待设计。
- ATiLink / AI 服务商、浏览器本地副本、Cloudflare Logs、D1 Time Travel 和备份恢复范围仍未完成专项验收。
- 用户未逐次授权前，不应用 migration 0006、不部署、不执行真实人物删除。

### 阶段估算修订

- **人物级彻底清理的主体代码与 Owner 管理界面均已完成**；目前剩余主要是最终 CI 复核、人工代码审查、真实 Tigris 临时对象联调方案、备份/外部副本边界和发布前审批。不要再沿用先前“还需 3–5 轮实现 Tigris 与 D1 主体”的估算。
- 这不等于整套 Cloudflare 网站版已能公开发行。分享链接管理、公开问卷、多岗位 AI 流水线、结果交付和整体端到端验收仍是独立里程碑。

## 最新验证补充（2026-12-27）

- 人物级清理最新完整 CI：commit 43bbec4ad7be5d2000b64f6373324b162c1382f5，run 52033595406 completed/success；119 项测试全部通过，独立 HTML build 成功。
- 新增的 D1 SQLite 集成测试调用项目实际的 finalizePersonErasure()，把该函数生成的整组 SQL 放入 SQLite 事务执行；验证人物关联表/事件/审计/上传租约均被清理，其他人物资料未被影响，全局清理计数只增加一次。
- Migration 0006 SQLite trigger 测试仍通过；真实 D1 migration 0006 仍未应用，Worker 仍 Version 21，真实 Tigris 网络请求与真实人物清理仍未执行。
- 此次更新仅补充测试与文档；声音采样功能未修改。

## 最新人物擦除校验（2026-12-27）

- 最新代码/测试提交：`d90c101452a3908fe929b6e10efdd1005ae19aa1`，Actions run `52033820601` completed/success；120/120 tests pass，独立 HTML build success。
- 新增 D1 对象 key 对账：擦除处理会读取 `storage_objects` 与 `ingestion_file_manifest` 中该人物的全部 object key；若任何已登记 key 不属于 `people/{personId}/`，流程暂停并保留 pending，防止只清理预期前缀后删掉 D1 元数据、遗留实际对象。
- Tigris 对象清理和 D1 transaction 主体均通过 CI / SQLite 隔离测试；真实 Tigris Bucket 仍未联调，真实 D1 migration 0006 仍未应用，Worker 仍 Version 21。
- 因此本阶段完成的是分支代码与隔离验证，不是已部署可操作的线上功能；真实 Tigris 临时对象验收、外部副本/备份边界和发布前审批仍未完成。Owner 管理 UI 已于后续补充完成。声音采样继续保持不动。


## 最新补充：Owner 人物清理管理界面（2026-12-27）

### 已完成（仅开发分支）
- `src/admin/assets.mjs` 增加 Owner 身份读取；只有 `/api/admin/me` 返回 `role=owner` 时才显示彻底清除入口。
- 清理申请前展示不可逆范围与备份 / 平台日志 / 第三方副本限制，要求二次确认并键入 `ERASE_PERSON_DATA`，再调用现有 Owner-only 同源 API。
- 人物进入 `pending` 后，列表显示“彻底清理中”；详情页禁用名称/备注编辑、隐藏导入和证据区域，只保留状态与刷新入口。
- 手动刷新仍是 pending 时，界面明确显示“仍待清理”，不误报完成。人物详情返回 404 时，关闭详情并提示活动档案已移除。
- 按政策 A，完成后不保存逐人完成回执；当前也不持久化逐人清理失败详情。长期 pending 只能显示未完成，匿名化运维诊断方案尚未做。

### 验证
- Worker 管理页测试增加 Owner 身份门槛、确认短语、清理状态入口、HTML/CSS 结构断言。
- UI 与测试提交：`edf9d97f0dd5e36f6e1e4c743f9b14c86cbb9390`。
- GitHub Actions run `52034612458`：completed / success。此 run 的 head SHA 与测试提交一致。
- 先前人物擦除核心实现的 120 项测试已通过；本次提交主要扩充既有管理页测试断言，没有声称新增测试用例数量。

### 仍未发生 / 未验收
- migration 0006 仍未 apply，Worker 仍是 Version 21，本轮 UI/清理逻辑尚未 deploy。
- 真实 Tigris Bucket 配置与网络操作仍未核验；没有真实对象删除或人物擦除。
- 备份 / Time Travel、平台日志、ATiLink / AI 服务商副本边界仍需专项核实。
- 未修改 `public/voice-studio.js`、声音录制、IndexedDB、声音 ZIP、ATiLink 声音包；未修改 DNS、正式域名、Worker Route、Custom Domain、workers.dev 或 Preview。


## 最新自检补充（2026-12-27）

- 最近一次运行时代码验证基准：`49cfc9bef18034967e18a7baf3b3c61d90d1eff6`；Actions run `52035474973` completed / success。文档同步提交的分支 HEAD 与 CI 需在交接时从 GitHub 实时核对。
- 最新 run 日志逐项确认：`npm test` 为 120/120 pass、0 fail、0 skipped；`npm run build` 成功。
- 最近 10 个提交的差异仅涉及 `src/admin/assets.mjs`、`tests/worker.test.mjs` 与三份项目状态/交接文档；未改动 Worker 后端逻辑、migration、Tigris 核心模块或声音采样文件。
- 管理 UI 测试是静态脚本内容/语法/HTML/CSS 检查，不是浏览器点击 E2E；真实 Tigris 网络、真实 D1 migration 0006、Worker 部署仍未验证/执行。
- 页面 pending 时仍显示人物标题、ID 和顶部摘要统计；实际可操作入口只剩手动刷新状态。逐人错误详情未持久化，匿名化故障诊断仍待设计。


## 最新安全审查与下一阶段准备（2026-12-27）

### 本轮发现并修复
- 原 Tigris XML 列表解析器曾将缺失的 `IsTruncated` 当作 false；HTTP 200 的空白/不完整列表可能被误判为完整空列表。
- 已修复：必须验证 `ListBucketResult` / `ListVersionsResult` 根节点、明确的 `IsTruncated` 布尔值；截断页必须有对应分页 marker。不满足时返回安全错误并 fail closed。
- 自动测试覆盖对象列表、版本列表和上层人物清理流程；不完整 HTTP 200 响应不会触发 DELETE。
- 代码/测试 commit `5dd1f81cc0f60eb0f2b8faabf64c4669f7d12310`，Actions run `52036581886` success，121/121 pass，HTML build success。

### 新增的准备文档
- `docs/PERSON_ERASURE_DIAGNOSTICS.md`：设计无逐人关联的全局故障计数；尚未实现 schema、Worker 更新逻辑、读取 API 或 UI。
- `docs/TIGRIS_TEMPORARY_OBJECT_VALIDATION.md`：真实 Bucket 临时对象验收手册；尚未执行。
- `docs/TIGRIS_INTEGRATION.md`、`docs/PERSON_DATA_ERASURE.md` 已链接到上述手册/设计。

### 仍未发生
- 未向真实 Tigris Bucket 发请求或上传/删除临时对象。
- 未 apply migration 0006、未 deploy Worker、未删除真实人物资料。
- 未修改 DNS / `fishe.qzz.io`、Worker Routes、Custom Domain、workers.dev / Preview。
- 未修改声音采样、录音、IndexedDB、声音 ZIP 或 ATiLink 声音包。


## 产品范围优先级修订（2026-12-27）

- 用户已明确：公开分享链接和参与者问卷提交是高优先级核心产品流程，不能归为暂缓功能。
- 当前实际状态：migration 0001 已有 `share_links`、`survey_submissions` 表；当前 Worker 还没有公开 token 访问、公开问卷页面/API 或答卷提交路由。
- 第一版目标：Owner 为人物创建/撤销链接；朋友通过高熵 token 访问 52/204 题问卷并提交；Owner 在人物详情查看答卷；再通过一个默认服务端模型生成和导出结果。
- 简化的是多岗位 AI 调度、复杂供应商目录、OCR/音频转写、复杂任务编排和高级运维；不删掉参与者分享/提交主流程。
- 这只是优先级与路线图修订，没有修改运行时代码或真实 Cloudflare 资源。实施前继续遵守已应用 migration 0001–0005 不修改、0006 未经单独授权不 apply、正式域名/路由/DNS 不变等边界。


## 最新产品范围确认（2026-12-27）

用户最新确认：公开问卷使用原版题库与题目设计，不做缩水替代；人物详情后台的聊天记录上传继续保留；最终 Skill 必须统一综合问卷答案与聊天记录证据。对应当前代码基础如下：

- 原题库：public/questions.js；现有生成引擎：public/engine.js。现有题库含 52 题速写版 / 204 题深描版和原章节/题目定义。
- 后台资料上传：src/admin/assets.mjs 中的人物详情「资料导入」面板；Worker 导入 API 与上传/验证路径在 src/worker.mjs。
- 文本提取：src/ingestion/extract.mjs 和 src/ingestion/processor.mjs；当前自动提取支持聊天 TXT / Markdown / JSON 及问卷 JSON。图片、音频、PDF、ZIP 等解析能力未接入，不要把原文件上传成功误报为已完成内容解析。
- 综合生成尚未实现：public/engine.js 当前主要从答卷构建 survey 输入；后续应将已提取聊天证据与结构化问卷答案共同送入同一个最终 Skill 生成上下文。
- 首版可以使用一个服务端默认模型；不要先建设复杂岗位路由，也不能因此移除聊天上传或仅保留问卷分析。
- 本条为产品/路线图确认，不是功能已完成、已部署或真实环境已验收的证明。原声音采样模块继续冻结，不作修改。


## 原版项目副本核验（2026-12-27）

- 用户 Fork 的 main 保持原版基准提交 b480f41f8689e9c34bf22fdd24abb268e967c908，开发分支从该提交延伸，未覆盖该原版分支。
- public/questions.js、public/engine.js、public/app.js、public/styles.css、public/voice-studio.js、public/zip.js、public/index.html 与 README.md 在 main 和 feature/cloud-foundation 的 Git blob SHA 全部一致。
- 将 main 作为原版完整备份保留；本项目继续只在 feature/cloud-foundation 上开发。没有另复制相同源码，也没有修改 main。

## Owner 分享链接管理第一步（代码分支）

- 已加入 Owner-only 分享链接创建/列表/撤销 API 与人物详情面板；支持 quick/deep、有效期与最大提交次数。
- Token 为 256-bit 随机值，D1 只存 SHA-256 hash，原始 token 只创建时返回一次，审计和列表不含 token/hash。
- 新增 migration 0007 增加 share_links.survey_mode；未在真实 D1 apply，Worker 未部署。
- /s/:token 公共访问页和公开答卷提交 API 尚未接入，因此当前生成的链接不可发给参与者。


## 公开问卷与答卷提交（开发分支）

- 公开页面 `/s/:token` 使用原始 `public/questions.js` 题库和 `public/styles.css` 样式；按原版深度规则筛选，验证目标为速写版 52 题、深描版 204 题、七章节。公开页面不载入 AI 设置、模型密钥、声音采样或本地答卷存储。
- `GET /api/share/:token` 验证 share token、撤销、有效期、人物状态和提交次数，且不返回人物 ID/姓名。
- `POST /api/share/:token` 服务端验证答案题目 ID、选项、文本长度、量表、多选上限和必答题；使用条件式单条 INSERT SELECT 再次原子校验分享状态和次数上限。
- 新答卷按原版结构化导出形态保存于 survey_submissions.answers_json；通过 share_link_id 关联人物。
- 新增 Owner-only 答卷读取接口，返回原题目标签和回答内容；后台展示待接入。
- 所有实现仅位于 feature/cloud-foundation；migration 0007 未在真实 D1 apply，Worker 未部署，正式域名未绑定。



## Owner 后台答卷查看 UI（代码分支）

- 人物详情新增参与者答卷面板，Owner 可展开查看原题标签、题目顺序和回答值。
- 管理 API 只对 Owner 返回答卷；管理员角色得到 403。
- 页面切换/关闭人物时清空已读答卷状态，降低不同人物之间的界面残留风险。
- CI 静态/脚本检查不等同真实浏览器 E2E；仍未部署到线上。


## 统一 Skill 生成（开发分支实现）

- 复用原 `public/engine.js`，扩展为将原问卷与本人聊天证据放入同一生成上下文；保留原完整 prompt、compact prompt、voice_samples 与 JSON result 输出结构。
- 服务端生成器 `src/ai/persona-generator.mjs` 使用 Worker env 的 `SOULPRINT_*` 配置，默认 DeepSeek `deepseek-chat`；API Key 只读取 `SOULPRINT_API_KEY` Secret，不向浏览器回显或写入 D1。
- Owner-only generation GET/POST 接口验证最新问卷最低答题量、显式本人发言人和 active 人物；只选该 speaker 已核验/已校正的 chat_text，限制数量和上下文长度。
- PII/凭据基本脱敏；生成结果以 append-only persona revision 形式保存，并带内部证据来源/修订清单；审计不保存 prompt/答案/证据正文。
- Owner 人物详情生成面板显示输入/模型状态并支持手动触发、结果查看、复制与 Markdown 导出。
- 未添加新 migration；未 apply 0006/0007，未设置/读取 Secret，未访问真实 D1/Tigris，未部署或改 DNS/域名。Worker 尚未配置真实生成服务时，API 明确返回 `ai_not_configured`。



## 参与者 AI 处理知情同意补充

- 公开问卷已提示创建者可能将问卷及核验后的聊天证据发送给后台 AI 服务商，并在开始答题前由参与者通过必选确认框明确同意该处理用途。


## AI 服务连接测试准备

- 新增 Owner-only AI 连接探针，仅发送通用 OK 请求，不含任何人物/问卷/聊天资料。
- 返回只包含 provider/model/响应是否收到；最大输出 token 16，每管理员每小时 40 次限额。
- 后台增加「测试 AI 连接」按钮。真实密钥未设置，未进行真实服务商网络验收。


---

## 最新真实环境状态（2026-12-27，发布准备核验）

本节覆盖旧快照中的“0006/0007 尚未 apply”状态。当前分支已完成 0006/0007 对真实开发 D1 的追加式迁移，但新 Worker 仍未部署。

### Cloudflare / D1

- D1：`persona-mirror-dev`，UUID `a3f4a68f-6804-497a-8ae2-e62051468ced`，`schema_migrations` 现有 0001–0007。
- 0006 SHA-256：`47e00bf17417b87814dbe23ace5f82e56389107f8323624597b7aa4d6b21d59a`；0007：`4659ba134e5f67d4a87080eeb638eaa5b531fe4e0b669a477fd6d97a2d331b24`。读回检查通过，人物冻结字段、28 个 erasure triggers、匿名诊断/租约表、survey_mode 字段与 global 计数行均已验证。
- 迁移前 Time Travel bookmark：`0000006e-00000000-0000514e-deba0315493bcea24fdf5a84d2c8d0e9`。迁移前业务数据计数均为 0，本次未删除或改写人物资料。
- 新增 `cloudflare.config.ts` 固定绑定开发 Worker、D1 和每 5 分钟 Cron；列明已存在的 8 个 Secret binding 名称，但不读取 Secret 值。AI Secret 尚缺，未设为必需 binding。
- Worker 发布配置固定 `workersDev=false`、`previewUrls=false`、无 Fetch Route、无 Custom Domain；没有打开任何公网入口。
- 实际 Worker 仍为 Version 21，版本 ID `5266d330-49c1-4d6f-9adc-bf53084b4b4d`；本轮没有 deploy。

### 构建与 CI

- 最新 feature 分支 HEAD：`ea6fd26faead4b8e5493c4a8592ac05084363e48`。
- Actions run `52054878253` success：163/163 tests、独立 HTML build、Cloudflare Worker build、`cf deploy --prebuilt --dry-run` 全通过。
- `dist/soulprint.html` 构建大小 270.1 KiB；Worker dry-run 预计总上传 561.91 KiB / gzip 127.12 KiB，识别到 `DB` 绑定。
- Dry-run 明确未发布、未变更流量。成功构建和 dry-run 不是线上 Worker、真实 D1 查询或真实 Provider/Tigris 联调。

### 未完成与阻塞

- `SOULPRINT_API_KEY` 尚未存在；真实 DeepSeek 连接测试 / Skill 生成未做。用户在 Cloudflare Dashboard → Worker → Settings → Variables and Secrets 新增同名 Secret 即可；不要通过聊天、源码、Git 或 CI 传递密钥。
- 新代码未部署，公开分享页与答卷 API 在云端暂不可用。
- 真实 Worker 无 HTTP ingress：workers.dev / Preview / Routes / Custom Domains 均未启用。Cloudflare Access 应用记录存在，但未绑定域名且没有登录 E2E 证据。
- Cloudflare 当前账户无 `qzz.io` Zone，故无法在此账户绑定 `fishe.qzz.io`。尚未改 DNS / Zone / Worker Route / Custom Domain。
- Tigris Secret binding 名称存在，但 Bucket 设置与密钥有效性未知；没有真实 Bucket 请求和临时对象验收。
- 声音录制、IndexedDB、声音 ZIP 与 ATiLink 声音包继续保持原样。

### 下一阶段安全顺序

1. 用户在 Cloudflare 安全界面自行设置 `SOULPRINT_API_KEY`。
2. 确认一个可控且受 Access 保护的开发 HTTP 入口，之后才部署新 Worker；不要提前开无保护的 workers.dev/Preview。
3. 用无个人资料的 OK 探针验证真实 AI；再用明确同意的合成/测试人物做公开问卷、Owner 查看、TXT/Markdown/JSON 聊天证据和统一 Skill 全链路测试。
4. 按 `docs/TIGRIS_TEMPORARY_OBJECT_VALIDATION.md` 先只读检查 Bucket；通过停止条件后，再对随机测试前缀使用无个人信息的小对象验证上传、版本列举、读回与最终删除。
5. 只有确认 `qzz.io` DNS/Zone 的实际管理账户、Access 保护及所有 E2E 通过后，才单独办理正式域名绑定。

## AI Secret 接入后的真实环境状态（2026-12-27）

- 已确认 Cloudflare Production Worker 存在 `SOULPRINT_API_KEY`，binding 类型 `secret_text`。从未读取、记录或回显 Secret 值。
- Cloudflare Version 22（`47368013-9569-4391-bce7-a597cc6f8288`）和 Deployment `ff237e8a-0fdd-4895-b091-d308fcf005e0` 是 Dashboard 添加 Secret 后生成，版本注释 `Add secret: SOULPRINT_API_KEY`；它不是 feature branch 代码部署。
- Secret binding 配置提交 `673b0e57b69b2dc30d0e4a1d5503a69fa66b56c6` 已在 `cloudflare.config.ts` 声明 `SOULPRINT_API_KEY: bindings.secret()`。GitHub Actions `52059098868` success：163/163 tests、HTML build、Worker build、CF deploy dry-run 均通过。随后只有文档同步提交。
- Cloudflare Access 目前是 Worker-level Owner-only，能够保护整支 Worker；若开启 workers.dev，公开问卷和提交 API 也会被挡在 Access 后面。worker 的 workers.dev / Preview 仍 disabled，当前没有可调用的 HTTP 测试入口。
- 目前没有部署 feature branch 代码，没有真实 AI provider 调用；Tigris 仍未做真实 Bucket 只读预检或合成对象验证，正式域名/DNS 仍未变更。

### 后续门槛

1. 先建立临时入口的 Access 设计：Owner-only 管理路径与参与者公开路径必须精确分离。Worker-level Access 目前覆盖全 Worker；需要按 Cloudflare hostname/path 规则为公开分享页面、静态资源和答卷 API 做最小范围的公开例外，管理 API 仍由 Access + 应用层 Owner allowlist 双重保护。
2. Access 规则验证后，使用项目的 Cloudflare CLI `cf` 按 feature branch 的预构建产物部署；不要改用 `wrangler deploy`。部署后先验证健康状态和 Access 拒绝/放行边界，再调用 `POST /api/admin/ai/test` 做纯 `OK` 连接探针。
3. 之后按 `docs/TIGRIS_TEMPORARY_OBJECT_VALIDATION.md` 完成只读 Bucket 预检；只有所有状态明确且测试前缀为空时，才进行合成对象验收。
4. 朋友答题的正式入口、正式域名 `fishe.qzz.io`、DNS、Custom Domain 和任何公开流量发布仍需单独完成 Access / E2E 验收与授权。


## 临时开发入口已启用（2026-12-27）

- 经用户明确授权，已启用 `persona-mirror-dev-api` 的 workers.dev：`https://persona-mirror-dev-api.1787931679.workers.dev`。
- API 读回确认该 Worker 的 workers.dev enabled=true、previews_enabled=false。
- Access 应用仍绑定整个 Worker，策略仍为 Owner-only allow，限定 Owner 邮箱；没有新增 bypass 或放宽访问策略。
- 此动作未部署 feature branch 代码；当前 100% 流量仍指向 Dashboard 产生的 Version 22 `47368013-9569-4391-bce7-a597cc6f8288`。
- 本次工具无法完成外部匿名 HTTP 探测，登录跳转/拒绝结果仍待 Owner 浏览器实测。Preview URLs、正式域名、DNS、Routes 没有变更。

### 下一步
1. Owner 用浏览器访问上述临时 URL，验证 Access 登录及 Owner 身份通过。
2. 用无登录会话验证请求被 Access 拦截；不要把密钥或 Access token 发到对话。
3. 验证完成后，再决定是否将 feature branch 当前代码部署到开发 Worker。
4. 后续仍需先确保公开分享路径与后台 Owner-only 路径正确分流，再对参与者开放使用。


## Owner 浏览器健康检查结果（2026-12-27）

- 用户提供手机浏览器截图，打开临时 workers.dev 的 `/healthz` 后收到 JSON：`ok=true`、`database=connected`、`objectStorage.configured=true`、`provider=tigris`、`reason=null`、`adminApi=cloudflare_access_and_email_allowlist_required`。
- 当前 Owner 浏览器会话能够访问开发 Worker 健康检查；D1 在当前运行版本上报告 connected。
- `objectStorage.configured=true` 只说明 Worker 识别到 Tigris 配置；不能当作 Tigris API / Bucket 上传、下载、版本列举或真实删除验收通过。
- 截图不包含匿名会话测试，因此“未登录请求被 Access 拒绝”仍未验证。
- 当前活动 Worker 仍是 Dashboard 产生的 Version 22；feature branch 代码尚未部署，因此不能据此声称真实 AI 连接探针已可用。

### 下一步
1. 单独确认后，将 feature branch 最新代码部署到开发 Worker。
2. 部署后通过 Owner-only 临时入口再验健康检查，并调用 `POST /api/admin/ai/test` 进行无人物资料的纯 OK 探针。
3. 按 Tigris 手册先做 Bucket 只读预检，之后才考虑随机合成前缀对象验收。
4. 正式域名、DNS 和参与者公开入口仍保持未开放，先完成路径级 Access 设计。


## 开发 Worker 部署授权与当前阻塞（2026-12-27）

- 用户已明确授权部署 `feature/cloud-foundation` 到 `persona-mirror-dev-api`。授权仅限开发 Worker，不含正式域名/DNS/Preview/公开参与者入口。
- 最新代码提交 `a9913d35a063aecbe27aee99ccb594d11f2c6c72` 的 Actions run `52060073728` success：163/163 tests、HTML build、Worker build、CF deploy dry-run 均通过；1 天保留期 Worker artifact 已生成。
- `cloudflare.config.ts` 设 `workersDev: true`、`previewUrls: false`。线上已只读核对 D1 UUID、9 个 Secret binding（包括 `SOULPRINT_API_KEY`）及 `*/5 * * * *` Cron。
- **部署未完成**：工具执行环境不能将本地 575,396-byte bundle 无损传给 Cloudflare multipart upload；完整性检查发现上传准备数据不完整，未向 Cloudflare 发起上传。Cloudflare account 也没有此 Worker 的 Builds configuration 或 triggers，不能从现有 GitHub integration 触发部署。
- 线上仍是 Version 22 `47368013-9569-4391-bce7-a597cc6f8288`，Deployment `ff237e8a-0fdd-4895-b091-d308fcf005e0` 以 100% 流量运行；未上传新版本、未切流、未运行 AI 探针。workers.dev 保持开启、Preview 关闭，Owner-only Worker-level Access 未变。
- 阻塞属于当前执行环境不能传输本地 bundle/不能运行本地固定 `cf` CLI，不是授权或 CI 问题；不使用旧版 Wrangler 或不完整脚本绕行。

### 建议完成方式

Owner 在目标仓库工作目录（分支 `feature/cloud-foundation`）且已登录目标 Cloudflare 账户的终端执行：

```sh
git checkout feature/cloud-foundation
git pull --ff-only
npm ci
npm run build:worker
npx cf deploy --prebuilt
```

部署后重新读取 Worker Version、Deployment、D1/Secret bindings 和 Cron，再重测 `/healthz`；确认后才运行无人物资料的 AI OK 探针。任何 Cloudflare API token 都不得粘贴到聊天。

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
