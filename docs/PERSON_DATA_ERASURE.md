# 人物资料彻底清理政策与实现设计

状态：**政策 A 已确认；人物级清理主体代码（migration 0006、Worker 冻结与 Cron、Tigris 对象/版本清理、D1 原子擦除）及 Owner 管理界面已提交到 `feature/cloud-foundation`，代码验证 CI 通过。最近文档同步的 CI 也通过。真实 D1 尚未应用 0006，Worker 仍 Version 21，真实 Tigris 尚未联调，因此还不能对真实人物执行清理。

适用仓库：`Fish-EA/persona-mirror`  
适用开发分支：`feature/cloud-foundation`  
记录日期：2026-12-27

## 1. 已确认的产品政策

当人物本人要求彻底删除与自己有关的资料时，项目尊重其选择，执行**人物级彻底清理（person data erasure）**。

完成后，活动主系统中不得继续保留能识别该人物或还原其资料的内容，包括：

- 原始上传文件及其对象存储对象；
- 文件名、SHA-256、对象 key、上传清单和文件清理状态；
- 已提取的证据、上下文、来源信息及证据修订历史；
- 人格档案、生成结果、提示词、样例和人格修订历史；
- 分享链接、链接令牌哈希、问卷答案、提交结果；
- 导入任务、任务结果、任务事件、文件事件和关联记录；
- 该人物及上述关联对象对应的应用审计记录；
- 清理任务自身携带的姓名、人物 ID、文件 ID、对象 key、错误详情等可识别信息。

完成后只允许保留**不关联任何人物的全局汇总计数**，用于确认系统累计完成过多少次清理。不得保存每个人一条的清理凭证、人物 ID、姓名、文件名、内容、哈希或可反查的映射。

当前实现采用异步清理：Owner 的申请接口先返回 `202 pending`，表示人物已冻结、但清理尚未完成；Cron 在后续周期清理 Tigris 对象/版本，全部完成后再提交 D1 原子擦除。Owner 手动刷新时，仍存在人物记录就显示 pending；人物记录返回 404 时，界面提示该人物已从活动管理系统移除。按政策 A，不保存逐人完成回执。全局计数不是单个人物的证明文件。

## 2. 与现有功能的区别

以下行为不能被称为彻底清理：

| 现有/计划操作 | 实际含义 |
|---|---|
| 归档人物 | 仅从默认列表隐藏；证据和人格历史仍在 |
| 删除原始文件 | 只删除 Tigris 原始对象；证据、来源摘要和修订仍在 |
| 删除单条证据 | 只影响指定证据；人物的其他资料仍在 |
| 人物级彻底清理 | 删除该人物在项目主系统中的全部关联资料及关联审计记录 |

不得将归档、软删除或原始文件删除误报为彻底清理。

## 3. 当前数据库关系与需要清理的范围

当前 schema（migration 0001–0005）涉及：

1. `people`：人物主记录。
2. `persona_profiles`、`persona_revisions`：人格档案和历史版本。
3. `evidence_items`、`evidence_revisions`：证据及不可变修订。
4. `share_links`、`survey_submissions`：分享链接和问卷提交。
5. `ingestion_jobs`、`ingestion_job_events`：导入任务与任务事件。
6. `ingestion_file_manifest`、`ingestion_file_events`：原始文件清单与文件事件。
7. `storage_objects`：对象存储元数据。
8. `audit_log`：管理员操作审计。
9. 未来新增的任何人物相关表、缓存、搜索索引或外部处理结果。

当前数据库的外键多数是 `ON DELETE NO ACTION`，不是自动级联删除。清理必须显式盘点并按依赖顺序执行，不允许直接删除 `people` 后假设其他数据会自动消失。

当前证据 provenance 已包含 fileId、SHA-256、记录序号、分块序号；TXT / Markdown 另保留行号。这些字段对来源追溯有用，但彻底清理时也属于必须移除的关联数据。


## 3.1 当前代码中的实际数据入口（第一轮盘点，2026-12-27）

本节根据当前 `feature/cloud-foundation` 分支代码检查，不把未来表结构误认为已上线功能。

### Cloudflare Worker 当前实际写入入口

当前 Worker 管理端路由（`src/worker.mjs`）：

