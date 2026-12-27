# 人物级清理：匿名化故障诊断设计

状态：**已在 feature/cloud-foundation 分支实现，尚未部署。** migration 0006 尚未应用；真实 D1、Worker 与 Tigris 均未变更。本文同时记录实现约束和验收要求。

## 1. 设计目标

解决后台 Cron 持续重试但 Owner 无法判断系统性故障类别的问题，同时继续遵守项目已确认的政策 A：

- 只允许保留无法关联到任何人物的全局汇总计数。
- 不记录 personId、姓名、requestId、文件名、对象 key、哈希、内容、版本 ID、精确时间、逐人回执或映射。
- 不把 Tigris 原始错误正文、响应 body、URL、查询参数、请求头或异常堆栈写入数据库、管理接口、浏览器持久存储或平台日志。
- 不尝试回答“是哪一个人物失败了”。管理页人物卡片仍只显示 pending；诊断面板只显示整个系统的累计错误尝试次数。

## 2. 建议的全局计数模型

建议新增一张只含单行的表，例如 `person_erasure_diagnostics`：

| 字段 | 含义 |
|---|---|
| `singleton` | 固定值 `global`，主键且 CHECK 限制只能是 global |
| `configuration_failures` | 存储未配置、非 Tigris、Bucket 检查失败等尝试次数 |
| `bucket_topology_blocks` | Fork / 不支持的 Bucket 拓扑阻止清理的次数 |
| `inventory_scope_blocks` | D1 登记 key 或存储列表 key 超出预期人物前缀而停止的次数 |
| `listing_failures` | 列表拒绝、XML 不完整、分页标记缺失、Soft Delete 状态无法确认等次数 |
| `object_delete_failures` | live version 删除、普通对象删除或 Soft Delete purge 失败次数 |
| `database_failures` | D1 最终擦除事务无法完成的次数 |
| `unexpected_failures` | 无法归入上述类别的内部失败次数 |

每个字段都是非负整数，默认 0。表只允许 `singleton='global'` 一行，不增加时间戳、最新错误、操作 ID 或逐人关联字段。已有 `person_erasure_metrics` 仍只保存全局完成次数；诊断计数与完成计数分开，避免改变已定义的完成统计语义。

**计数含义：** 这是失败的 Cron 尝试次数，不是失败人物数。一个待处理人物若连续重试 8 次，可能使某个计数增加 8。不能把该数字展示为“有 8 个人失败”。

不设置逐人重置、逐人详情或“查看失败对象”入口。全局计数默认单调累计；若未来确需清零，也必须作为单独的全局运维决定，不通过人物详情操作。

## 3. 错误分类映射建议

| 全局类别 | 当前代码可归入的安全错误码示例 |
|---|---|
| configuration_failures | `storage_not_configured`、`tigris_storage_required`、`storage_bucket_inspection_unavailable`、`storage_bucket_inspection_rejected` |
| bucket_topology_blocks | `storage_fork_topology_requires_manual_review` |
| inventory_scope_blocks | `storage_object_key_outside_person_prefix_requires_review`、`storage_listing_prefix_mismatch` |
| listing_failures | `storage_version_listing_failed`、`storage_object_listing_failed`、`storage_soft_delete_listing_failed`、`storage_soft_delete_listing_unverified`、`storage_version_listing_invalid`、`storage_object_listing_invalid`、`storage_listing_key_encoding_invalid` |
| object_delete_failures | `storage_version_delete_failed`、`storage_object_delete_failed`、`storage_soft_delete_purge_failed` |
| database_failures | `person_erasure_not_pending`、最终 D1 batch 失败 |
| unexpected_failures | `storage_erasure_failed`、`person_erasure_processing_unavailable` 等未识别错误 |

映射必须是 allowlist。不能把供应商返回的任意 `Code` 或 `Message` 直接当作诊断字段；未知值一律归入 `unexpected_failures`。

## 4. 何时计数

在单次 `processPendingPersonErasure()` 的最外层完成错误分类后，只递增一个全局类别计数：

