# 新窗口交接记录（Persona Mirror）

> 本文件是新对话接手项目时的入口摘要。详细事实以同一分支的 `docs/DEV_STATUS.md`、`docs/IMPLEMENTATION_PLAN.md`、`docs/DATA_VERSIONING_AND_STORAGE.md` 和 `docs/TIGRIS_INTEGRATION.md` 为准。每次接手都要重新核对 GitHub 分支、CI 和 Cloudflare 线上状态，不要只依赖这份文件或聊天记忆。

最后核对：2026-12-27（America/Los_Angeles）

最近一次完整运行时代码验证基准：`5dd1f81cc0f60eb0f2b8faabf64c4669f7d12310`；Actions run `52036581886` completed / success（121/121 tests pass，独立 HTML build success）。

## 0. 接手时先读什么

仓库：<https://github.com/Fish-EA/persona-mirror>

**本项目当前开发分支：`feature/cloud-foundation`。务必查看这个分支，不要只看默认 `main`。**

接手顺序：

1. 读取本文件。
2. 读取 `docs/DEV_STATUS.md`（当前环境、已做事项、真实验收边界）。
3. 读取 `docs/IMPLEMENTATION_PLAN.md`（阶段目标和后续工作）。
4. 需要涉及数据留存时，读取 `docs/DATA_VERSIONING_AND_STORAGE.md`；涉及对象存储时读取 `docs/TIGRIS_INTEGRATION.md`。
5. 只读检查 GitHub 当前分支 HEAD、最近 CI，以及 Cloudflare 当前 Worker 部署、绑定、Cron 和 D1 迁移账本；发现差异先查明，不要直接覆盖。

不要从 `main` 推断功能分支缺少文件。2026-12-27 曾发生过一次接手错误：只检查了 `main`，便误称 Worker 源码没有放进 GitHub。实际全部源码已在 `feature/cloud-foundation` 的 `src/` 中。

## 1. 仓库与代码基线

- 仓库：`Fish-EA/persona-mirror`（用户自己的 Fork）。
- 当前开发分支：`feature/cloud-foundation`。
- Version 21 功能阶段的文档基线提交：`c09fd31a954056f5b94ede0f70aa4cedc3a333e5`（`docs: update file deletion stage to worker 21`）。
- 本交接文件已另行提交到同一分支；接手时仍须重新读取最新分支 HEAD，不要把本文件中的历史 SHA 当作永远不变的分支头。
- 对应 GitHub Actions：run `52007806841`，状态 `completed / success`。
- `main` 没有被本轮工作修改；没有向上游仓库提交，没有创建 PR，也没有合并。
- Worker 源码位于 `src/`；D1 迁移位于 `migrations/`；测试位于 `tests/`；阶段记录位于 `docs/`。
- 2026-12-27 已将 Cloudflare 当前生效 Worker 的 11 个模块逐个与本分支的对应源码进行换行规范化后的长度和哈希比对，**11/11 一致**。即当前 Version 21 部署模块与本分支源码相符。

主要源码：
- `src/worker.mjs`
- `src/auth/cloudflare-access.mjs`
- `src/admin/assets.mjs`
- `src/ingestion/manifest.mjs`
- `src/ingestion/jobs.mjs`
- `src/ingestion/extract.mjs`
- `src/ingestion/processor.mjs`
- `src/ingestion/deletions.mjs`
- `src/storage/provider.mjs`
- `src/storage/s3-presign.mjs`
- `src/storage/object-operations.mjs`

## 2. 当前 Cloudflare 开发环境（已只读复核）

Cloudflare 账户名称：`Fish`

**Worker**
- 名称：`persona-mirror-dev-api`
- Version Number：21
- Version ID：`5266d330-49c1-4d6f-9adc-bf53084b4b4d`
- Deployment ID：`0c69d409-82f1-4564-a99f-1d34dcd9ec81`
- 当前流量：100%
- Compatibility Date：`2026-12-26`
- Usage model：`standard`
- Logs / Traces 开启，采样率 10%；query string redaction 开启。

**D1**
- 名称：`persona-mirror-dev`
- UUID：`a3f4a68f-6804-497a-8ae2-e62051468ced`
- 区域：`WNAM`
- 迁移 `0001` 至 `0005` 均已应用，D1 的 `schema_migrations` 账本已逐条核对，checksum 与 `migrations/*.sql` 对应记录一致。
- 当前业务数据为空：people、persona_profiles、persona_revisions、evidence_items、evidence_revisions、ingestion_jobs、ingestion_file_manifest、ingestion_job_events、ingestion_file_events、storage_objects、audit_log、admin_users 均为 0。
- 上述是业务数据行数为 0，不是数据库不存在；数据库表、索引和触发器已建立。

**Worker 绑定与入口**
- D1 binding 名称：`DB`。
- 8 个 Secret binding 名称存在：`ADMIN_EMAIL_ALLOWLIST`、`ADMIN_OWNER_EMAIL`，以及 `STORAGE_ACCESS_KEY_ID`、`STORAGE_BUCKET`、`STORAGE_ENDPOINT`、`STORAGE_PROVIDER`、`STORAGE_REGION`、`STORAGE_SECRET_ACCESS_KEY`。
- 只核对 Secret 名称，不读取、不回显、不写入任何 Secret 值。
- Cron：`*/5 * * * *`（UTC）。
- `workers.dev` 与 Preview 均关闭；没有 Custom Domain、Worker Route 或 DNS 入口。
- Worker 架构图显示绑定 D1 `persona-mirror-dev` 和上述 Cron；**没有 Cloudflare Queues 绑定**。任务队列由 D1 的 `ingestion_jobs` 表实现，不要误称为 Cloudflare Queues 产品。

**Cloudflare Access**
- 组织登录域：`little-dream-42d6.cloudflareaccess.com`。
- Access 应用：`Persona Mirror - Development Worker`。
- 策略：`Persona Mirror - Owner Only`，Owner-only，Cloudflare Account Members IdP，会话 8 小时。
- Worker 使用平台验证身份并与管理员邮箱白名单精确匹配。
- D1 `admin_users` 当前 0 行，首次 Owner bootstrap 尚未通过真实浏览器登录触发。
- 尚未完成 Access 保护下的真实浏览器端到端验收。

## 3. 已完成的功能（代码、迁移和开发部署）

### 3.1 管理工作台与证据管理基础
- 独立的「采集室」管理页面由 Worker 提供：`/admin`、`/admin/styles.css`、`/admin/app.js`。
- 页面与静态资源均受 Access 和应用层 Owner 白名单保护；严格 CSP、no-store、noindex，不加载第三方脚本。
- 支持人物列表、搜索、新建、详情、名称/备注编辑、软归档和恢复。
- 已有证据列表、筛选、分页、详情和追加式人工校正/核验；历史 revision 与审计日志由数据库触发器保护为 append-only。
- 管理写请求有严格 Origin 检查、8 KB JSON 请求体限制、每位管理员每小时 40 次写入限额。

### 3.2 原始资料登记、上传和文本提取
- 文件先登记 manifest，再由浏览器同源上传；前端计算 SHA-256。
- 上传上限：单文件 50 MiB、每任务最多 10 个文件、单任务合计 100 MiB。
- Worker 流式传输到私有 Tigris S3-compatible 存储，签名纳入 MIME / checksum 信息；上传后 HEAD 核对大小、MIME 和 SHA-256 元数据。
- 后台文本处理当前支持 TXT、Markdown、常见聊天导出 JSON（messages 数组和 mapping 结构）及问卷 JSON。
- 自动提取限制：单文件 2 MiB、每任务合计 8 MiB、最多 150 条证据。
- 截图、音频、PDF、ZIP 等目前还没有接入 OCR、转写或解析；上传成功不代表已经形成证据。

### 3.3 任务状态与自动处理
- 后端状态为 `queued / running / succeeded / failed / cancelled`；管理界面已统一显示，不再使用旧的 `processing / completed`。
- D1 任务租约、leaseToken、10 分钟租约期限、heartbeat、complete/fail、取消、手动重试和指数退避均已实现。
- 失败重试从 30 秒起步，指数增加，最多 30 分钟；任务有最大尝试次数。
- 每 5 分钟的 scheduled() 先处理原始文件删除重试和过期租约回收，再最多领取并处理 1 个符合条件的任务。
- 关键任务事件写入 `ingestion_job_events`，管理员操作及系统动作写入 `audit_log`。

