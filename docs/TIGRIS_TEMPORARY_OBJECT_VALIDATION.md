# Tigris 临时对象验收运行手册

状态：**验收方案，尚未执行。** 本手册只计划验证一个随机、合成、可识别为测试用途的对象前缀。当前没有向真实 Bucket 发请求，也没有执行真实对象删除。运行前必须另行获得 Owner 的明确授权。

## 1. 验收范围

目标是验证 `feature/cloud-foundation` 中的 `src/storage/object-operations.mjs`：

- Bucket HEAD 检查能否正确识别 Snapshot 状态与 Fork 拓扑；
- ListObjectsV2、ListObjectVersions 的 prefix、URL 编码与分页结果是否符合真实 Tigris 响应；
- Snapshot Bucket 的旧版本和 delete marker 能否按 versionId 删除；
- Soft Delete 开启时，已删除版本能否通过独立视图列出并按 versionId purge；
- Soft Delete 明确关闭时，代码能否识别供应商的“未启用”响应，而不是误判未知错误；
- 分批上限与重复调用能否最终清空测试前缀；
- 任何权限、拓扑、分页、XML 或配置状态不明确时，流程是否 fail closed。

本验收不应用 D1 migration 0006，不创建真实人物档案，不调用人物级 `POST /api/admin/people/:id/erase`，不部署 Worker，不执行 Bucket 配置变更。

## 2. 必须遵守的边界

- 首选独立、私有、无真实业务数据的 Tigris 测试 Bucket；若只能使用项目现有 Bucket，必须只使用一个随机测试前缀，且验收前确认该前缀为空。
- 绝不使用朋友或真实人物的 personId、文件名、内容、哈希或任何业务数据。
- 测试对象内容仅使用少量随机生成的纯文本字节。
- 不创建 Bucket snapshot、不创建 Fork、不执行 restore / merge、不启用或关闭 Soft Delete / Snapshot / Object Lock / Legal Hold，不调整 retention、lifecycle 或权限。
- 不对 Bucket 做全量 ListObjects，不读取或下载任何现有业务对象。
- 不把 Access Key / Secret 写入仓库、脚本参数、聊天或 CI；凭据只允许在 Owner 控制的本地环境变量或受保护的本地工具配置中使用。
- 任何未预期状态或失败都必须停止；不得换用范围更大的删除命令进行“补救”。

## 3. 只读预检

### 3.1 确认目标 Bucket 与 Soft Delete

在 Owner 自己的终端执行只读查询：

```sh
tigris buckets get "$STORAGE_BUCKET"
```

记录在本地验收笔记中的只有：
- Bucket 名称是否为预期项目 Bucket；
- Soft Delete 是 Enabled 还是 Disabled；
- 若 Enabled，当前 retention 天数。

不要执行 `tigris buckets set`。官方 CLI 的 `buckets get` 会显示 Soft Delete 状态；保留期范围为 7–90 天，默认首次启用时为 7 天。Soft-deleted 数据在 purge 或保留期清理前仍占存储用量。

### 3.2 确认 Object Lock

执行只读查询：

```sh
tigris buckets object-lock get "$STORAGE_BUCKET"
```

本轮建议采用保守门槛：**若 Object Lock 已启用、存在默认 retention、Legal Hold 情况不清楚，或查询结果不明确，就停止真实删除测试。** 不要通过启用 / 关闭 Object Lock 来迁就测试。Tigris 的 Object Lock 保护对象版本；锁定版本使用 versionId 删除会被拒绝，而且启用后不能关闭。

### 3.3 确认 Snapshot / Fork

在 Tigris Dashboard 只读查看 Bucket Type（Regular / Snapshot），并由项目代码调用 `inspectTigrisBucket()` 执行 HEAD 检查。

- 若代码判断 `forkTopologyDetected=true`，停止；当前人物擦除实现对 Fork 拓扑 fail closed。
- Dashboard 所见 Snapshot 状态与 HEAD 返回状态不一致或无法确认时，停止。
- 不创建 Snapshot 来“试一下”；Snapshot 会对整个 Bucket 创建时间点状态，不是单对象测试操作。

预检结果必须明确四项：目标 Bucket、Regular/Snapshot、Soft Delete 状态及 retention、Object Lock 状态。任何一项未知都不进入写测试。

## 4. 测试前缀与空目录确认

使用专门的合成测试 ID，例如：

```text
__tigris-acceptance-<随机 UUID>
```

对应对象前缀：

```text
people/__tigris-acceptance-<随机 UUID>/
```

该 ID 必须由本轮随机生成，不得复用真实人物 ID。写入前只对这个精确 prefix 执行：
- ListObjectsV2；
- 若 Bucket 是 Snapshot，再执行 ListObjectVersions；
- 若 Soft Delete 已启用，再执行 Soft Delete 版本视图查询。

三个视图中只要有任何对象、版本或 delete marker，立即停止并换一个全新随机 ID。不得删除或覆盖已有内容。

## 5. 合成对象构造

仅在只读预检通过、Owner 已明确授权后执行。