- `POST /api/admin/people`：创建人物主记录。
- `PATCH /api/admin/people/:id`：修改人物名称/备注。
- `POST /api/admin/people/:id/archive`、`/restore`：归档/恢复（不删除资料）。
- `POST /api/admin/people/:personId/evidence/:evidenceId/revisions`：修改证据、追加 revision 和审计。
- `POST /api/admin/people/:personId/imports`：创建导入任务和文件 manifest。
- `POST /api/admin/people/:personId/imports/:fileId/upload`：上传原始文件到 Tigris，并写入 D1 对象元数据、事件和审计。
- `POST /api/admin/imports/claim`：领取任务并建立租约。
- `POST /api/admin/people/:personId/imports/:jobId/heartbeat`、`/complete`、`/fail`、`/cancel`、`/retry`：更新任务状态、事件和审计。
- `POST /api/admin/people/:personId/imports/:fileId/delete`：删除单个原始文件，不删除已生成证据。
- `POST /api/admin/people/:personId/erase`：本轮新增的 Owner-only 冻结入口；要求同源请求及 `confirmation: "ERASE_PERSON_DATA"`，将人物状态设为 pending、取消 queued/running 导入任务并撤销现有分享链接。该入口**只开始冻结，不执行对象存储或 D1 彻底删除**。

另外，`scheduled()` 每 5 分钟处理待删除原始对象的重试、过期任务租约恢复，并最多自动处理一个可执行的文本导入任务。这些后台路径也必须尊重人物冻结状态，不能只保护浏览器 API。

当前 Worker **没有**人物公开分享、问卷提交、人格生成发布或 public survey submit 路由。虽然 D1 已预留 `share_links` 和 `survey_submissions` 两张表，但当前 Worker 源码没有读写它们的业务路由。将来实现时必须把它们加入人物清理范围和写入冻结测试。

### 当前 D1 表按归属分类

**人物直接关联或可通过外键追溯的资料表：**

- `people`：人物名称、备注。
- `persona_profiles`、`persona_revisions`：人格档案、完整/轻量提示词、生成结果、语感样例和历史版本。
- `evidence_items`、`evidence_revisions`：证据正文、上下文、来源 provenance 和修订快照。
- `ingestion_jobs`、`ingestion_job_events`：任务状态、结果、错误码和过程事件。
- `ingestion_file_manifest`、`ingestion_file_events`：文件名、SHA-256、MIME、对象 key、上传/删除状态和文件事件。
- `storage_objects`：人物关联的对象存储元数据。
- `share_links`、`survey_submissions`：当前 schema 已建立，但 Worker 业务路由尚未接入。

**全局/管理员数据，不应因删除一个人物而删除：**

- `schema_migrations`：数据库迁移历史。
- `admin_users`、`admin_sessions`：管理员身份与会话。
- `api_rate_limits`：管理员 API 限流计数。
- `model_catalog`、`ai_role_assignments`：全局模型目录与岗位配置。

### Tigris 对象存储

- 当前上传对象 key 的格式是 `people/{personId}/imports/{fileId}/{sha256}`，可以按人物前缀定位。
- 原始文件逐文件操作仍使用单 key 的 PUT / HEAD / DELETE；另有 `erasePersonStoredObjects()` 专用于人物级清理，已在开发分支实现按人物前缀列举、版本 / delete marker 遍历与删除、Soft Delete 独立枚举和 purge、分批续跑。**这些实现尚未向真实 Tigris Bucket 发请求验证，也尚未部署。**
- Tigris 官方 S3 API 文档列出 `ListObjectsV2`（含 prefix / pagination）和 `ListObjectVersions` 支持；Soft Delete 文档说明 `ListObjectVersions` 可按 prefix 分页返回已删除版本，即使 Bucket 未启用传统 versioning。这是供应商能力，不代表当前项目代码已接入或真实网络验收通过。
- Tigris Soft Delete 是 Bucket 级设置。若启用，普通对象 DELETE 会进入可恢复的已删除状态；保留期可设 7–90 天，首次启用默认 7 天，期间仍占用存储。永久清除需要按每个 deleted version 的 versionId 执行专门 purge（`DELETE ?versionId=...` 并带 `X-Tigris-Soft-Delete: true`）；普通 DELETE 成功不等于永久清除。
- 若 Bucket 是 Snapshot 类型，Tigris 文档说明其版本能力已启用；不带 versionId 的普通 DELETE 会创建 delete marker，较早版本仍可能保持可读。可用 ListBuckets + `X-Tigris-Snapshot: {bucket}` 列举快照，并用 ListObjectsV2 + `X-Tigris-Snapshot-Version` 检查特定快照内容。对具体 object version 执行 version-aware DELETE，官方说明会从 Bucket 与所有快照中一起移除该版本；若 Soft Delete 同时启用，该版本还需按 Soft Delete 流程永久 purge。Object Lock / retention / legal hold 也可能拒绝删除或限制提前清除。
- **当前实际 Bucket 是否启用 Soft Delete、Snapshot、Object Lock / Legal Hold、保留期分别是什么，尚未检查。** 不得假设启用或未启用。
- 人物清理不能只遍历 D1 manifest：需枚举 live objects、deleted versions、启用时的快照版本，并与 manifest、`storage_objects` 交叉核对，覆盖 D1 未登记的孤立对象。每个分页游标都必须处理完毕。
- Tigris 真实网络 PUT / GET / DELETE、ListObjectsV2、ListObjectVersions、永久 purge 与快照级清理尚未验收。官方能力列表不是本项目端到端测试证明。

