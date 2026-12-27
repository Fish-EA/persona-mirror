# Tigris 接入实现与安全说明

## 选择与额度

Tigris 官方价格页（2026-12-26 检查）列出每月免费层：
- 5 GB 标准存储
- 10,000 次 Class A 请求
- 100,000 次 Class B 请求
- 出网不收费
- 无需信用卡即可开始使用

官方 S3 endpoint：https://t3.storage.dev；Tigris 的区域值使用 auto。

参考：
- https://www.tigrisdata.com/pricing/
- https://www.tigrisdata.com/features/

## 集成设计

- Worker 保存 Tigris Access Key ID 与 Secret Access Key，作为 Worker Secrets。
- D1 只保存对象 key、哈希、MIME、大小、所属档案、提供商名称，不保存访问密钥或可公开的长期 URL。
- Worker 使用 AWS Signature Version 4 为单个对象生成短时预签名 URL。
- 预签名 URL 仅由 Worker 在服务端内部调用 Tigris；当前浏览器不直接取得 Tigris 预签名 URL。浏览器只向同源 Worker 上传请求体，Worker 流式转发到 Tigris。
- 当前 Worker 内部 PUT 签名有效期最多 5 分钟，HEAD / DELETE 最多 2 分钟；这些签名不暴露给浏览器。
- Bucket 保持私有；不启用公共访问，不在前端放 S3 凭据。
- 对象键使用服务端生成的 UUID 路径，不直接使用用户提供的原始文件名。
- 上传后由 Worker 校验对象大小、MIME、哈希及用户权限，再更新 D1 元数据。
- 原始聊天资料、截图和音频视为敏感数据；不写入应用日志、不进入 Git、CI 工件或公开 URL。
- 上传链接泄露的影响范围由过期时间、单对象路径和方法限定；不能把预签名 URL 当长期分享链接。

## 当前实际状态

- 用户已确认 Tigris 账户、私有 Bucket 和访问凭据准备完成。
- Cloudflare Worker Secret 列表已确认存在：STORAGE_PROVIDER、STORAGE_BUCKET、STORAGE_ENDPOINT、STORAGE_REGION、STORAGE_ACCESS_KEY_ID、STORAGE_SECRET_ACCESS_KEY，以及管理员配置 ADMIN_OWNER_EMAIL、ADMIN_EMAIL_ALLOWLIST。
- 管理员 Owner 与邮箱白名单均限制为用户指定的唯一邮箱；不在仓库文档中记录具体地址。
- Secret 值不可读取；没有将任何凭据写入 Git、D1 或对话。
- 目前只完成配置存在性检查；尚未执行真实 Tigris API 请求、测试对象上传或下载。不能据此宣称存储已端到端可用。
- src/storage/provider.mjs：验证 S3-compatible / Tigris 环境配置。
- src/storage/s3-presign.mjs：使用 Worker Web Crypto 实现 AWS SigV4 预签名 GET/PUT。
- tests/storage-provider.test.mjs：配置校验、签名 URL、有效期、路径与密钥泄漏测试。
- Worker 尚未开放预签名 URL API。管理员登录、分享链接授权、配额/大小限制、内容校验完成前不得增加面向用户的签发接口。

## 后续接入步骤

1. 先完成 Cloudflare Access 策略和管理员邮箱白名单。
2. 部署受保护的管理员 API，并确认非管理员请求无法访问。
3. 在管理员 API 内增加无个人数据的对象存储连通性检测。
4. 再测试一个随机命名、无个人信息的临时对象上传/下载，并验证删除。
5. 测试通过前，不接收朋友的真实素材。
6. 不启用按量超额自动购买或付费升级。

## 原始对象删除与人物彻底清理的差别（2026-12-27 核对）

