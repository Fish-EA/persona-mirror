# Tigris 接入实现与安全说明

## 选择与额度

Tigris 官方价格页（2026-12-26 检查）列出每月免费层：
- 5 GB 标准存储
- 10,000 次 Class A 请求
- 100,000 次 Class B 请求
- 出网不收费
- 无需信用卡即可开始使用

官方 S3 endpoint：`https://t3.storage.dev`；Tigris 的区域值使用 `auto`。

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
- 上传后由 Worker 校验对象大小、MIME、哈希及用户权限，再更新 D1 元数据；这部分业务 API 只有完成管理员/分享链接鉴权后才能启用。
- 原始聊天资料、截图和音频视为敏感数据；不写入应用日志、不进入 Git、CI 工件或公开 URL。
- 上传链接泄露的影响范围由过期时间、单对象路径和方法限定；不能把预签名 URL 当长期分享链接。

## 代码实现状态

- `src/storage/provider.mjs`：验证 S3-compatible / Tigris 环境配置。
- `src/storage/s3-presign.mjs`：使用 Worker Web Crypto 实现 AWS SigV4 预签名 GET/PUT。
- `tests/storage-provider.test.mjs`：配置校验、签名 URL、有效期、路径与密钥泄漏测试。
- Worker 当前未开放预签名 URL API。只有完成管理员登录、分享链接授权、配额/大小限制、内容校验后才会增加签发接口。
- 没有 Tigris Access Key、Bucket 或真实数据；不会在本次代码改动中假装其已建立。

## 首次开通步骤

1. 管理员使用 GitHub 或 Google 登录 Tigris 控制台并创建个人账户。
2. 建立私有 Bucket。开发阶段 Bucket 建议命名为 `persona-mirror-dev`。
3. 创建仅限该 Bucket 的读写 Access Key；不要使用账户级全权限 Key。
4. 将 Key 作为 Cloudflare Worker Secrets 添加：`STORAGE_PROVIDER`、`STORAGE_BUCKET`、`STORAGE_ACCESS_KEY_ID`、`STORAGE_SECRET_ACCESS_KEY`。如果不是默认端点，再添加 `STORAGE_ENDPOINT`；Tigris Region 默认 `auto`。
5. 通过受控 health/status 检查密钥已配置（不回显密钥），再做一个无个人数据的测试对象上传和下载。
6. 测试通过前，不接收朋友的真实素材。

## 不做的事

- 不把 Tigris 长期凭证交给浏览器。
- 不向 GitHub 提交任何密钥。
- 不启用 public bucket。
- 不把真实资料用于连通性测试。
- 不启用按量超额的自动购买/升级。