### audit_log 的当前归属问题

当前 `audit_log` 只有 `actor_id`、`action`、`target_type`、`target_id`、`details_json` 和时间字段，没有独立的 `person_id`，也没有指向业务目标的外键。不得靠搜索 `details_json` 中的文本来判断归属。

当前代码使用的目标类型可按下列规则追溯：

- `target_type='person'`：`target_id = people.id`。
- `target_type='evidence_item'`：通过 `evidence_items.id = target_id` 取得 `person_id`。
- `target_type='ingestion_job'`：通过 `ingestion_jobs.id = target_id` 取得 `person_id`。
- `target_type='ingestion_file'`：通过 `ingestion_file_manifest.id = target_id` 取得 `person_id`。

当前运行时的审计动作包括人物创建/更新/归档/恢复、证据校正/核验、导入登记、任务领取/成功/失败/重试/取消，以及文件上传/删除/重试。处理器自动完成任务时也会写入 `ingestion_job` 类型审计。

未来应新增明确的 `person_id` 归属字段，并为每种 target_type 建立可验证的回填规则。遇到未知 target_type、目标已缺失或无法唯一关联的历史行时必须停止并人工处理，不能猜测归属。临时清理请求只允许删除其 person_id 匹配的审计行；全局审计和其他人物审计仍由触发器保护。

## 3.2 参与者设备上的本地资料（不在 Cloudflare D1 / Tigris）

当前前端（`public/app.js`）保存以下浏览器数据：

| 浏览器位置 | 键/数据库 | 内容 | 当前清除能力 |
|---|---|---|---|
| localStorage | `soulprint.survey.v1` | 当前问卷答案、章节、进度 | 现有问卷重置逻辑会移除 |
| sessionStorage | `soulprint.result.v1` | 最近一次生成结果 | 现有问卷重置逻辑会移除；关闭标签页也会结束会话 |
| localStorage | `soulprint.voice.speaker.v1` | 声音样本署名 | 目前没有统一清理流程 |
| IndexedDB | `soulprint-voice-v1` / `clips` | 录音或上传的音频 Blob 和元数据 | 有「清空全部音频样本」，目前是整库清空，不支持可靠的逐人物选择 |
| localStorage | `soulprint.ai.v1` | AI 服务商、Base URL、模型等个人设置 | 非人物答卷资料；默认应保留 |
| sessionStorage | `soulprint.key.v1` | 用户自己输入的 AI API Key | 属于配置持有者的密钥，不应被人物清理程序擅自删除 |

当前 `clearEverything()` 只移除问卷答案和最近结果，没有同时清除声音署名及 IndexedDB 音频；声音样本有另一套独立清空操作。当前浏览器数据没有和 D1 的 personId 绑定，所以服务端无法远程精确定位并清理某个参与者设备上的记录。

后续应提供清晰的「清除本设备上的 SOULPRINT 个人资料」操作和说明。若设备被多人共用，由于当前声音库没有可靠的逐人物索引，只能在用户明确知情后清空整套本地声音库，不能声称只删了其中某一个人的数据。下载到 Downloads 等位置的 ZIP / TXT / JSON 文件也需要设备持有人自行删除；网站不能远程删除。

## 3.3 AI 服务商与 ATiLink 本地副本（项目不能直接代删）

