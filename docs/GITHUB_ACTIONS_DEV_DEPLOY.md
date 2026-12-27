# GitHub Actions：开发 Worker 自动部署

本仓库使用 Cloudflare CLI `cf` 构建 Worker，但 CI 部署阶段采用 Cloudflare Version Upload API，以便保留已经配置在 Cloudflare Dashboard 中的 Secret 值，而不需要把它们复制到 GitHub。

## Owner 只需一次性设置

### 1. 在 Cloudflare 创建部署 Token

打开 Cloudflare Dashboard → 右上角头像 → Settings → User settings → API credentials → API Tokens → Create Token → Create Custom Token。

- Token 名称：`Persona Mirror Dev Deploy`
- 选择 Start from scratch / 自定义 Token。
- Permission：选择 `Individual Workers Editor`。
- Resource scope：只选择 Worker `persona-mirror-dev-api`（Worker ID：`73819e13c4784cc3a4c805835514c7da`）。
- 不添加整个账户级 Workers 编辑权限，也不添加 Zone DNS、Workers Routes、Access、D1、R2、Account Settings 或 User 管理权限。
- 如果创建页面没有提供单个 Worker 的资源范围选项，先暂停并核对，不要自行改成更宽的权限。
- 过期时间建议 90 天；GitHub-hosted runner 的 IP 会变化，不要添加固定来源 IP 限制。

创建后立即复制 Token。Cloudflare 只显示一次。

### 2. 在 GitHub 保存 Token

打开仓库：

`https://github.com/Fish-EA/persona-mirror/settings/secrets/actions`

选择 New repository secret：

- Name：`CLOUDFLARE_API_TOKEN`
- Secret：粘贴刚才复制的 Cloudflare Token
- Add secret

不要将 Token 发送到聊天、issue、commit 或普通 Actions variable。

## 自动部署规则

- 只针对 `feature/cloud-foundation` 分支。
- 仅 push 到专用开发分支 `feature/cloud-foundation` 才会尝试部署，且必须先通过 163 项测试 / HTML build / Worker build / Cloudflare dry-run。为避免漏掉代码变更，文档-only push 也会重新部署同一开发分支版本；`main`、PR 和其他分支不部署。
- 仅最后一个部署步骤读取 `CLOUDFLARE_API_TOKEN`。
- 通过 Cloudflare `keep_bindings: ["secret_text"]` 保留现有 9 个 Worker Secret；脚本只核对名称与类型，从不读取值。
- D1 binding 使用已存在的 UUID；Cron 保持五分钟；workers.dev 保持开启；Preview URLs 保持关闭。
- 通过新 Version 后检查 D1 与所有 Secret bindings，检查通过才创建 100% 开发流量 Deployment。
- 不修改正式域名、DNS、Access policy、Routes、Custom Domains 或 Tigris 对象。

Token 未添加时 CI 仍会完成测试与构建，部署步骤会标记为跳过。添加 Token 后，通知维护者触发一次新的开发分支部署相关提交即可。