写入两个很小的随机文本对象，例如 `probe-a.txt`、`probe-b.txt`，内容只含随机 nonce，不包含人物资料。

- **Regular Bucket：** 分别 PUT 两个不同 key。不要先删除它们，让项目清理函数执行 live object 删除。
- **Snapshot Bucket：** 对 `probe-a.txt` PUT 两次不同的随机内容，以形成多个对象版本；对 `probe-b.txt` PUT 一次，再执行一次不带 versionId 的普通 DELETE，以生成 delete marker。之后由项目清理函数处理全部版本和标记。
- 若 Soft Delete 开启，项目清理函数在处理普通版本 / delete marker 后，还必须枚举独立 Soft Delete 视图并 purge 每个已删除版本。
- 若 Soft Delete 关闭，必须观察到供应商明确返回“Soft Delete 未启用”的标准响应；只有代码按明确关闭分支返回 complete 才算通过。任何其他状态都视为不明确并失败关闭。

Tigris 文档说明：Snapshot Bucket 的普通 DELETE 会创建 delete marker，旧版本仍可访问；按 versionId 删除才会处理指定版本。Soft Delete 的独立列表需要 `ListObjectVersions` 携带 `X-Tigris-Soft-Delete: true`，永久 purge 必须同时指定 versionId 和该 header。

## 6. 执行项目清理函数

由本地受控测试 harness 直接调用 `erasePersonStoredObjects()`，使用刚生成的合成测试 ID，且将 `maxDeletes=1`，以验证分批续跑。

- 每次调用只允许处理该随机前缀。
- 每轮返回 `complete=false` 时继续调用同一测试前缀，最多 20 轮。
- 任何 `ok=false`、错误码、请求超时、未预期 HTTP 状态或异常分页标记出现时，立即停止。
- 不调用 `finalizePersonErasure()`，不向 D1 写入或删除任何内容。
- 不允许对真实项目 Bucket 运行批量人物清理 Cron。

如果失败后仍留下测试对象，保留这个随机前缀作为本地调查定位值；不要用其他更宽范围的 CLI 命令清理。先确认失败原因与剩余对象，再在单独授权下针对该精确随机前缀处理。

## 7. 清理后验证

只有清理函数报告 complete 后，才执行以下只读核验：

1. 该测试 prefix 的 ListObjectsV2 结果为空，且 `IsTruncated=false`。
2. 若 Snapshot，ListObjectVersions 结果为空，且 `IsTruncated=false`；没有残留版本或 delete marker。
3. 若 Soft Delete Enabled，Soft Delete 版本视图为空，且 `IsTruncated=false`。
4. 清理函数报告的 Snapshot / Soft Delete 状态与预检记录一致。
5. 没有执行 D1、Worker 部署、Bucket 配置变更或其他 prefix 的对象操作。

只有所有视图都明确为空，才记录 Tigris 临时对象验收通过。仅收到 DELETE 204、普通列表为空或 UI 显示 deleted，都不够证明版本和 Soft Delete 视图为空。

## 8. 停止条件

出现任一条件立即停止：
- Bucket 名称/账户不匹配；
- Object Lock、默认 retention 或 Legal Hold 状态未知或启用；
- Soft Delete 状态/retention 未确认；
- Snapshot 状态与代码 HEAD 检查不一致；
- 检测到 Fork / merge source；
- 随机测试前缀非空；
- List 响应缺少根节点、IsTruncated、必要分页 marker 或 prefix 不匹配；
- 权限拒绝、非预期 HTTP 状态、请求超时、删除失败或 Soft Delete 响应不明确；
- 超过 20 次仍未完成；
- 清理后任一对象/版本/Soft Delete 项仍残留。

停止后不允许：
- 自动扩大删除 prefix；
- 改 Bucket 设置；
- 自动重试其他删除 API；
- 应用 migration 0006；
- 部署 Worker；
- 触发真实人物擦除。

## 9. 验收记录模板

仅在本地保存不含凭据和业务人物信息的结果：

| 项目 | 结果 |
|---|---|
| 测试 Bucket（名称） | 本地记录 |
| Bucket Type | Regular / Snapshot |
| Soft Delete | Enabled / Disabled + retention |
| Object Lock | Disabled（否则停止） |
| Fork | 未检测到 |
| 测试前缀 | 随机合成 ID |
| 创建对象/版本 | 预期数量 |
| 分批清理轮数 | 数字 |
| live objects 残留 | 0 |
| Snapshot versions / markers 残留 | 0 / 不适用 |
| Soft Delete versions 残留 | 0 / Disabled |
| D1 / Worker / DNS 变更 | 无 |

不得把测试前缀、对象 key 或测试报告写入应用的长期审计表；它们只用于本地验收记录。

## 10. 官方参考

- [Tigris Soft Delete](https://www.tigrisdata.com/docs/buckets/soft-delete/)
- [Tigris Snapshots and Forks](https://www.tigrisdata.com/docs/buckets/snapshots-and-forks/)
- [Tigris Object Lock](https://www.tigrisdata.com/docs/buckets/object-lock/)
- [Tigris S3 API compatibility](https://www.tigrisdata.com/docs/api/s3/)