- **未来分享链接流程的目标架构：** 答题者只填写问卷，不负责配置或选择 AI 服务商、Base URL、模型或 API Key。整个网站由一个 Owner（用户本人）运营；Owner 在同一管理后台配置 AI 服务商、密钥、模型目录和默认策略，并在创建人物/分享链接时决定使用项目默认策略或单链接策略覆盖。朋友只作为答题者，不存在独立的“分享者”运营角色或管理员申请流程。后台根据 OCR、聊天分析、证据汇总、人格生成和结果复核等岗位自动选择模型。密钥只存在服务端。详见 `docs/AI_PROVIDER_AND_ROLE_ROUTING.md`。
- **当前代码必须与目标架构区分：** `public/app.js` / `server.mjs` 的独立 SOULPRINT 使用模式仍允许单机使用者自行配置 AI 服务商；当前 Cloudflare Worker 尚无公开分享/问卷提交/人格生成路由。这条独立模式不是未来分享链接的正式数据流。
- 未来分享流程中，由唯一 Owner 配置、并由后台实际选中的 AI 服务商会接收完成对应任务所需的答卷/资料和提示词。项目应在提交前明确说明；供应商的数据留存、训练使用和删除流程依其政策，项目不能仅凭删除本地 D1 来删除供应商侧副本。
- ATiLink 嵌入模式的 `/api/toolbox/persona/chat`、`/api/toolbox/voice/save` 和 `/api/toolbox/voice/opendir` 由 ATiLink 外部服务提供，不属于本仓库的 `server.mjs` 或当前 Cloudflare Worker 路由。README 记载声音 ZIP 会保存到 ATiLink 安装目录的 `state/voice_packs`，并在 `state/usage.jsonl` 记录用量。由于 ATiLink 服务端实现不在本仓库，本项目尚不能验证其实际保存字段或提供自动清理。
- 通过浏览器下载、ATiLink 保存或交给第三方声音克隆/AI 服务的文件和副本，必须在清理说明中列为外部副本；不能谎称 Worker 已经删除。

因此，A 政策的产品完成标准应分层表达：
1. 项目控制的云端主存储（D1 + Tigris）清理完成；
2. 参与者设备本地资料已由本人/设备持有人清理，或明确说明尚未清理；
3. AI / ATiLink / 其他第三方副本由相关账户持有人按供应商流程处理，项目不把未验证的外部删除说成已完成；
4. 供应商备份和平台日志在其可验证保留期限到期前，不宣称立即消失。

云端主存储清理成功只能报告「项目云端主存储已清理」，不能无条件宣称「互联网上所有副本均已删除」。


## 4. 推荐的分阶段清理流程

### 阶段 A：发起、确认、冻结

- 只能由 Cloudflare Access + 应用 Owner-only 验证后的 Owner 发起。
- 在界面明确显示人物名称、资料范围和不可逆后果；Owner 必须再次明确确认。
- 创建临时清理请求，并将人物标记为 `erasure_pending`。
- 立即阻止该人物的新资料登记、上传、任务领取、证据写入、档案生成、分享链接创建和其他会新增资料的操作。
- 撤销该人物的所有分享链接，阻止新的问卷提交。
- 取消 queued / running 任务并废弃租约令牌。处理器最终写入证据前必须再次确认人物仍处于 active 状态且租约有效，避免与清理并发时写回新证据。
- 在开始对象删除前，建立完整的对象清单；不能只依赖当前 UI 显示的活动文件。

冻结状态必须阻止所有入口，而不只是隐藏管理界面。任何遗漏的 API 或定时任务都需要测试覆盖。

### 阶段 B：清理 Tigris 原始对象

