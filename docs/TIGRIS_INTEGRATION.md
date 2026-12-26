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
- 浏览器只得到单对象、单 HTTP 方法、最多 15 分钟有效的链接。
- 默认上传有效期建议 5 分钟；下载链接建议 5 分钟。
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

## 不做的事

- 不把 Tigris 长期凭证交给浏览器。
- 不向 GitHub 提交任何密钥。
- 不启用 public bucket。
- 不把真实资料用于连通性测试。
- 不启用按量超额的自动购买/升级。