### 3.4 原始文件删除（阶段 2.10，已实现并部署到 Version 21）
- 采集室每个原始文件有「删除原始文件」操作。
- 先在 D1 登记删除请求和 tombstone，再调用 Tigris 删除对应原始对象。
- 状态：`active`（活动文件）、`pending`（已登记、尚未确认对象删除）、`deleted`（已确认删除或原对象不存在）。
- 删除失败不丢记录；Cron 每 5 分钟最多重试 25 个待清理文件，退避从 30 秒起、封顶 30 分钟。
- queued 任务最后一个活动文件删除后自动取消；running 任务不允许删除其中的文件；上传并发时会阻止已申请删除的文件被重新标记为 uploaded。
- 删除请求、完成和重试都留下文件级事件与审计记录。
- **删除原始文件不会删除已提取的 evidence_items、evidence_revisions 或来源信息。** 这只是原始对象清理，不是人物资料彻底擦除。

## 4. 当前真实验收边界（不可把模拟测试说成真实通过）

已通过：
- 删除流程代码和模拟对象存储测试。
- D1 migration 0001–0005 已应用，checksum 已核对。
- 真实 D1 中新增 SQL 用 EXPLAIN 检查；本次删除阶段 10 条新增 SQL 均 `rows_written=0`、`changed_db=false`。
- GitHub Actions 最近提交 run `52007806841` 成功；相关功能测试和独立 HTML 构建通过。
- Version 21 已部署，100% 流量。

尚未通过真实验收：
1. **真实 Tigris PUT / GET / DELETE 网络请求**尚未完成；模拟 S3 测试不等于 Tigris 实际可用。
2. **Access 保护下的浏览器端到端流程**尚未完成（管理员登录、Owner bootstrap、页面交互、真实上传与删除）。
3. **Cron 实际执行日志**尚未观察到能证明真实清理/任务处理的记录。
4. D1 真实业务 CRUD 和完整审计流程尚未通过受保护浏览器入口做端到端验证。

未完成项保持未验证状态。不要因为 Worker 部署成功、Secret 名称存在或 CI 通过，就声称真实 Tigris 或真实浏览器流程已通过。

## 5. 下一阶段与已确认的隐私政策

用户已明确选择 **政策 A：尊重人物彻底删除其资料的请求**。清理完成后，活动主系统不得保留该人物的原始文件、证据、人格档案/修订、问卷提交、分享链接、导入任务/事件和相关审计记录；只允许保留无 personId、姓名、文件名、内容或逐人映射的全局汇总计数。

完整政策与实现状态见 [`docs/PERSON_DATA_ERASURE.md`](PERSON_DATA_ERASURE.md)。当前开发分支已实现 migration 0006、人物冻结、Tigris 对象/版本清理、D1 原子擦除与 Owner 管理 UI；迁移尚未应用，Worker 尚未部署，真实 Tigris 尚未联调，因此真实环境仍不可用于人物擦除。

**管理后台真实权限范围补充：**
- 当前 Worker / Access 为 Owner-only，网站按单人运营；目前不存在第二个管理员或分享者运营角色。
- 当前 Admin UI 已有的人物档案、导入/原始文件管理、证据查看/校正等功能，与当前 API 实际范围相符。
- 左侧「证据整理」「模型岗位」仍显示“后续开放”；没有服务商/模型设置 UI，也没有分享链接创建/撤销、公开问卷提交、结果访问路由。
- `model_catalog`、`ai_role_assignments`、`share_links`、`survey_submissions` 已有 schema 表，但未接成完整管理功能。
**AI 服务商目标架构补充：**
- 分享链接答题者只填写问卷，不配置或选择 AI 服务商和密钥。
- 网站由唯一 Owner（用户本人）运营；Owner 在同一管理后台管理服务商凭据、模型目录、预算和默认策略，并在创建分享链接时选择项目默认策略或单链接覆盖；朋友仅为答题者。没有独立分享者角色、管理员申请或第二层审批。
- 后台 role-router 按岗位的能力门槛、上下文、基准和成本挑选模型；无合格模型时停止，不静默降级。Key 只存服务端。
- 当前 `src/ai/role-router.mjs` 只是独立模块，未接入真实生成流水线、服务商目录或密钥管理。
- 详见 `docs/AI_PROVIDER_AND_ROLE_ROUTING.md`。独立 SOULPRINT 的用户自配模型模式不是未来分享链接的数据流。

**2026-12-27 第一轮只读数据盘点已完成：**
- 当前 Worker 管理 API 的人物写入入口、定时任务写入路径、D1 关联表和 audit_log target_type 对应关系已盘点。
- 当前 Worker 没有 public share / survey submit 路由；`share_links` 与 `survey_submissions` 仅为预建表。
- Tigris key 使用 `people/{personId}/imports/{fileId}/{sha256}`；现有对象操作只支持单 key，尚无按人物前缀列举对象能力。
- 参与者本地浏览器还会保存问卷、最近生成结果和 IndexedDB 声音样本；下载 ZIP 及 ATiLink `state/voice_packs` 是设备本地副本。
- 未来分享链接流程：答题者只填写问卷；管理员配置服务商凭据/模型目录/默认策略；Owner 在创建分享链接时决定策略/覆盖；后台 role-router 按岗位选择模型。答卷会发送到项目后台选定的 AI 服务商，而不是答题者个人选择的服务商。独立 SOULPRINT 本地模式仍保留使用者自配服务商的旧路径。供应商留存不由本 Worker 控制。
- 以上边界已详细写入 `docs/PERSON_DATA_ERASURE.md`。项目云端清理不能被夸大为自动删除所有设备和第三方副本。
- 截至第一轮只读盘点时，没有 migration 0006、数据库写入、Tigris 网络操作或 Worker 部署；后续实施进展以本文件末尾的“最新开发进度”区块为准。
- 供应商补充核实：Tigris 官方支持 ListObjectsV2（前缀/分页）和 ListObjectVersions；当前项目源码尚未接入这些接口。
- Tigris Soft Delete 若启用，普通 DELETE 仅将对象变成可恢复版本（保留 7–90 天，首次启用默认 7 天）；永久 purge 必须按 versionId 执行，带 `X-Tigris-Soft-Delete: true`。Snapshot Bucket 的在线删除不会清理旧快照；Object Lock / Legal Hold 可能阻止 purge。
- 当前真实 Bucket 的 Soft Delete、retention、Snapshot、Object Lock / Legal Hold 设置尚未核验。
- 用户目前在 Tigris 控制台找不到此前所说的设置；不要重复要求用户手动搜索。官方文档显示 Soft Delete 位于 Bucket Settings / Data Management；Snapshot 是 Storage Settings 的 Bucket Type；Object Lock 依赖 Snapshot，已有 Bucket 的启用通常走 CLI/API，控制台开关主要出现在新建 Bucket。实际配置仍未知，后续优先通过只读 API / CLI 查询，不改设置。当前单文件 `deletion_status='deleted'` 仅代表常规 DELETE 成功/404，不表示所有副本永久清除。
- Snapshot Bucket 的普通无 versionId DELETE 只创建 delete marker，旧版本仍可能可读；按 versionId 删除才会从 Bucket 与所有快照中清掉该版本。若同时启用 Soft Delete，还需永久 purge。Tigris 官方可用 ListBuckets + `X-Tigris-Snapshot` 列举快照，并用 ListObjectsV2 + `X-Tigris-Snapshot-Version` 检查某个快照。
- D1 Time Travel：当前 D1 version=production 支持；Free 计划保留 7 天 / Paid 30 天，实际账户计划未知。恢复旧时间点会原地覆盖并可能复活已擦除资料；需要讨论非逐人化的全局恢复水位。
- 当前 Worker Logs 持久化、10% 采样、query-string redaction 开启；Cloudflare 官方说明 Workers Logs 最长 7 天。Invocation Logs 包含 URL/path/headers、不包含 body；无 console 自定义日志不等于没有平台 Invocation Logs。