- 首先只读检查真实 Bucket 类型与设置：Regular / Snapshot、Soft Delete 是否启用及 retention window、Object Lock / Legal Hold / 默认 retention；未核实前不得假设普通 DELETE 是硬删除。
- 通过 `ListObjectsV2` 按 `people/{personId}/` 列举 live objects，处理全部分页；再用 `ListObjectVersions` 列举相应前缀的 deleted / historical versions，处理 KeyMarker / VersionIDMarker 等分页游标。
- 与 D1 的 `storage_objects`、`ingestion_file_manifest` 清单交叉核对；清单中有而实际存储不存在、实际存储有但 D1 无记录、同一 key 有多个版本，都要形成明确处理分支。
- 若 Soft Delete 已启用，普通 DELETE 只表示进入可恢复删除状态。必须按版本 ID 对每个已删除版本做不可逆永久 purge，并确认 purge 结果；重复请求和 404 需区分“版本本来不存在”与“尚有其他版本”。
- 若 Bucket 为 Snapshot 类型，先列举快照并检查目标对象是否存在于历史快照。普通无 versionId DELETE 只创建 delete marker，不会清除旧版本；按 versionId 删除对象版本才会从 Bucket 与所有快照中移除该版本。若 Soft Delete 开启，则还需对已软删除版本执行 permanent purge。若供应商无法验证快照范围或 purge 结果，不得报告永久清理完成。
- 若 Object Lock / retention / legal hold 阻止删除，应停在等待状态，显示安全错误码与供应商限制；不得绕过法定保留，也不得先删 D1 清单。
- 删除采用有界批次与可恢复重试；暂时失败时保留临时清理请求状态和安全错误码，不得提前报告完成。
- 只有确认 live objects、所有相关 deleted versions、所有快照副本均已清理，才进入数据库最终清理。
- Tigris 真实 PUT / GET / DELETE、列表、版本 purge 与快照清理尚未验收；实现前必须先用不含个人资料的临时对象验证全链路。

### 阶段 C：删除 D1 人物资料（单个受控事务）

建议在新增迁移中建立临时 `person_erasure_requests` 状态表，记录 personId、当前阶段、重试状态和安全错误码。该表只在清理过程未完成时存在。

最终数据库清理应在一个原子 D1 batch / 事务中完成，按实际外键依赖检查后，显式删除：

1. `survey_submissions`；
2. `share_links`；
3. `evidence_revisions`；
4. `evidence_items`；
5. `persona_revisions`；
6. `persona_profiles`；
7. `ingestion_file_events`；
8. `ingestion_job_events`；
9. `ingestion_file_manifest`；
10. `ingestion_jobs`；
11. `storage_objects`；
12. 该人物关联的 `audit_log`；
13. 临时清理请求；
14. `people` 主记录。

列表是当前 schema 的初步依赖顺序；实现前必须重新读取迁移和所有外键，补入此后新增的关联表。若任何一步失败，D1 事务必须整体回滚，清理请求保留并能重试。

### 审计日志的窄范围例外

当前 `audit_log`、`evidence_revisions`、`persona_revisions`、`ingestion_job_events`、`ingestion_file_events` 等由触发器保护为不可修改/删除；`ingestion_file_manifest` 也禁止物理删除。

这些保护是默认安全规则，不能整体取消。

为了满足已确认的 A 政策，建议：
- migration 新增明确的 `person_id` 审计归属字段，并为现有 audit rows 按 `target_type/target_id` 做可验证的回填；
- 所有未来人物相关审计写入必须填入正确 `person_id`，不得依赖自由文本 `details_json` 搜索来判断归属；
- 将现有不可删除触发器改为**仅当该人物存在有效、Owner 发起的清理请求且正处于数据库清理阶段**时，允许删除属于该人物的相关行；
- 未关联人物的全局审计记录、其他人物的记录和普通管理员请求仍然禁止删除；
- 测试必须证明：没有清理请求时删除被拒绝；请求属于人物 A 时不能删除人物 B 的记录；清理完成后保护触发器仍阻止普通删除。

如果现有历史审计记录无法可靠地归属到人物，不能猜测或扩大删除范围；应先单独调查并补齐归属策略。

### 阶段 D：匿名汇总与完成

- D1 最终清理事务成功时，只增加一个全局汇总计数，例如 `privacy_erasure_metrics.completed_count`。
- 汇总表不得保存 personId、requestId、时间明细、姓名、文件名、对象 key、哈希或逐人记录。
- 不保留每个人一条的清理历史、随机回执 ID 或“匿名化后仍可关联”的映射。
- 清理请求及其所有事件/错误详情随最终清理一并删除。
- 接口只在对象删除和 D1 事务均确认成功后报告「主系统资料清理完成」。

## 5. 并发、失败恢复与安全要求