- 每次真实失败尝试最多增加一个计数，避免同一失败在 storage 与 Worker 两层重复计算。
- 等待在途上传租约不计为失败。
- 因对象数超过单次批量上限而正常返回 `complete=false` 不计为失败。
- 列表分页正常、已成功清除一批对象并等待下个 Cron 周期，不计为失败。
- 单纯还处于 pending 不计为失败。
- D1 无法访问时，计数更新本身也可能失败；因此诊断计数是 best-effort，不能当作完整审计账本。

计数更新 SQL 只能写固定的 `singleton='global'` 行，并接收一个由代码枚举产生的类别常量。不得向诊断写入函数传递 personId 或任何对象标识。

## 5. 管理界面规则

建议增加独立的 Owner 全局“清理运维统计”区域，不放在某个人物的详情卡片内部。

面板只显示上述累计计数，并在标题下明确写：

> 这些是整个系统的失败重试次数，不是失败人物数量；不会显示或保存具体人物、文件或对象信息。

人物详情仍只显示：
- 人物处于“彻底清理中 / pending”；
- 清理尚未完成；
- 可以手动刷新状态。

不得根据某一类别计数推断当前选中的人物发生了该错误。也不得向人物详情 API 增加 `lastError`、`failureReason`、`lastAttemptAt` 等逐人字段。

## 6. 测试要求

实现时至少覆盖：

1. 每种允许错误码只递增对应的一个全局计数。
2. 未知错误码只递增 `unexpected_failures`，不写入原始字符串。
3. pending 等待、批量续跑和正常空目录不递增失败计数。
4. 同一轮失败不重复递增多个类别。
5. 数据库中只有 `singleton='global'` 一行；表字段中不存在 personId、时间、对象 key、文件名、哈希或 requestId。
6. 多个不同人物的失败只影响同一全局计数行；无法通过计数表还原人物数或操作顺序。
7. 诊断读取 API 只返回聚合数字，并且仍受 Owner / Cloudflare Access 保护。
8. 清理完成后删除人物行和关联资料，不删除或修改全局诊断行。
9. 端到端沙盒必须使用临时 SQLite、合成对象列表和不可路由的 synthetic.invalid 主机名；禁止读取部署凭据或调用真实网络。

## 7. 实施边界与待复核问题

- Migration 0006 尚未应用；若决定采用本方案，可以在真实 apply 前把单行诊断表纳入未应用的 0006，再重新跑 SQLite migration 与 D1 batch 测试。
- 若 0006 已经应用，必须新增后续迁移，不能修改已应用迁移。
- 分支实现已增加 migration 0006 中的 person_erasure_diagnostics 单行计数表、清理任务失败分类与 best-effort 更新、GET /api/admin/person-erasure/diagnostics Owner-only 只读接口，以及管理首页独立统计面板。真实 D1 尚未 apply，Worker 尚未 deploy，因此线上尚不可用。
- 全局计数无法定位具体 pending 项。如果需要“当前故障的精确根因”，就会与不保留逐人可关联诊断之间产生冲突；必须先向 Owner 公开说明并重新确认政策，不得暗中增加逐人日志。



## 8. 当前实现说明

- 数据表仅有 singleton='global' 这一行和七个非负整数计数列；主键与 CHECK 约束阻止出现第二个有效 singleton，触发器阻止删除该全局行。
- Worker 仅在一次清理尝试确定失败类别后递增一个计数。计数 SQL 只包含固定列名和 singleton='global'，没有人物 ID 或对象标识参数。
- API：GET /api/admin/person-erasure/diagnostics。必须先通过 Cloudflare Access 和管理员白名单，且应用层再次要求 Owner；只返回七个聚合整数。其他管理员、未认证请求和非 GET 方法均被拒绝。
- 管理页面中的“清理运维统计”独立于人物详情显示；提示文字明确说明数字代表失败尝试次数，不是失败人物数量。人物卡片和人物详情 API 不增加错误原因、最后尝试时间或逐人诊断字段。
- 计数更新为 best-effort；D1 故障可能导致计数本身无法增加。计数不是完整审计账本，也不能用来定位某个人物。
- 当前提交只改变分支代码、测试和文档，不会 apply migration 0006、部署 Worker、调用真实 Tigris 或更改 DNS / 域名 / 路由。