**下一阶段继续推进「证据来源追溯」与「人物资料彻底清理机制」。**

重点先设计、再实现：
- 每条 evidence 如何可靠追溯到原始文件、SHA-256、文件内位置/记录序号、提取器版本和导入任务。
- 删除人物或收到彻底清除请求时，哪些内容要删除、哪些需要依法/按产品策略保留、哪些保留期限如何设定。
- 明确区分以下不同动作：删除 Tigris 原始文件、删除某条证据、删除人格档案与历史修订、撤销分享链接、归档人物、彻底擦除人物资料。
- 说明 audit log、文件级事件、任务事件、历史 revision 的留存边界；不要未经设计就级联删除审计记录。
- 设计需要考虑幂等、失败重试、异步清理、部分成功、恢复/复核和操作审计。
- 当前 append-only 触发器默认继续有效；只有经 Owner 发起、范围限定到单一人物的清理请求，才能删除该人物自己的关联审计与历史行。
- 备份、Time Travel、Tigris 对象版本和 Cloudflare 平台日志的保留边界尚未确定；不得声称所有副本即时消失。

其他后续工作：
- OCR、音频转写、图片识别和发言人映射。
- AI 岗位调度尚为独立模块，未接入真实生成流水线。
- 真实存储、浏览器与 Cron 验收仍需安排。

建议新窗口先向用户说明当前已经完成与尚未验收的部分，再确定下一小步；不要擅自一次性执行不可逆的数据擦除操作。

## 6. 已确认的隐私清理政策

- 人物级彻底清理采用 A 政策，尊重人物本人的删除选择。
- 归档人物和删除原始文件都不是彻底清理。
- 清理需要冻结该人物全部写入口、撤销分享、取消任务、删除 Tigris 对象，再在受控 D1 事务中删除全部关联记录。
- 普通审计保护不全局解除；通过明确的单人物清理状态，才允许删除该人物的审计、revision 和文件/任务事件。
- 只保留无人物映射的全局汇总计数，不保留逐人回执。
- 实际擦除是不可逆操作，执行前必须向用户说明具体范围并取得本次明确确认。
- 备份及平台日志的保留策略仍待查明；在此之前不能宣传为所有副本已即时彻底擦除。

## 剩余工作量估算（2026-12-27，里程碑口径）

针对 Cloudflare 网站版「Owner 管理 → 创建分享链接 → 朋友填写问卷 → 后台多模型处理 → 交付结果」的粗略估算，不是工期承诺。每个里程碑还会拆成多个代码提交、测试和用户确认。

### 文字问卷 MVP：约 9 个大里程碑

1. 收尾设计与基础核验：Tigris Bucket 实际配置、D1 恢复策略、AI 服务商数据处理边界、单一 Owner 权限模型。
2. 人物级彻底清理基础：migration 0006、人物冻结状态、写入口/定时任务并发保护、受控 append-only 删除例外、失败恢复与隔离测试。
3. Tigris 完整清理能力：按人物前缀列举对象、版本/Soft Delete/Snapshot 检查与永久清理、D1 对账、无个人信息临时对象真实网络验收。
4. Owner AI 管理后台：服务商连接与密钥安全存储、模型目录、能力/价格/预算、项目默认策略、单链接策略覆盖。
5. 分享链接管理：Owner 创建/禁用链接、绑定人物、设定问卷范围/有效期/策略、随机不可猜 token 和访问限额。
6. 公开问卷与提交：朋友只答题；提交校验、速率/滥用保护、重复提交控制、知情说明与隐私说明。
7. 真实 AI 多岗位流水线：将 role-router 接入 D1 任务，完成问卷分析、证据汇总、人格生成和复核；预算、重试、超时和失败处理。
8. 结果交付和追溯：结果访问授权、版本/修订、来源记录、导出和基本管理页。
9. 端到端验收与发布准备：Owner/答题者权限、跨人物隔离、清理演练、恢复演练、真实 Tigris 与 AI 验证、移动端和费用限制；正式域名单独确认。

粗略拆分约 **20–30 个可独立验证的小任务 / 提交**。前 1–3 项是数据保护底座，建议先完成再接收朋友真实资料；4–8 项是主要产品功能；9 是上线验收。

### 完整功能扩展：再增加约 4–6 个大里程碑

图片 OCR、PDF/ZIP 解析、安全扫描、音频转写、说话人映射、更复杂的证据归并与事实冲突检查、成本分析和灾难恢复自动化。支持格式和质量要求会影响实际数量。

项目已有独立 SOULPRINT 问卷与生成人格能力，但这不能等同于 Cloudflare 网站版分享链接、Owner AI 管理和多岗位后台流水线已经完成。

## 7. 不可违反的项目边界

- 所有项目提交只推送到用户自己的 Fork 的 `feature/cloud-foundation` 分支。
- 不修改 `main`，不推送上游仓库，不自动创建 PR，不自动合并。
- 已应用的 D1 migration 不可修改；后续 schema 变更只新增编号迁移和 checksum。
- 不读取或泄漏 Worker Secret 值，不把密钥、真实聊天记录或人物素材提交 GitHub。
- 未经用户明确同意，不开启 `workers.dev`、Preview、Custom Domain、Worker Route，不新增或修改 DNS。
- 计划正式访问域名：`fishe.qzz.io`。当前 `qzz.io` 不在此 Cloudflare 账户的 Zones 中；不要提前修改 DNS。将来绑定前先确认 DNS 实际托管位置和现有记录，若涉及 nameserver 切换，先备份并取得用户确认。
- 不把开发环境混成生产环境；不为了测试而向真实 D1 写入虚构人物或个人素材。
- 不把「原始文件删除」说成「人物资料彻底删除」。

## 8. 与用户协作方式（请后续窗口遵守）

- 用户不懂技术，描述可能不精确；不要责怪用户，也不要默认用户说的术语就是技术事实。先用工具核实现状，再用通俗中文解释。
- 遇到会改变数据、部署、权限、域名或造成不可逆影响的操作，先向用户说明影响并询问；一次只问最关键的一个问题。
- 不要因为上下文摘要就重复询问用户已经回答过的问题；但涉及不明确的实质选择时必须问清楚。
- 每隔几轮对话给出简短进度标记：已完成、正在处理、尚未做。
- 每次继续工作前检查当前上下文和工具结果；当上下文可能不足以可靠继续时，及时告诉用户并先更新本文件或 `docs/DEV_STATUS.md`，不要等到突然中断。
- 每个里程碑完成后更新本文件或 `docs/DEV_STATUS.md`，提交到 `feature/cloud-foundation`，留下 commit 和 CI run。
- 不只报「成功」：说明检查过什么、哪些证据支持结论、什么仍未验证。

## 9. 早期开发进度快照（2026-12-27）

> 本节记录清理主体实现之前的阶段状态；后续第 10–14 节为递进更新，覆盖本节中“尚未实现”的历史内容。接手时以最后一节和当前 GitHub HEAD / CI 为准。

本节记录当时主体代码的最新状态；后续第 13–14 节继续补充了 Owner UI 和文件自检结果。

当前开发分支：feature/cloud-foundation。
Worker 冻结逻辑与测试提交：9e9e4d4cb8b2fd4cdf4e2d40d0307b3cd667eb3e。
最近的 migration 0006 触发器收紧提交：9ba0f733713eba3f6ca8be05344cac6a331bebc3。
最新进度文档提交：c0f3f05751c6c81c110b9dc3f229891e3dddcfd6。
Worker 逻辑与测试 CI：run 52031048476，completed / success；测试与独立 HTML build 均通过。
触发器收紧后的 CI：run 52031361693，已触发，最终状态待验收。

### 已提交但未部署的冻结基础

- 新增 migrations/0006_person_erasure_freeze.sql：加入 people.erasure_status / erasure_requested_at、人物关联写入冻结触发器，以及仅在人物 pending 时允许删除部分 append-only 历史/审计行的受限触发器。
- Worker 新增 Owner-only POST /api/admin/people/:personId/erase，要求同源请求和明确确认值 ERASE_PERSON_DATA。
- 冻结请求仅将人物设为 pending、撤销分享链接、取消 queued/running 的导入任务租约；接口响应明确 deletionComplete=false。它不做 Tigris 删除，也不做 D1 完整擦除。
- PATCH / archive / restore、导入清单创建、上传/单文件删除、任务生命周期接口、Cron 恢复/领取路径已加入冻结检查；migration triggers 是并发写入的数据库最后防线。
- Owner-only / 确认值 / Origin / 幂等 / 任务取消 / 分享撤销等 Worker API 测试已添加。