- 清理请求必须幂等；同一人物不能并行运行多个清理流程。
- 清理开始后，所有管理写 API、上传接口、scheduled() 处理器都必须尊重人物冻结状态。
- 不能仅靠前端隐藏按钮来保护数据。
- 删除对象失败时继续保留任务状态并指数退避；不能先删 D1 清单再失去对象 key。
- D1 最终清理与匿名计数更新必须原子提交。
- 清理任务的错误只记录安全错误码，不记录原始内容、文件名、对象 key、人物姓名或可识别 ID。
- 需要测试任务处理、上传完成、文件删除重试和清理流程之间所有重要竞争条件。
- 不能为了清理而禁用所有 append-only 保护；例外必须限定到单一人物和单次 Owner 授权流程。

## 6. 备份、平台日志和“彻底”的边界（尚待确认）

删除活动 D1 与 Tigris 当前对象，不自动证明所有备份和平台日志也立即消失。

已查到的供应商规则（2026-12-27 核对）：
- D1 Time Travel 对当前 `version=production` 的数据库可用；Cloudflare 官方说明 Workers Free 保留最近 7 天、Workers Paid 保留 30 天。实际账户计划尚未确认。Time Travel 恢复是破坏性操作，会原地覆盖数据库；恢复到擦除发生前的时间点可能重新带回该人物资料。
- Tigris Soft Delete 若启用，保留期为 7–90 天（首次启用默认 7 天）；普通 DELETE 后对象仍可恢复、仍占用存储，并在保留期后异步清理。永久 purge 可按 versionId 发起，但不可撤销。
- Tigris Snapshot Bucket 中，普通在线删除不会影响既有快照；必须单独永久移除对应的对象版本。Bucket 类型、软删除、快照和 Object Lock 当前配置均未知。
- 当前 Cloudflare Worker 的 Workers Logs / Traces 已开启并持久化，采样率 10%，query-string redaction 已开启。Cloudflare 官方说明 Workers Logs 最长保留 7 天；Invocation Logs 包含请求 URL / path / headers（请求 body 不包含），query-string redaction 只移除 query string；部分 ID / header 通过启发式规则脱敏，不能把它视为绝对匿名化。
- 当前 Worker 源码没有 `console.log/warn/error/info/debug` 自定义日志语句；这不关闭平台 Invocation Logs。未来错误处理不得把人物姓名、文件名、对象 key、正文或个人 ID 写入错误/日志。
- 任何未来外部监控、分析、缓存、搜索索引或第三方处理商保存的数据仍须单独盘点。

应用日志必须避免输出人物 ID、文件名、对象 key、证据文本或请求正文。供应商无法立即逐条擦除的备份，应明确标为等待供应商保留期到期；在此之前不得向用户声称所有副本已立即消失。

如果旧备份能够恢复已删除资料，恢复演练必须有阻止旧资料重新进入活动系统的方案。不能用一个仍能反查到人物的所谓“匿名墓碑”悄悄绕开 A 政策；这一冲突需要在设计备份恢复方案时公开讨论。

**候选方案（尚未决定）：** 在不保存 personId / 删除对象映射的前提下，只维护一个全局「最早安全恢复时间」水位，放在不会随 D1 Time Travel 回滚的控制面记录中。每次人物擦除后推进该水位，拒绝把生产 D1 恢复到该时间之前。它不告诉系统删了谁，但会缩短旧数据恢复窗口；同时它超出“只保留汇总计数”的最简留存政策，必须在实施前向用户解释并取得确认。若不接受该水位，就需要采取更严格的恢复限制，不能恢复到可能含已擦除资料的时间点。

## 7. 当前实施状态（2026-12-27）

### 已完成的代码实现（仅在 feature/cloud-foundation，尚未部署）

