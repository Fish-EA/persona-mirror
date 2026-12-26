# 开发环境状态

更新时间：2026-12-26

## GitHub

- 仓库：`Fish-EA/persona-mirror`（用户自己的 Fork）。
- 开发分支：`feature/cloud-foundation`。
- 上游仓库未写入；`main` 未修改。
- GitHub Actions 已加入自动测试与独立 HTML 构建工作流。
- 后续所有数据库结构改动追加新的 `migrations/*.sql`，已应用迁移不直接修改。

## Cloudflare 开发资源

- 账户：Fish。
- D1：`persona-mirror-dev`，区域 WNAM。
- 初始迁移：`0001_cloud_foundation.sql`，已执行。
- 迁移结果：管理员/会话、人员档案、人格版本、证据版本、AI 模型目录/岗位映射、对象存储元数据、导入任务、分享链接/问卷提交、审计日志等表均已创建。
- 不可变保护：人格修订、证据修订、审计日志有 UPDATE/DELETE 防护触发器。
- Worker：`persona-mirror-dev-api`，已部署，绑定上述 D1。
- Worker 当前仅开放代码中的健康检查处理逻辑；`workers.dev` 子域名与预览子域名均已关闭，无 DNS 或域名路由。
- 私有 API、管理员登录、模型调用与正式业务接口尚未开放；认证完成并测试前不允许添加公网入口。
- R2 未启用，未创建 R2 Bucket。

## 对象存储

- 候选：Tigris S3-compatible Storage。
- 代码已增加 provider-neutral 配置读取。
- 尚未创建 Tigris 账户/Bucket，尚未设置任何密钥；对象上传接口尚未开放。
- 配置时只将访问密钥放在 Worker Secrets，不提交到 Git、不放进 D1、不暴露到浏览器。

## 恢复策略

1. 代码：Git commit / branch，功能阶段验收后才合并。
2. 数据库结构：编号迁移与 `schema_migrations`。
3. 单个档案：新增不可变 revisions，恢复时创建新的 restore revision。
4. 整库：D1 Time Travel（Free 计划保留 7 天；整库恢复会覆盖恢复点之后写入的数据）。
5. 原始文件：采用不可覆盖对象键；后续配置外部对象存储后，应增加独立导出/备份流程。