### 当前不可误报的云端状态

- D1 真实数据库仍只应用 migration 0001–0005；0006 仅存在于 Git 分支，尚未 apply。
- Cloudflare Worker 仍是 Version 21；本轮新代码没有 deploy。
- 没有执行 Tigris 网络请求、对象删除或真实人物资料清理。
- 没有改动 DNS、fishe.qzz.io、Worker Routes、Custom Domain、workers.dev 或 Preview。

### 尚未完成

- migration 0006 在隔离数据库中的 SQL / trigger 行为测试。
- Tigris 人物前缀枚举、版本及 delete-marker 遍历、Soft Delete purge 和孤儿对象清理。
- D1 受控擦除事务、幂等恢复、删除顺序验证和全局计数。
- （当时尚未完成；后续第 13 节已补入 Owner 确认与 pending 状态界面，匿名化故障诊断仍未完成。）
- 完整并发、故障、跨人物隔离与真实 Tigris 临时对象验收。
- 备份 / Time Travel 恢复边界，ATiLink 与 AI 服务商外部副本边界。

### 声音采样范围

用户明确要求声音采样先保持现状。本阶段不修改声音录制页面、IndexedDB、声音 ZIP 导出、public/voice-studio.js 或 ATiLink 声音包；该部分另行排期。

### 轮次估算

当前人物级彻底清理机制预计还需约 3–5 轮完成代码实现、隔离验证、测试和发布前复核。这个估算只针对数据清理功能，不等于整套 Cloudflare 网站版已可公开发行；分享链接、公开问卷、多岗位 AI 流水线、结果交付和端到端验收仍是独立的后续里程碑。

## 10. 主体实现阶段状态补充（2026-12-27，覆盖第 9 节较早的清理进度）

> 本节记录人物级清理主体代码完成、但 Owner UI 尚未补齐时的状态；UI 后续进展见第 13 节。

人物级彻底清理的主体代码已在本分支完成，不应再把第 9 节早先的 3–5 轮实现估算当作当前状态。

### 已实现（仅分支代码，尚未部署）

- Migration 0006 包含人物冻结状态、写入保护触发器、窄范围历史/审计删除例外、无逐人字段的全局清理计数、进行中上传租约表。
- Worker Owner-only erase 接口要求同源与 ERASE_PERSON_DATA 明确确认，触发冻结、撤销分享、取消 queued/running 导入任务。
- Tigris 对象模块提供按人物 key 前缀列表、快照版本/delete marker 枚举与按 versionId 删除、Soft Delete 独立枚举及 purge、分批 Cron 续跑、Fork / 权限 / 异常响应 fail-closed。
- D1 模块在 Tigris 所有相关对象视图清理完毕后，以一个 batch 事务按依赖顺序删除该人物所有关联数据；仅保留全局计数，不留逐人回执。
- 上传并发保护通过 person_storage_operations 租约完成；冻结后拒绝新上传租约，清理器等在途上传结束/过期后才开始对象扫描。PUT 超时 15 分钟，租约 30 分钟。
- Cron 在真正执行对象清理时优先占用该次运行；单纯等待在途上传租约时允许其他人物继续处理。
- 按用户明确要求，声音采样页面、录音、IndexedDB、声音 ZIP 与 ATiLink 声音包完全未改动。

### 测试状态

- Migration 0006 已加入 SQLite 独立 fixture 与实际 SQL/trigger 执行测试。
- 最新完整代码 CI：commit 8a019a8a06eb5e99761943ff3ce5c4c484bf8feb，Actions run 52033171404 成功：118/118 tests pass，独立 HTML build 成功。
- Worker Cron 公平性修复 commit 8a019a8a06eb5e99761943ff3ce5c4c484bf8feb 对应 run 52033171404，需要用最新 Actions 状态确认。
- 文档变更会触发新的 CI；接手时必须重新核对当前 branch HEAD 与最新 run，不要沿用上面的历史 SHA。

### 线上状态与严格边界

- Cloudflare D1 仍只应用迁移 0001–0005；0006 尚未 apply。
- Worker 仍是 Version 21，本轮代码尚未 deploy。
- 没有对真实 Tigris Bucket 发请求，没有真实对象删除，没有真实人物清理。Tigris Bucket 的 Snapshot / Soft Delete / Fork / Object Lock 实际设置仍未知。
- 不修改 main / 上游 / DNS / fishe.qzz.io / Worker Routes / Custom Domain / workers.dev / Preview。
- 不把 CI / SQLite 通过误报成真实 Tigris 或真实 D1 已经通过；真实部署 / 演练必须另行说明并取得用户单独确认。
- ATiLink / AI 服务商数据留存、浏览器本地资料、Cloudflare Logs、D1 Time Travel 和备份恢复边界仍未完全核实。

### 当前工作判断

- 人物级彻底清理主体代码与 Owner 管理界面已完成；剩余工作转为：人工代码审查、真实 Tigris 临时对象联调计划、备份/外部副本边界、匿名化故障诊断和发布前审批。
- 这不代表整个 Cloudflare 网站版已能公开发行。分享链接、公开问卷、多岗位 AI 流水线、结果交付和整体端到端验收仍然是独立的大里程碑。

## 11. 最新验证补充（2026-12-27）

- 人物级清理最新代码/测试提交：43bbec4ad7be5d2000b64f6373324b162c1382f5。
- GitHub Actions run 52033595406：completed / success；119/119 tests pass，独立 HTML build success。
- 新增 SQLite 事务集成测试直接调用生产代码 finalizePersonErasure()，执行它生成的 D1 batch SQL；验证人物关联记录与审计被删除、不同人物的资料保留、global/completed_count 递增一次。
- 该测试使用隔离 SQLite fixture，不访问真实 D1，不执行真实人物擦除。
- 仍保持：真实 D1 仅 applied 0001–0005；migration 0006 未应用；Cloudflare Worker 仍 Version 21；真实 Tigris 未联调；没有部署 / DNS / Route 变更。
- 用户要求声音采样暂缓，`public/voice-studio.js`、录音、IndexedDB、ZIP 和 ATiLink 声音包未修改。

## 12. 最新擦除保护补充（2026-12-27）

- 当前最新代码/测试提交：`d90c101452a3908fe929b6e10efdd1005ae19aa1`；Actions run `52033820601` 成功：120/120 tests pass，独立 HTML build success。
- D1 擦除开始前会读取该人物的 storage_objects 与 ingestion_file_manifest object_key；只要有登记 key 不以 `people/{personId}/` 开头，就 fail closed 并保留 pending，绝不直接删 D1 元数据。
- 真实 Tigris Bucket 仍未联调，真实 D1 migration 0006 未应用，Worker 仍 Version 21。没有真实对象删除、真实人物清理、迁移 apply 或部署。
- 本轮仍不改 `public/voice-studio.js`、声音录制 UI、IndexedDB、ZIP 或 ATiLink 声音包。


## 13. 最新补充：Owner 人物清理管理界面（2026-12-27）