- [x] 产品政策：选择 A，尊重人物彻底删除其资料的请求；不保留逐人回执，只保留无关联信息的全局计数。
- [x] 完成第一轮代码盘点：Worker 写入入口、Cron 路径、D1 关联表、审计目标类型、浏览器本地数据及 AI / ATiLink 外部副本边界。
- [x] Migration 0006：加入人物 active/pending 状态、人物关联写入冻结触发器、受控 revision / event / audit 删除例外、全局清理计数，以及进行中上传租约表。
- [x] Owner-only 冻结 API：同源校验、明确确认值、重复请求幂等；冻结后撤销分享链接、取消排队/运行的导入任务。
- [x] 为人物编辑、归档/恢复、导入登记、文件上传/删除、任务状态接口及 Cron 处理加入冻结检查。
- [x] Tigris 清理模块：按人物前缀列举对象；Snapshot 桶按 versionId 删除对象版本和删除标记；Soft Delete 视图单独枚举并按 versionId purge；分批处理和失败时保留 pending 状态。
- [x] 对 Tigris Fork / 权限拒绝 / 不完整列表等情况 fail closed；在 D1 清理前对账 storage_objects 和文件清单 key，发现不属于当前人物前缀的旧 key 时暂停处理，不会先删除数据库元数据而留下对象。实际 Bucket 配置未核实前不更改任何设置。
- [x] D1 最终擦除：在一个 D1 batch 事务里按外键依赖顺序删除审计、问卷/分享、任务/文件事件、证据和修订、人格和修订、文件清单、对象元数据、任务、上传租约及人物行；只递增全局计数。
- [x] 并发上传保护：上传开始前登记短期操作租约，冻结后不再允许新租约；清理器等待旧租约结束/过期后才枚举 Tigris。Tigris PUT 有 15 分钟请求超时，租约 30 分钟。
- [x] Cron 每次最多处理一个 pending 人物、每轮最多清理 25 个对象/版本；未完成时保留 pending 并在后续周期重试。
- [x] 自动化测试：Owner / Origin / 幂等 / 跨人物隔离 / 上传租约等待 / Tigris 列表、版本、删除与 purge / D1 删除顺序 / SQLite migration 触发器行为；另以项目实际生成的 D1 batch SQL 在 SQLite 事务中执行，验证人物关联记录全部清除、其他人物记录保留且全局计数只增加一次，并验证非预期对象 key 会阻止最终擦除。
- [x] 最新完整代码 CI：commit d90c101452a3908fe929b6e10efdd1005ae19aa1，run 52033820601 成功；120 项测试全部通过，独立 HTML build 通过。
- [x] 后续 Cron 公平性小修：等待未完成的上传租约时允许其他人物的导入继续；清理器真正开始对象枚举后仍独占该次 Cron 的处理槽。该修复包含在 52033171404 的成功 CI 中。

### 尚未完成 / 仍不可宣称已经可以擦除真实人物资料

- [x] 当前 Worker 小修（commit 8a019a8a06eb5e99761943ff3ce5c4c484bf8feb）对应 CI run 52033171404 已完成并成功。
- [ ] Migration 0006 尚未应用到真实 D1；已应用的 0001–0005 不得修改。
- [ ] 当前 Cloudflare Worker 仍是 Version 21；本轮代码尚未部署。
- [ ] 尚未向真实 Tigris Bucket 发起测试请求；Snapshot / Soft Delete / Fork / Object Lock 的实际设置仍未核实。模拟 S3 测试和 SQLite 测试不等于真实 Bucket 联调。
- [ ] 尚未执行真实人物资料清理；没有删除真实对象或 D1 记录。
- [x] 已加入 Owner-only 管理 UI：清理前二次确认并键入 `ERASE_PERSON_DATA`；提交后显示 pending / 冻结状态，收起编辑、导入和证据入口；可手动刷新状态。档案从活动管理系统中消失时，页面提示已移除，但不创建逐人完成回执。
- [ ] 不保留逐人清理失败详情符合 A 政策；后台持续失败时页面只能显示仍 pending，不能显示逐人错误原因。匿名化运维诊断与长期卡住的排查入口仍待设计。
- [ ] ATiLink 服务端、AI 服务商留存、Cloudflare Logs、D1 Time Travel / 备份恢复边界仍需专项核实。
- [ ] 参与者本地问卷/结果和声音样本处于浏览器或设备侧；当前没有按人物划分的声音库隔离能力，不能声称云端擦除等于删除所有设备或第三方副本。
- [ ] 经用户单独授权后，才会应用迁移、进行真实 Tigris 临时对象验收或部署 Worker；真实人物清理仍需逐次明确授权。

**重要实现边界：** 代码已具备“冻结 → 等待进行中的上传 → 分批清理 Tigris 对象/版本 → D1 原子擦除”的处理路径，但上述只是分支代码与隔离测试结果；由于迁移未应用、Worker 未部署、真实 Tigris 未联调，当前线上环境不具备本轮新清理流程。

**声音采样范围：** 按用户要求，本阶段不修改声音采样室、录音页面、IndexedDB、声音 ZIP 导出或 ATiLink 声音包；它们保持现状，另行排期。


## 8. Owner 管理界面补充（2026-12-27）