- 原始文件逐文件删除使用的 `deleteStoredObject()` 仍只对单个 object key 发送标准 S3 DELETE；这条 API 的 `deleted` 不能作为人物级永久擦除证明。
- 另有一条仅存在于 `feature/cloud-foundation`、尚未部署的 `erasePersonStoredObjects()` 路径，已实现人物前缀对象枚举、Snapshot 版本 / delete marker 处理、Soft Delete 独立枚举与 purge，以及分页分批续跑；异常配置、Fork、权限拒绝和不完整列表会 fail closed。
- 上述人物级清理路径尚未向真实 Bucket 发起网络请求；Bucket Snapshot / Soft Delete / Fork / Object Lock / Legal Hold 实际配置仍未知。
- Tigris 官方 S3 API 支持 ListObjectsV2（prefix / pagination）、ListObjectVersions 及 version-aware delete。
- Tigris Soft Delete 由 Bucket 级设置控制。若启用，普通 DELETE 会变成可恢复删除；保留 7–90 天，首次启用默认 7 天。已删除对象在保留期内继续占用存储。永久清除必须按每个 deleted version 的 versionId 调用 purge，并带 `X-Tigris-Soft-Delete: true`。
- Snapshot Bucket 启用了对象版本能力；不带 versionId 的普通 DELETE 只创建 delete marker，旧版本仍可能可读。按 versionId 删除会从 Bucket 与所有快照中清除该版本；若 Soft Delete 启用，还需使用专门的 Soft Delete purge。可以用 ListBuckets + `X-Tigris-Snapshot` 列举快照，并用 ListObjectsV2 + `X-Tigris-Snapshot-Version` 检查快照内容。Object Lock / Legal Hold / retention 也可能拒绝永久删除。Object Lock 依赖 Snapshot/对象版本，不是所有 Regular Bucket 都有的通用设置；Tigris 官方文档说明已有 Bucket 通常需先启用 Snapshot，再通过 CLI/API 启用 Object Lock，Console 的 Object Lock 开关主要在创建 Bucket 时出现。
- 当前没有检查实际 Bucket 的 Soft Delete、retention、Snapshot、Object Lock / Legal Hold 配置；也没有真实 Tigris 网络验证。不得把单文件删除 API 返回 `deleted` 当成永久擦除证明。
- 人物级清理需列举 `people/{personId}/` 下所有 live objects、deleted versions 和快照副本，再与 D1 manifest / storage_objects 对账；分页未完成、孤立对象未处理或永久 purge 未确认时不得完成。

参考官方文档：
- S3 API 兼容性表：<https://www.tigrisdata.com/docs/api/s3/>
- Soft Delete 与永久 purge：<https://www.tigrisdata.com/docs/buckets/soft-delete/>
- Snapshots：<https://www.tigrisdata.com/docs/snapshots/>

## 配置项可见性说明（2026-12-27）

用户目前在其 Tigris 控制台中找不到先前提及的设置入口，因此项目不再要求其反复翻找。

按当前官方文档：
- Soft Delete：现有 Bucket 的入口描述为 Bucket Settings → Data Management；也可通过 Tigris CLI `tigris buckets get <bucket>` 查询当前状态，`tigris buckets set` 修改状态。项目现在只需要只读核对，不能自动开启或关闭。
- Snapshot：是 Bucket Type（Regular / Snapshot），官方描述在 Bucket Settings → Storage Settings；改变类型可能受现有 lifecycle / TTL 规则约束。
- Object Lock：不是所有普通 Bucket 都会出现的通用开关。它依赖 Snapshot/对象版本；Tigris 官方文档说明已有 Bucket 通常先启用 snapshots，再通过 CLI/API 调用 `PutObjectLockConfiguration`；Console 的开关主要在创建 Bucket 时出现，且一旦启用不能关闭。**不得为了清理设计而擅自启用 Object Lock。**
- 如果用户控制台当前版本没有这些入口，不把“找不到”解释为用户操作错误；实际状态继续标记未知。后续应优先通过服务端受限的只读查询验证；不能读取或暴露长期密钥，也不得执行配置变更。

参考：
- <https://www.tigrisdata.com/docs/buckets/soft-delete/>
- <https://www.tigrisdata.com/docs/buckets/snapshots-and-forks/>
- <https://www.tigrisdata.com/docs/buckets/object-lock/>
- <https://www.tigrisdata.com/docs/buckets/settings/>

## 不做的事

- 不把 Tigris 长期凭证交给浏览器。
- 不向 GitHub 提交任何密钥。
- 不启用 public bucket。
- 不把真实资料用于连通性测试。
- 不启用按量超额的自动购买/升级。


## 人物级清理的真实 Bucket 验收

- 项目代码的模拟 S3 / SQLite 测试不是实际 Bucket 验收。真实操作必须单独授权，并且只在私有 Bucket 的随机测试前缀中使用合成数据。
- 新增手册：`docs/TIGRIS_TEMPORARY_OBJECT_VALIDATION.md`。其中预检命令仅为只读：`tigris buckets get "$STORAGE_BUCKET"` 查询 Soft Delete / retention；`tigris buckets object-lock get "$STORAGE_BUCKET"` 查询 Object Lock。不得运行 `tigris buckets set`、创建 Snapshot / Fork 或改变任何 Bucket 设置。
- 若 Object Lock / Legal Hold / retention 状态不明确或已启用、Bucket 是 Fork、Snapshot 状态不一致、随机 prefix 非空或任一列表页不完整，均停止验收。
- 手册只规划对 `people/__tigris-acceptance-<random UUID>/` 前缀执行小对象写入与项目清理函数，不会触及 D1，也不调用真实人物擦除 API。当前没有执行过该手册。
- 当前代码新增 fail-closed 列表解析：HTTP 200 但响应缺少正确列表根节点、明确的 `IsTruncated` 或截断页 marker 时，不能把它当成空列表或完整列表。
- 匿名化故障计数方案见 `docs/PERSON_ERASURE_DIAGNOSTICS.md`；目前是设计稿，不是已实现能力。