- 只在 `/api/admin/me` 返回 Owner 时显示清理操作；其他管理角色看不到按钮，后端 Owner-only 保护保持不变。
- 管理 UI 要求先阅读不可逆清理范围，再通过浏览器确认框及键入 `ERASE_PERSON_DATA` 双重确认。
- 清理申请受理后，人物显示 pending / “彻底清理中”；名称和备注编辑、资料导入、证据区域会被禁用或收起。详情仍显示人物标题、ID 和顶部摘要统计，可执行操作只剩手动刷新状态。后台全部清理完成后，人物主记录会被删除，列表不再显示。
- Owner 可手动刷新状态：仍查到 pending 时明确表示未完成；人物详情 404 时提示活动档案已移除。
- 因用户已选 A 政策，完成后不保存逐人完成回执；逐人失败原因也不写入持久状态。当前页面无法显示逐人错误原因，若长期 pending，需要后续设计不关联人物身份的运维诊断。
- UI 与测试提交：`edf9d97f0dd5e36f6e1e4c743f9b14c86cbb9390`；Actions run `52034612458` completed / success，head SHA 与提交一致。管理 UI 检查为脚本字符串/语法和 HTML/CSS 结构断言，不是浏览器真实交互 E2E。其后运行时代码验证基准见第 14 节。
- 本轮只更新代码和测试/交接文档；没有 apply migration 0006、deploy Worker、访问真实 Tigris、删除真实对象/人物数据，也未修改 DNS、路由或声音采样功能。
- 下一步优先级：先完成人工代码审查与匿名化故障诊断设计，再讨论真实 Tigris 临时对象验证方案。所有真实环境操作继续单独取得用户授权。


## 14. 本轮文件与代码自检补充（2026-12-27）

- 本轮人工复核发现若干旧文档仍保留“人物级擦除尚未实现 / 管理 UI 未完成”的早期陈述；已在 `DEV_STATUS.md` 标注为历史快照，并同步更新 `IMPLEMENTATION_PLAN.md`、`DATA_VERSIONING_AND_STORAGE.md`、`TIGRIS_INTEGRATION.md` 与本文件。旧章节不删除，避免丢失当时的决策记录，但已注明被后续进度覆盖。
- 运行时代码验证基准 `49cfc9bef18034967e18a7baf3b3c61d90d1eff6` 的 Actions run `52035474973` completed / success，120/120 tests pass、0 fail / skipped，独立 HTML build success；后续更新为文档整理提交。
- 最新 UI 不是完整浏览器验收：CI 只检查脚本包含必要流程、语法可解析及 HTML/CSS 结构；Access 真实登录、按钮交互和真实清理链尚未 E2E。
- pending 详情会保留姓名标题、人物 ID 和顶部摘要统计；操作入口仅剩状态刷新。逐人错误不持久化，匿名化运维诊断仍是后续设计项。
- 交接时请从 GitHub 实时刷新当前分支 HEAD 和最新 CI；本文件只固定记录运行时代码验证基准与最近一次文档同步检查，避免在文档提交中反复自引用更新 SHA。本次更新未应用 migration 0006、未部署 Worker、未访问真实 Tigris，也未修改 DNS、正式域名或声音采样内容。


## 15. 最新 Tigris 安全复核与验收准备（2026-12-27）

- 人工复核发现 XML 列表解析器原先把缺失的 `IsTruncated` 当成 false。已修复为验证正确的 ListBucketResult / ListVersionsResult 根节点、明确的 IsTruncated 布尔值，以及截断页分页 marker；不完整 HTTP 200 响应 fail closed，不会触发 DELETE。
- 测试增加了列表缺字段、截断页缺 marker 和上层人物清理不执行 DELETE 的断言。运行时代码提交 `5dd1f81cc0f60eb0f2b8faabf64c4669f7d12310`，Actions run `52036581886` success：121/121 pass、0 fail / 0 skipped，独立 HTML build success。
- 新增 `docs/PERSON_ERASURE_DIAGNOSTICS.md`：只保留 singleton=global 的累计失败尝试次数，不存时间、personId、文件名、对象 key、hash、requestId 或错误正文。该表/代码/API/UI 尚未实现。
- 新增 `docs/TIGRIS_TEMPORARY_OBJECT_VALIDATION.md`：只读检查 Bucket/Soft Delete/Object Lock/Snapshot/Fork；通过后使用随机测试前缀与合成小对象验证版本、delete marker、Soft Delete purge 和分页续跑。该手册尚未执行，也未对真实 Bucket 发请求。
- 真实 D1 migration 0006 未 apply；Worker 仍 Version 21；没有真实对象/人物清理；无 DNS / 路由 / 正式域名变化。
- 声音采样、录音、IndexedDB、声音 ZIP 与 ATiLink 声音包仍保持原样。
- 新窗口接手时请读上述两份新增文档，并实时核对 GitHub 最新 HEAD / CI 与 Cloudflare 部署状态。

## 16. 全局匿名化清理故障计数实现（2026-12-27）

- 已在 feature/cloud-foundation 分支把 docs/PERSON_ERASURE_DIAGNOSTICS.md 从设计稿落实为代码：扩展未应用的 migration 0006，新增仅含 singleton='global' 与七类累计失败尝试计数的表。
- 清理处理器使用固定错误码 allowlist；每次失败尝试最多递增一个类别。未知供应商错误只计入 unexpected_failures，原始错误文本不会写入诊断表；对象分页续跑、等待在途上传和正常 pending 不计为失败。
- 新增 Owner-only 只读接口 GET /api/admin/person-erasure/diagnostics，仅返回七个聚合整数；管理首页新增独立的全局统计面板，不把诊断放入任何人物详情。
- 测试覆盖计数分类、未知错误脱敏、不同人物共用同一 global 计数行、进度/等待不计失败、migration 单行约束与人物擦除后诊断行保留，以及 API 的 Owner / Access / HTTP 方法保护。
- 当前变更仅是 Git 分支代码、测试和文档；migration 0006 仍未 apply，Worker 仍未 deploy，未请求真实 Tigris、未上传或删除真实对象，未修改 DNS、fishe.qzz.io、Worker Route、Custom Domain、Preview 或声音采样内容。
- 本次提交的 CI 以提交后最新 GitHub Actions 记录为准；交接时重新读取当前 HEAD 和最新 run，不沿用旧的 121/121 成绩作为本次实现的验证结果。

## 17. 离线合成数据清理沙盒（2026-12-27）

- 新增 tests/person-erasure-sandbox.test.mjs：使用操作系统临时目录中的 SQLite 文件加载 test fixture 与未应用 migration 0006，直接调用生产 processPendingPersonErasure() 和对象删除实现；D1 接口仅由本地 Python sqlite3 bridge 模拟。
- Tigris 访问注入 fake fetch，固定 host 为 synthetic-bucket.synthetic.invalid，只模拟 HEAD / ListObjectVersions / version DELETE / Soft Delete purge；拒绝其他主机、PUT 和非预期方法，不调用全局 fetch，不读取 .env 或进程中的部署凭据。
- 演练 27 个合成版本跨多轮清理，确认对象存储清理完成前不执行 D1 最终事务；完成后仅删除目标合成人物及关联数据，旁观人物保留；全局完成/诊断单行保留。
- 故障演练包括 Fork Bucket fail-closed 与 D1 object_key 越界前置拦截；两者都不发起越界 DELETE，诊断只增加相应 global 计数。
- 新增 npm run sandbox:person-erasure，并把沙盒测试并入 npm test / CI；新增 docs/PERSON_ERASURE_SANDBOX.md 说明运行、覆盖和限制。
- 本轮仅增加代码、测试和文档；没有 apply migration 0006、访问真实 D1/Tigris、调用 Worker API、部署、改 DNS / fishe.qzz.io、Worker Route / Custom Domain / Preview，也没有改动声音采样内容。


## 18. 产品优先级修订：公开分享与问卷是核心流程（2026-12-27）

- 用户明确更正：**公开分享链接与参与者问卷提交为高优先级**，不是以后再做的可选功能。项目真正的使用闭环为：Owner 建档并生成链接 → 朋友打开链接填写问卷并提交 → Owner 查看答卷、整理资料并生成/交付人格结果。
- 项目是单 Owner、少量参与者、可能短期运行的网站。精简目标是减少可选后台复杂度，不是删掉公开分享/问卷主流程。
- 第一版应复用现有 52 题 / 204 题问卷题库，Owner 管理分享链接，参与者无需登录/配置 AI；链接支持高熵 token、只存 token hash、撤销、有效期和提交次数上限。
- 现有 migration 0001 已包含 `share_links` 和 `survey_submissions` 表，但当前 Worker 尚无公开链接读取和问卷提交业务路由。表存在不代表流程已经实现。
- 简化后的 MVP 可先用一个服务端默认模型、Owner 主动触发生成；多模型岗位调度、供应商目录、OCR、PDF/ZIP、音频转写和复杂运维自动化均后置。
- 默认不公开生成结果；结果访问需 Owner 明确授权。答卷用途/保存范围需在提交前清楚告知。
- 详见 `docs/IMPLEMENTATION_PLAN.md` 的“产品优先级（2026-12-27 决策修订）”和“阶段 3：公开分享与问卷提交（高优先级）”。
- 本次是产品路线图与交接文档调整，不代表公开分享功能已经实现或部署；不改 Worker 运行时代码、D1 migration、Cloudflare 资源、DNS、声音采样相关文件。