- 已在 `feature/cloud-foundation` 增加 Owner 身份读取；非 Owner 不显示人物彻底清除入口。
- 申请前先展示清除范围和备份 / 平台日志 / 第三方副本边界，随后要求输入完整确认短语 `ERASE_PERSON_DATA`，再调用现有同源保护 API。
- 进入 pending 后，人物在列表中显示“彻底清理中”；详情页禁用名称/备注编辑，隐藏导入与证据工作区。可执行操作只剩清理状态刷新；页面仍显示人物标题、ID 和已有汇总数字，便于 Owner 确认当前档案。
- 状态检查仍返回 pending 时，界面明确表示“尚未完成”，不把持续待处理误报为成功或失败；档案 404 时关闭详情并刷新列表，告知活动档案已移除。
- 根据政策 A，清理完成后不保存逐人完成回执，因此界面不会保留逐人“已完成”历史卡片。长期 pending 也不保存逐人错误详情；当前只能提示尚未完成，匿名化运维诊断设计稿已建立（`docs/PERSON_ERASURE_DIAGNOSTICS.md`），但全局计数表、更新代码、只读 API 和管理页仍未实现。
- 前端/Worker 管理页检查覆盖 Owner identity gate、确认短语、清理状态入口、HTML/CSS 结构和脚本语法；UI/测试提交 `edf9d97f0dd5e36f6e1e4c743f9b14c86cbb9390` 的 run `52034612458` completed / success。随后运行时代码验证基准 `49cfc9bef18034967e18a7baf3b3c61d90d1eff6` 的 run `52035474973` 亦成功，120/120 tests pass，独立 HTML build 成功。这里不是浏览器真实点击 E2E。
- 本次仅提交代码与文档：没有 apply migration 0006、部署 Worker、向真实 Tigris 发请求、删除真实对象或人物资料，也没有改 DNS / 路由。声音采样相关文件仍未修改。


## 9. 最新运行时代码与 CI 复核（2026-12-27）

- 最近一次完整运行时代码验证基准：`49cfc9bef18034967e18a7baf3b3c61d90d1eff6`；GitHub Actions run `52035474973` completed / success，日志确认 `npm test` 120/120 通过、0 fail、0 skipped，`npm run build` 成功（`dist/soulprint.html`）。其后的提交仅更新文档，没有更改运行时代码。
- 这轮检查未发现 Worker / 迁移 / 存储核心代码被误改；最近代码变更集中在管理资源、Worker 管理页断言与进度文档。
- CI 对管理 UI 的检查是脚本内容断言、JavaScript 语法解析和 HTML/CSS 结构断言；没有真实浏览器交互测试，也没有真实 Tigris / D1 / Worker 部署验证。


## 10. Tigris 列表 fail-closed 修复与后续验收方案（2026-12-27）

- 人工代码审查发现：原 XML 解析器在 HTTP 200 响应缺少 `IsTruncated` 时，会把缺失值按 `false` 处理，可能将不完整列表误判为空列表。
- 已在 `src/storage/object-operations.mjs` 增加列表文档根节点、明确 `IsTruncated=true|false` 和截断页必要 marker 校验。无效正文、缺失截断标记或缺少分页 marker 均返回安全错误，人物清理流程停止，不会继续删除或最终提交 D1 擦除。
- 新增测试覆盖普通对象列表、对象版本列表与人物清理调用链：即使 HTTP 200，只要 XML 不完整就 fail closed，且不会发出 DELETE。
- 修复及测试提交：`5dd1f81cc0f60eb0f2b8faabf64c4669f7d12310`；Actions run `52036581886` completed / success，121/121 tests pass、0 fail / 0 skipped，独立 HTML build success。
- 新增匿名化诊断设计稿 `docs/PERSON_ERASURE_DIAGNOSTICS.md`，明确仅使用单行 global aggregate、无时间戳和逐人标识；该设计尚未进入 migration / Worker。
- 新增真实 Tigris 临时对象验收手册 `docs/TIGRIS_TEMPORARY_OBJECT_VALIDATION.md`。它要求先只读核验 Bucket / Soft Delete / Object Lock / Snapshot / Fork，再使用随机测试前缀；手册未执行，真实 Bucket 请求仍为 0。
- 当前真实 D1 0006 仍未应用、Worker 仍 Version 21、无真实对象/人物删除、无 DNS 或声音采样变更。
