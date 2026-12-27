# 数据版本管理与对象存储方案

## 代码版本

- GitHub 仓库只使用用户自己的 Fork：`Fish-EA/persona-mirror`。
- 所有开发进入 `feature/cloud-foundation` 等功能分支。
- 每一批变更有独立 commit；阶段验收后才考虑合并到 `main`。
- 数据库结构通过 `migrations/*.sql` 进行版本化；已应用的迁移登记在 D1 的 `schema_migrations`，不在现有迁移上直接改内容，而是追加新迁移。

## 用户数据版本

- 人格档案每次生成、人工编辑、恢复或导入，都新增一条 `persona_revisions`，不覆盖旧版本。
- 证据条目被校正时，新增 `evidence_revisions`。
- 两张 revision 表有数据库触发器阻止 UPDATE/DELETE。
- `persona_profiles.current_revision_id` 只负责指向当前发布版本；恢复旧版本时，创建一条新的 restore 修订并切换当前指针，不删除较新的历史。
- `audit_log` 记录管理员对档案、证据、模型和分享链接的关键操作，并禁止原位修改或删除。

## 数据库灾难恢复

Cloudflare D1 Time Travel 在 Workers Free 计划默认保留最近 7 天，Workers Paid 计划为 30 天。它适合应对错误迁移、误删除或批量更新事故，但恢复会覆盖当前数据库状态，因此只能由管理员在确认时间点和影响范围后执行。

D1 Time Travel 不是长期档案历史的替代品。应用级 revisions 用于用户日常回滚；Time Travel 用于整库故障恢复。后续仍应定期导出数据库到独立存储，形成跨账户备份。

**隐私擦除注意：** Cloudflare 官方文档当前说明 Workers Free 的 D1 Time Travel 保留 7 天，Workers Paid 保留 30 天；本项目账户计划尚未核实。恢复到擦除之前的时间点会原地覆盖数据库，可能重新带回被删除人物的数据。实施 A 政策前，必须决定如何禁止不安全的旧时间点恢复。

Cloudflare Workers Logs 当前配置为持久化、10% 采样、query-string redaction 开启。官方说明最长保留 7 天；Invocation Logs 含请求 URL/path/headers，不含请求 body。Query-string redaction 不会自动清理路径中的标识符，也不替代应用日志脱敏。

## 原始文件对象存储

### Tigris（账户与 Worker Secrets 已配置；真实网络验收待完成）

官方公开的免费额度为每月：
- 5 GB 标准存储
- 10,000 次写入类请求
- 100,000 次读取类请求
- 免费额度范围内无出网流量费

官方页面标注开始使用无需信用卡。Tigris 提供 S3 兼容接口，端点为 `https://t3.storage.dev`，可通过变更 endpoint 与凭据切换供应商。

注意：
- Tigris 超出免费额度后可能产生费用；在配置付款方式前不要启用超额写入。
- 新用户注册、账户验证、可用区域和当时的免费额度应以注册页面及账户控制台为准。
- 原始聊天记录、截图和音频是隐私数据；bucket 必须保持私有。
- 浏览器不应持有 S3 长期密钥；后端发放短时、单对象、限时上传/下载 URL。
- 文件使用不可复用的 UUID 对象键，不原位覆盖。数据库只存对象 key、哈希、大小、MIME 与来源元信息。
- 对原始档案文件建议启用应用侧加密或至少服务端加密，并为删除、保留期和人工导出设计流程。

### 备选

- Supabase Storage：免费层官方列出 1 GB 文件存储和 5 GB 出网；免费项目若一周不活跃会暂停。支持 S3 兼容 API，但 S3 versioning 语义尚未支持。适合小规模试验，不作为首选档案库。
- Storj：提供 30 天免费试用、25 GB Object Mount 试用额度，但正式标准计划有最低月费；不适合作为长期零成本默认方案。
- Backblaze B2：注册页面称无需信用卡，且价格较低，但需要进一步确认账户启用及付费使用的实际方式；作为后备，不在未确认付款限制前接入。

## Tigris 配置入口补充

用户在当前 Tigris 控制台中未找到此前提及的设置，因此项目不再要求反复搜索。按官方文档，Soft Delete 位于 Bucket Settings / Data Management；Snapshot 是 Storage Settings 的 Bucket Type；Object Lock 依赖 Snapshot/对象版本，已有 Bucket 通常通过 CLI/API 启用，Console 的开关主要在创建 Bucket 时出现。实际配置继续标记未知，后续优先通过只读查询核实，绝不擅自启用/修改。

- <https://www.tigrisdata.com/docs/buckets/soft-delete/>
- <https://www.tigrisdata.com/docs/buckets/snapshots-and-forks/>
- <https://www.tigrisdata.com/docs/buckets/object-lock/>

## Tigris 版本、软删除和快照

- Tigris Soft Delete 是 Bucket 级设置；启用时普通 DELETE 会生成可恢复版本，保留期 7–90 天（首次启用默认 7 天），期间仍占用存储。
- Tigris Snapshot Bucket 会启用对象版本能力；不带 versionId 的普通 DELETE 只创建 delete marker，旧版本仍可能可读；按 versionId 删除会从 Bucket 与所有快照中清除该版本。若 Soft Delete 启用，还需按 Soft Delete purge 流程永久清除。快照可通过 ListBuckets + `X-Tigris-Snapshot` 列举，指定快照内容可通过 ListObjectsV2 + `X-Tigris-Snapshot-Version` 检查。
- 官方 S3 API 支持 ListObjectsV2 / ListObjectVersions（含前缀与分页能力）；`feature/cloud-foundation` 已加入人物前缀枚举、Snapshot 版本 / delete marker 清理、Soft Delete 枚举与 purge 的代码路径（`src/storage/object-operations.mjs`）。这些能力尚未向真实 Bucket 发请求验证，也尚未部署到当前 Worker。
- 当前 Bucket 是否启用 Soft Delete、Snapshot、Object Lock / Legal Hold 尚未核实。单次 DELETE 成功不能被理解为永久擦除。Object Lock 依赖 Snapshot/对象版本；官方文档说明已有 Bucket 通常先启用 Snapshot，再通过 CLI/API 启用 Object Lock，Console 开关主要出现在创建 Bucket 时。
- 参考：<https://www.tigrisdata.com/docs/buckets/soft-delete/>、<https://www.tigrisdata.com/docs/snapshots/>、<https://www.tigrisdata.com/docs/api/s3/>.

## 目前状态

- D1 开发数据库已建立，初始 schema 将通过迁移文件应用。
- 用户已确认 Tigris 账户、私有 Bucket 和访问凭据准备完成；Cloudflare Worker 中已存在对应 Secret binding 名称。
- 只核对 Worker Secret 名称，不读取或回显密钥值。
- Worker 已实现 Tigris S3-compatible 的流式上传、签名 GET、删除、校验和重试逻辑，并已部署到开发 Worker。
- 仍未完成真实 Tigris PUT / GET / DELETE 网络验收；模拟 S3 测试不等于真实存储验收。
- R2 未启用；不假定有可用付款方式。