## 15. 最新产品范围确认（2026-12-27：原题库 + 聊天记录 + 统一 Skill）

用户最新明确补充，以下要求覆盖此前关于“公开问卷 MVP 进一步精简”的任何歧义：

- 公开分享问卷必须直接使用原有 SOULPRINT 问卷题库和题目设计：52 题速写版 / 204 题深描版、七个章节、原题序、题干、选项、交互题型与视觉语言都应保留。公开模式只隔离 Owner 管理入口、AI 设置、密钥设置与声音采样管理，不得另做一套缩水问卷。
- 人物详情后台的聊天记录/资料上传功能必须保留并进入首版闭环。现有上传与私有存储、哈希校验、导入任务、TXT / Markdown / JSON 自动提取、证据列表及文件管理均是已有资产，不应删掉或移出产品范围。
- 现有解析边界必须如实说明：聊天 TXT / Markdown / JSON 可自动提取；聊天截图、音频、PDF / ZIP 等目前可能仅保存原始文件，OCR、转写和相应格式解析尚未接入。
- 聊天记录分析和问卷答题分析不是两份交付物；最终生成应同时使用结构化答卷和已提取聊天证据，统一生成一份最终 Skill（并保留原产品的完整/轻量提示词、语感样例和导出格式）。
- 首版可继续采用一个服务端默认 AI 模型与一条清晰生成路径；不能以暂缓复杂 AI 岗位调度为由移除聊天资料上传或只分析问卷。
- 原声音采样相关文件与功能保持不变，除非用户另行授权。
- 当前代码事实：public/questions.js 是原题库；public/engine.js 的生成提示词目前主要围绕 survey 答卷构建；后台上传 UI 在 src/admin/assets.mjs，导入和文本提取在 src/worker.mjs、src/ingestion/extract.mjs 与 src/ingestion/processor.mjs。因此后续需要补的是两类来源汇入最终 Skill 的生成路径，而不是重建上传或问卷。
- 这项要求仅更新产品范围，不代表公开分享、公开答题、统一 Skill 生成已实现或部署。继续只在 Fish-EA/persona-mirror 的 feature/cloud-foundation 分支开发；不改 main、不推上游、不创建 PR、不部署、不 apply migration、不开放公网。


## 16. 原版项目备份位置核验（2026-12-27）

用户希望保留未改动版本作为未来可恢复副本。已只读核对：

- 用户 Fork 的 main 当前仍指向原始基准提交 b480f41f8689e9c34bf22fdd24abb268e967c908；feature/cloud-foundation 是该提交的后代（main 为 merge-base，开发分支领先 335 个提交）。
- 原版关键文件在 main 与开发分支的 Git blob SHA 完全一致：public/questions.js、public/engine.js、public/app.js、public/styles.css、public/voice-studio.js、public/zip.js、public/index.html、README.md。
- 因此 main 已经是完整的未更改版本副本；继续保持只读，不在其中开发。无需在工作树内再复制一套相同文件。
- 用户当前工作继续在 feature/cloud-foundation。如后续需要恢复原版，可从 main 的基准提交取回原文件；本记录不代表已创建额外 release/tag。

## 17. Owner 分享链接管理第一步（开发分支代码）

- 已实现 Owner-only 分享链接创建、列表和撤销 API，以及人物详情管理面板；创建时校验同源请求、问卷模式、有效期与最大提交次数。
- Token 使用 32 字节密码学安全随机值，D1 只保存 SHA-256 hash；原始 token 仅随创建响应一次返回。列表与审计均不包含 raw token 或 hash。
- 新增 migration 0007：share_links.survey_mode（quick / deep，既有记录默认 deep），仅在 Git 分支新增，未在真实 D1 apply。
- 人物详情支持选择问卷版本、有效期、次数上限、查看状态和撤销。页面明确提醒公开访问入口未完成前不要发送链接。
- 公开 /s/:token 页面、公开答卷 API、Owner 查看答卷、统一 Skill 生成均未实现。


## 18. 公开问卷与答卷提交（开发分支）

- 新增 `src/share/question-bank.mjs`，直接加载 `public/questions.js` 原始题库；按原版 `depth` 规则生成 quick/deep 两个模式。CI 验证 quick 52 题、deep 204 题。
- 新增公开页面 `/s/:token` 及同源静态资源；保留原版问卷题目、控件、章节导航和样式，但不加载原版 AI 设置、声音采样、浏览器本地答卷存储或结果生成逻辑。
- 公开 API：`GET /api/share/:token` 返回对应问卷数据；`POST /api/share/:token` 校验答案结构、题目 ID、选项、量表、多选上限和必答题，再保存原始结构化答卷。
- 提交使用单条条件式 INSERT SELECT，在数据库内再次检查撤销、过期、人物 active 状态和剩余提交次数；并发竞争最后一个名额时只能成功一次。
- 新提交记录采用原版导出格式（tool/version/mode/exportedAt/answers），经 share_link_id 归属人物；不接受浏览器传入 person_id。
- 人物详情后台新增 Owner-only 答卷读取接口，附带原题目标签，供后台答卷面板展示。
- 公开页加入提交知情说明与同意勾选；回答在提交前只存在于当前页面内存，不写 localStorage/sessionStorage。
- 代码分支和隔离测试通过不代表公开服务已上线；migration 0007 尚未 apply，Worker 未部署，域名未绑定。用户正式域名 fishe.qzz.io 仍未被触碰。


## 19. Owner 后台答卷查看 UI

- 人物详情增加「参与者答卷」模块，Owner 可展开查看每次提交的问卷版本、提交时间、填写题数和回答内容；原题目标签及题序来自统一题库。
- 答卷查看 API 为 Owner-only；管理员角色无权读取参与者答卷。
- 关闭人物详情时清空当前人物答卷、标签缓存并作废未完成请求，避免跨人物界面残留。
- 分享管理提示已更新：公开问卷页面已接入后，创建的链接可以发给参与者；正式云端可用性仍取决于后续迁移 apply / Worker deploy 的独立确认。


## 20. 统一 Skill 生成（开发分支实现）

- `public/engine.js` 原人格生成提示词、答卷摘要、供应商适配器和输出解析已复用；生成消息扩展为问卷 + chat_evidence 单一上下文。
- `src/ai/persona-generator.mjs` 服务端仅从 Worker env 读取 `SOULPRINT_API_KEY`；默认 `openai` 兼容格式、DeepSeek base URL 与 `deepseek-chat`。不在 D1/浏览器保存或回显 Key。
- Owner-only API：GET/POST `/api/admin/people/:id/generation`。必须有最新有效问卷（原 quick >=24 / deep >=60 答题门槛及必答姓名）、AI 已配置，并指定聊天记录中的本人发言人。
- 模型只收到指定 speaker 的 verified/corrected `chat_text` excerpts；未核验、已排除、其他发言人的内容不作为本人语言样本。常见 PII/credential pattern 进入提示词前脱敏。
- 结果落到 `persona_profiles` / append-only `persona_revisions`，包括完整/轻量提示词、samples、result JSON 与 evidence manifest；person-level audit 不包含 prompt、answer 或证据正文。
- Owner 后台人物详情增加生成面板，显示模型/输入状态、要求选择本人 speaker，提交前确认会发送给 AI 服务商；展示结果并支持复制、Markdown 导出。
- 未新增 migration；未设置 Worker Secret、apply 0006/0007、部署、访问真实 D1/Tigris或打开域名。当前只通过 CI 合成测试/构建验证，不代表真实 AI provider 网络调用已验收。


## 21. 参与者 AI 处理知情同意补充

