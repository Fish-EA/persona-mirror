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

- 现有 Worker 的 `deleteStoredObject()` 只对单个 object key 发送标准 S3 DELETE；它没有列举人物前缀对象、列举版本、永久 purge soft-deleted version 或处理 Snapshot。
- Tigris 官方 S3 API 支持 ListObjectsV2（prefix / pagination）、ListObjectVersions 及 version-aware delete。
- Tigris Soft Delete 由 Bucket 级设置控制。若启用，普通 DELETE 会变成可恢复删除；保留 7–90 天，首次启用默认 7 天。已删除对象在保留期内继续占用存储。永久清除必须按每个 deleted version 的 versionId 调用 purge，并带 `X-Tigris-Soft-Delete: true`。
- Snapshot Bucket 启用了对象版本能力；不带 versionId 的普通 DELETE 只创建 delete marker，旧版本仍可能可读。按 versionId 删除会从 Bucket 与所有快照中清除该版本；若 Soft Delete 启用，还需使用专门的 Soft Delete purge。可以用 ListBuckets + `X-Tigris-Snapshot` 列举快照，并用 ListObjectsV2 + `X-Tigris-Snapshot-Version` 检查快照内容。Object Lock / Legal Hold / retention 也可能拒绝永久删除。
- 当前没有检查实际 Bucket 的 Soft Delete、retention、Snapshot、Object Lock / Legal Hold 配置；也没有真实 Tigris 网络验证。不得把单文件删除 API 返回 `deleted` 当成永久擦除证明。
- 人物级清理需列举 `people/{personId}/` 下所有 live objects、deleted versions 和快照副本，再与 D1 manifest / storage_objects 对账；分页未完成、孤立对象未处理或永久 purge 未确认时不得完成。

参考官方文档：
- S3 API 兼容性表：<https://www.tigrisdata.com/docs/api/s3/>
- Soft Delete 与永久 purge：<https://www.tigrisdata.com/docs/buckets/soft-delete/>
- Snapshots：<https://www.tigrisdata.com/docs/snapshots/>

## 不做的事

- 不把 Tigris 长期凭证交给浏览器。
- 不向 GitHub 提交任何密钥。
- 不启用 public bucket。
- 不把真实资料用于连通性测试。
- 不启用按量超额的自动购买/升级。
