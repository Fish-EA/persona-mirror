# 开发环境状态

更新时间：2026-12-26

## GitHub

- 仓库：`Fish-EA/persona-mirror`（用户自己的 Fork）。
- 开发分支：`feature/cloud-foundation`。
- 上游仓库未写入；`main` 未修改。
- GitHub Actions 自动运行原有测试、AI 岗位路由测试、对象存储测试和独立 HTML 构建；最近一轮成功。
- 数据库结构通过编号迁移及 SHA-256 checksum 管理；已经应用的迁移不修改，后续追加新迁移。

## Cloudflare 开发资源

- 账户：Fish。
- D1：`persona-mirror-dev`，区域 WNAM。
- 初始迁移：`0001_cloud_foundation.sql`，已执行并登记 SHA-256 checksum。
- Worker：`persona-mirror-dev-api`，已部署并绑定开发 D1。
- Worker 的 `workers.dev` 和 Preview 子域名已关闭；没有 DNS 或域名路由。
- Worker 当前仅实现健康检查；管理员 API、模型 API、预签名上传/下载 API 尚未开放。

## 版本恢复

1. 代码：Git commits / feature branches。
2. Schema：numbered SQL migrations + checksum ledger。
3. 单个档案：append-only persona/evidence revisions；恢复时创建新的 restore revision。
4. 整库：D1 Time Travel。当前 Workers Free 计划窗口为 7 天，恢复会覆盖目标时间点之后的数据。

## 对象存储

- 选择：Tigris S3-compatible Object Storage。
- 官方免费层（检查日期 2026-12-26）：每月 5 GB Standard、10k Class A、100k Class B、无出网费用；官方标注无需信用卡开始。
- 代码：provider configuration + AWS SigV4 presigned GET/PUT 已实现并测试。
- 尚未建立 Tigris 账户、Bucket 或访问密钥；尚无对象或真实聊天资料。
- 接入真实资料前必须完成管理员/分享链接鉴权、文件大小限制、MIME/哈希验证、日志脱敏和删除策略。