- 公开问卷介绍页说明数据会提交给创建者，且创建者可能将问卷与核验后的聊天证据发送给后台配置的 AI 服务商；同时提示服务商处理/保留规则可能不同。
- 必选确认框明确同意提交给创建者，并同意创建者为生成最终 Skill 将问卷与其核验的聊天证据发送给后台 AI 服务商处理；未确认前不能开始答题。


## 22. AI 服务连接探针（开发分支实现）

- Owner-only `POST /api/admin/ai/test` 复用现有服务端 Secret 与模型配置，发出原版 engine 的通用 `OK` 消息，不包含人物、答卷或聊天内容。
- 响应不返回密钥或模型输出，只返回 provider/model/responseReceived；测试请求 max output tokens 限制为 16，管理员每小时最多 40 次写操作。
- Owner 生成面板增加 AI 连接测试按钮，未配置密钥时禁用。
- 当前只有模拟 provider 的单元/Worker 测试；真实 Worker Secret 未设置，未部署，未发生真实服务商调用。


---

## 23. 最新执行交接（2026-12-27：D1 迁移 + Cloudflare 发布干跑）

### 当前 Git 状态

- 只在 `Fish-EA/persona-mirror` 的 `feature/cloud-foundation` 分支。
- 最新代码/配置提交：`ea6fd26faead4b8e5493c4a8592ac05084363e48`。
- 本次相关提交链：
  - `a67f7547c22bb5be402f213d3a60181f1314dd2e`：增加 `cloudflare.config.ts`、cf 构建脚本与 CI Worker 构建。
  - `e45477ed27478c6a06ba2df52442bbb7d56fdf02`：声明当前 Worker 已有的 Secret binding 名称，给 `public/` 加 CommonJS package 边界并恢复原题库默认 import。
  - `398fce1c86cd33fe1609b7270d1b2d8c3c865dbc`：添加固定 Wrangler bundler `4.177.0`。
  - `ea6fd26faead4b8e5493c4a8592ac05084363e48`：将 `cf deploy --prebuilt --dry-run` 加入 CI。
- 最新 Actions：run `52054878253`，completed / success，URL：`https://github.com/Fish-EA/persona-mirror/actions/runs/52054878253`。163/163 pass、0 fail、0 skipped；`npm run build` success（standalone HTML 270.1 KiB）；`npm run build:worker` success；Cloudflare deploy dry-run success。
- Worker dry-run 输出上传大小 561.91 KiB（gzip 127.12 KiB），确认 `env.DB -> persona-mirror-dev`。Dry-run 明确 no traffic changes / exits now，没有上传或部署任何 Worker 版本。
- 根 `package.json`：`type=module`、Node >=22.19.0、固定 `cf@1.4.0` 和 `wrangler@4.177.0`，script `build:worker`。新增 `public/package.json` 的 `type=commonjs`，仅改变 Node 对原始 UMD 文件的模块解释边界，不改原始声音/问卷/引擎源码。CI 用 Node 22.19.0。
- `cloudflare.config.ts` 固定 account / Worker `persona-mirror-dev-api` / D1 `persona-mirror-dev`；Cron `*/5 * * * *`；8 个已有 Secret binding 仅声明名称：`ADMIN_OWNER_EMAIL`、`ADMIN_EMAIL_ALLOWLIST`、`STORAGE_PROVIDER`、`STORAGE_BUCKET`、`STORAGE_ENDPOINT`、`STORAGE_REGION`、`STORAGE_ACCESS_KEY_ID`、`STORAGE_SECRET_ACCESS_KEY`。没有写出、读取或上传任何 Secret 值。
- 没有配置 `SOULPRINT_API_KEY`；当前 Worker 代码将其视为可选，不阻塞公开问卷本身。尚未设置真实服务商 Key。

### 当前真实 D1 状态

- 数据库 `persona-mirror-dev` UUID `a3f4a68f-6804-497a-8ae2-e62051468ced`。
- 已验证 `schema_migrations` 现有 0001–0007；0006 SHA-256 `47e00bf17417b87814dbe23ace5f82e56389107f8323624597b7aa4d6b21d59a`；0007 SHA-256 `4659ba134e5f67d4a87080eeb638eaa5b531fe4e0b669a477fd6d97a2d331b24`。
- 0006 读回：`people.erasure_status` / `erasure_requested_at`、`person_erasure_diagnostics`、`person_erasure_metrics`、`person_storage_operations` 与相关 erasure triggers 均存在。
- 0007 读回：`share_links.survey_mode TEXT NOT NULL DEFAULT 'deep'`。
- 迁移前 bookmark：`0000006e-00000000-0000514e-deba0315493bcea24fdf5a84d2c8d0e9`。
- 迁移前 `people`、`share_links`、`survey_submissions`、`ingestion_file_manifest`、`storage_objects`、`ingestion_jobs` 和 `audit_log` 均为 0 条。迁移期间没有人物数据被删除或改写。
- 旧文档章节中“migrations 0006/0007 尚未 apply”是此前真实状态快照；自本次完成后应以本节与新状态文档为准。

### 实际云端 Worker / 入口状态（未部署）

- 当前真实 Worker 仍是 Version 21，Version ID `5266d330-49c1-4d6f-9adc-bf53084b4b4d`，Deployment ID `0c69d409-82f1-4564-a99f-1d34dcd9ec81`。没有部署本次分支新版本。
- `workers.dev` disabled，Preview disabled，Worker Routes / Custom Domains 列表为空；不允许为了赶进度而绕开此边界。
- Cloudflare Access 应用 `Persona Mirror - Development Worker` 及一条 Owner allow policy 存在，但应用的 domain 未配置，登录和请求保护尚未 E2E 验证。
- 当前 Cloudflare 账户查询不到 `qzz.io` Zone，所以无法从此账户直接绑定 `fishe.qzz.io`。本次没有改 DNS、Zone、Route、Custom Domain、workers.dev 或 Preview。
- D1 已更新、Worker 仍是旧版，这两个事实必须同时陈述；D1 migration 通过不等于 Worker 代码已生效。

### Tigris / AI 的真实联调阻塞

- Tigris Secret binding 名称存在，但其值从未读取；未验证连通性、Bucket 配置、上传、版本列举、读回、delete marker、Soft Delete purge 或人物级清理。Snapshot / Fork / Soft Delete / Object Lock / Legal Hold / Retention 状态仍未知。
- 不可通过 Cloudflare R2 API 查询 Tigris；本账户 R2 未启用是另一服务，不要启用 R2 作为绕行。
- 真实 AI Secret `SOULPRINT_API_KEY` 不存在。等用户通过 Cloudflare Dashboard 的 Worker Settings → Variables and Secrets 建立同名 Secret 后，再做真实 OK 探针；不要让用户把值粘贴到聊天或 GitHub。
- 没有真实 HTTP 入口，因此还没有手机公开问卷、答卷提交、Owner 看答卷、聊天 TXT/Markdown/JSON 导入、统一 Skill 保存/导出等端到端验证。

### 仍按原决策执行

- 人物彻底擦除政策 A：彻底删除人物相关原始资料和业务记录；只保留不关联人物的全局匿名计数。
- 不动声音采样室、录音 UI、IndexedDB、声音 ZIP 与 ATiLink 包。
- 只改 fork 开发分支；不改 main/upstream、不建 PR、不合并。
- 不创建或打开公网入口，不绑定 `fishe.qzz.io`，直至完成 Access 保护、AI/Tigris/问卷真实验收并取得单独发布授权。

### 下一次接手从这里继续

1. 先实时核对 feature branch HEAD 与 Actions run，不沿用过时 SHA。
2. 用户在 Cloudflare Dashboard 安全输入 `SOULPRINT_API_KEY`（只录入，不在对话中公开）；设置后做 OK 探针。
3. 确定受 Access 保护的临时开发 URL/入口，之后再部署 Worker；不能直接对外开无保护 workers.dev。
4. 先只读检查 Tigris Bucket 设置，再按 `docs/TIGRIS_TEMPORARY_OBJECT_VALIDATION.md` 使用随机 prefix 和合成对象做真实验收。
5. 最后解决 `qzz.io` Zone/DNS 的实际管理账户归属，再做正式域名/生产入口审批与完整 E2E。


## 本轮交接更新：AI Secret 已接入（2026-12-27）

### 已完成
- Cloudflare Worker Production 环境已存在 `SOULPRINT_API_KEY`，只读 API 核验结果为 binding type `secret_text`；未读取 Secret 内容。
- Dashboard 创建 Version 22 `47368013-9569-4391-bce7-a597cc6f8288`，Deployment `ff237e8a-0fdd-4895-b091-d308fcf005e0` 以 100% 流量指向它。注释是 `Add secret: SOULPRINT_API_KEY`，仅表示 Secret 更新产生新版本，不是 GitHub branch 代码部署。
- Secret binding 配置提交 `673b0e57b69b2dc30d0e4a1d5503a69fa66b56c6` 已在 `cloudflare.config.ts` 加入 `SOULPRINT_API_KEY: bindings.secret()`；随后只进行了交接文档同步。
- CI run `52059098868` success：163/163 tests、独立 HTML 构建、Worker 构建、Cloudflare deploy dry-run 全部通过；dry-run 没有部署或改变流量。
- Access 应用 `Persona Mirror - Development Worker` 当前绑定到 Worker 级目标，Owner-only allow。它保护所有路径，不是只保护后台。
- Account workers.dev 子域已存在，但此 Worker 的 workers.dev 与 Preview 均关闭；当前没有 HTTP 入口，因此尚未运行真实 AI OK 探针。

### 下一轮从这里继续
1. 不重复询问 API Key；不要请求用户把密钥发到聊天。
2. 先设计并验收 Access 路径分层：`/admin*` 与 `/api/admin/*` Owner-only；参与者路径只开放 `/s/*`、`/share/*`、`/api/share/*`，且必须确认其他路径仍被保护。不得把整个 Worker 设为公开 bypass。
3. Access 规则确认后，再使用 `cf` 发布 feature branch 代码；`workers.dev` / Preview 需保持关闭，除非已确认临时入口受保护且得到单独授权。
4. 有了 Owner 可达的受保护入口后，先访问健康检查，再运行无人物数据的 AI `OK` 探针；随后进入 Tigris 只读预检和随机合成前缀验收。
5. 公开分享问卷属于首版核心流程，不能删除或延后；正式域名 `fishe.qzz.io` 和 DNS 保持最后单独审批。

本轮没有部署新 Worker，没有启用 workers.dev / Preview，没有修改 DNS、Worker Route、Custom Domain、D1 或 Tigris，也没有读取任何 Secret 值。


## 最新执行交接补充：临时 Owner-only workers.dev 已启用（2026-12-27）

- 用户已明确授权启用临时 workers.dev 入口。Cloudflare API 更新成功，回读为 `enabled=true`、`previews_enabled=false`。
- 入口：`https://persona-mirror-dev-api.1787931679.workers.dev`。
- 现有 Access 应用 `Persona Mirror - Development Worker` 仍以 Worker 级目标保护 Worker，Owner-only allow policy 仍只匹配 Owner 邮箱；未添加公开 bypass、未更改策略。
- 当前 Worker 仍在运行 Dashboard 添加 `SOULPRINT_API_KEY` 后生成的 Version 22（`47368013-9569-4391-bce7-a597cc6f8288`），尚未部署 feature branch 的新代码。
- 本次无法通过外部探测工具完成匿名 HTTP 登录/拒绝测试；配置 API 读回不等于浏览器 E2E 通过。需 Owner 浏览器实测 Access 登录，以及无登录会话拒绝结果。
- 未启用 Preview URLs，未修改 Worker Routes、Custom Domain、正式域名 `fishe.qzz.io` 或 DNS；没有进行部署、AI 调用或 Tigris 真实对象操作。

### 下一轮从这里继续
1. 打开上方 workers.dev 入口，验证 Access 登录可用。
2. 用无登录会话验证 Access 拒绝访问；任何结果都不要泄露 API Key / Cookie / JWT。
3. 在路径级公开例外策略设计完成前，不能将整个 Worker 公开；管理页面和 `/api/admin/*` 必须 Owner-only，参与者只允许精确访问问卷页面、静态资源和提交 API。
4. 浏览器身份验证完成后，再单独进行开发分支部署审批和无人物数据 AI `OK` 探针。


## 最新执行交接补充：Owner 浏览器健康检查通过（2026-12-27）

- 用户手机浏览器已成功打开临时入口的 `/healthz`，返回 JSON：`ok=true`；`database=connected`；`objectStorage.configured=true`；`provider=tigris`；`reason=null`；`adminApi=cloudflare_access_and_email_allowlist_required`。
- 这证明当前浏览器会话可到达开发 Worker，当前活动版本的 D1 状态为 connected。
- 不能把 `objectStorage.configured=true` 当成真实 Tigris Bucket 网络验收；上传/读回/版本列举/删除/purge 均尚未测试。
- 未提供无登录浏览器测试结果，所以匿名请求被 Access 拒绝这一负向边界仍待核实。
- 当前 Worker 活动流量仍指向 Dashboard 创建的 Version 22；feature branch 代码尚未部署。真实 AI OK 探针尚未运行。

### 下一轮从这里继续
1. 先取得 Owner 对开发 Worker 部署 feature branch 新代码的单独确认，再进行部署。
2. 部署后重测 `/healthz`，再使用 Owner-only API `POST /api/admin/ai/test` 发送不含人物数据的通用 OK 消息。
3. Tigris 按独立验收手册先只读核对 Bucket 设置；没有确认 Snapshot/Fork/Soft Delete/Object Lock/Legal Hold 状态前，不做任何写入或删除。
4. 匿名拒绝测试待完成；公开分享问卷是核心流程，不能通过整站公开或关闭 Access 来绕过。


## 最新交接：部署授权已取得，但部署操作受工具传输能力阻塞（2026-12-27）

### 授权
- 用户已明确授权将当前 `feature/cloud-foundation` 开发分支部署到 Cloudflare 开发 Worker `persona-mirror-dev-api`。
- 授权范围不包括正式域名 `fishe.qzz.io`、DNS、Preview URLs、正式发布或公开参与者入口。

### 部署前验证
- 分支代码提交：`a9913d35a063aecbe27aee99ccb594d11f2c6c72`。
- GitHub Actions：`52060073728` completed / success，163 项测试、独立 HTML、Worker 构建与 `cf deploy --prebuilt --dry-run` 全部成功。
- Worker 构建产物 `cloudflare-worker-build` 已生成，保留 1 天；bundle 原始大小 575,396 bytes。
- 配置已确保 `workersDev: true`、`previewUrls: false`。线上 D1 UUID `a3f4a68f-6804-497a-8ae2-e62051468ced`、9 个 Secret binding（含 `SOULPRINT_API_KEY`）和 Cron `*/5 * * * *` 已只读核对。
- Cloudflare Builds API 返回该 Worker 无 Build configuration（12040），触发器列表为空。

### 执行结果（必须如实陈述）
- **未部署**：当前执行会话无法把本地 575,396-byte bundle 无损传输给 Cloudflare multipart upload；一次上传准备长度检查失败，且请求在校验之前被阻止，没有发出上传请求。
- 当前 Cloudflare 100% 流量仍指向 Dashboard Secret 更新生成的 Version 22：`47368013-9569-4391-bce7-a597cc6f8288`；Deployment `ff237e8a-0fdd-4895-b091-d308fcf005e0`。
- 没有新 Worker Version，没有流量切换；没有 AI OK 探针、真实 Tigris 对象操作或公开问卷 E2E。
- 这不是缺少用户授权或 CI 未通过；是当前工具会话不能直接使用本地仓库构建产物和固定 `cf` CLI。不要用旧版 Wrangler、手工片段或不完整的脚本上传冒险替代。

### 下一次操作
在已登录目标 Cloudflare 账户的仓库终端，对 `feature/cloud-foundation` 执行：

```sh
git checkout feature/cloud-foundation
git pull --ff-only
npm ci
npm run build:worker
npx cf deploy --prebuilt
```

成功后先复核活动 Version / Deployment、D1/Secret bindings、5 分钟 Cron 与 Owner-only Access；再测 `/healthz` 和无人物资料的 `POST /api/admin/ai/test`。正式域名与公开参与者访问继续单独审批。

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
