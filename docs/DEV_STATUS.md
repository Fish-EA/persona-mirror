# 开发环境状态

更新时间：2026-12-26

## GitHub

- 仓库：Fish-EA/persona-mirror（用户自己的 Fork）。
- 开发分支：feature/cloud-foundation。
- 上游仓库未写入；main 未修改；没有创建 PR 或合并。
- 最近一次完整 CI：commit cb0375ef638762aaaf6279abf20fd296967405a6，49 项测试全部通过，独立 HTML 构建通过。
- 数据库结构通过编号迁移及 SHA-256 checksum 管理；已经应用的迁移不修改，后续追加新迁移。

## Cloudflare 开发资源

- 账户：Fish。
- D1：persona-mirror-dev，区域 WNAM。
- 迁移 0001 已执行，checksum：sha256:24eafb21bb8efdbaa3db80b092662e3774296e52e363f078f7e718c5db982c4a。
- 迁移 0002 已执行并核对，checksum：sha256:fcaa71929fb68a39865433495058b8ef1e8e1cf63ea8fe5bf6903c5d4c397a16。
- Worker：persona-mirror-dev-api，绑定开发 D1。
- 当前 Cloudflare 生效 Worker Version ID：6861479d-c55d-4d4f-95d9-e32b806fcf4b；Deployment ID：27108b84-5251-4181-908a-a120b907fa6b，版本流量比例 100%。本轮上传模块为 worker.mjs、auth/cloudflare-access.mjs、storage/provider.mjs、admin/assets.mjs。
- 本轮上传使用 keep_bindings 保留 d1 与 secret_text 绑定；部署后核对 DB 仍指向原 D1 UUID a3f4a68f-6804-497a-8ae2-e62051468ced，8 个 Secret 名称均保留（2 个管理员、6 个 Tigris）。只核对名称，不读取密钥值。
- Worker 的 workers.dev 和 Preview 子域名仍关闭；架构检查未发现 Custom Domain 或路由入口，没有开放公网访问地址。
- 最近一次 Secret 更新已生成并部署新的 Worker 版本，D1 与 Tigris 绑定保持存在。
- ADMIN_OWNER_EMAIL 与 ADMIN_EMAIL_ALLOWLIST 已作为 Worker Secrets 配置；两者仅包含用户指定的唯一 Owner 邮箱，密钥值不写入仓库文档。
- Cloudflare Zero Trust 组织已存在，登录域为 little-dream-42d6.cloudflareaccess.com。
- 已核验 Access 应用 Persona Mirror - Development Worker（ID：ff912356-f497-481d-abf5-b37218a48242），直接关联当前 Worker（destination type：worker）。
- Access 策略 Persona Mirror - Owner Only（ID：bd5907d0-bfa6-4c6f-b027-1be2f7c10083）只允许指定的 Owner 邮箱，登录提供方限制为 Cloudflare Account Members，Access 会话时长 8 小时。
- Worker 级 Access 保护已在配置层建立；真正的浏览器登录端到端验收尚待有可用访问域名后进行。workers.dev、Preview、自定义域名与 DNS 仍均未启用，因此没有公网入口。

## 管理员身份验证与档案管理 API

- Worker 管理 API 使用 Cloudflare Access 提供的运行时身份（ctx.access.getIdentity()），不信任客户端自行提交的邮箱或未验证 JWT。
- 应用层要求显式配置 ADMIN_OWNER_EMAIL 和 ADMIN_EMAIL_ALLOWLIST；管理员邮箱必须精确匹配白名单。
- 仅配置的 Owner 可以在首次登录时建立首个管理员记录；其他邮箱不能自行提升权限。
- Owner 与邮箱白名单已写入 Worker Secrets；只有 Cloudflare Access 运行时提供可信身份且邮箱精确匹配后，管理员 API 才会放行。
- 当前实现包含 Cloudflare Access + 应用层邮箱白名单；独立应用密码 / 二次验证尚未实现，因此正式开放前仍需安全验收。
- 管理写操作具备同源检查、JSON 请求类型/大小校验、每管理员每小时 40 次写入限额和审计记录。
- 当前已部署 Worker 包含 /api/admin/me、档案列表/创建/搜索/详情/编辑/软归档/恢复 API，以及 /admin 管理页面和同源 CSS/JS 资源。
- 当前已部署的档案管理 API：
  - GET /api/admin/people：支持 q 搜索、默认隐藏归档项；includeArchived=1 可列出归档项，单次最多 100 条。
  - GET /api/admin/people/:id：返回人物档案概况、关联人格档案列表和证据核验状态汇总。
  - PATCH /api/admin/people/:id：编辑显示名称与备注。
  - POST /api/admin/people/:id/archive 和 /restore：软归档与恢复，不删除关联证据或历史版本。
- 编辑、归档和恢复均写入 append-only audit_log；列表与详情不返回原始上传文件内容。
- 本轮没有新增或修改 D1 迁移；CI 的模拟 D1 测试通过，但扩展 API 尚未在真实 D1 上端到端验收。
- 「采集室」前端页面尚未实现；后续需先确定它如何在同一 Worker 的 Access 保护下提供静态资源，再开始接入前端。

- 管理界面支持移动端布局、档案列表/搜索、新建、查看详情、编辑、软归档和恢复；证据与人格版本只显示汇总/基本信息，不在本轮开放编辑。
- 管理页面使用严格同源 CSP（script-src/style-src/connect-src 'self'）、no-store、noindex；不加载第三方脚本，不使用用户数据拼接 innerHTML。
- UI 页面路由与 CSS/JS 静态资源都经过管理员身份校验；Worker-level Access Owner-only 应用仍直接关联当前 Worker，8 小时会话设置不变。workers.dev、Preview、Custom Domain、Routes 和 DNS 均保持未启用。
- CI 增加管理页面认证、资源类型、CSP 和避免 innerHTML 的检查；49 项测试通过，独立 HTML 构建通过。
- 新增管理 API 与页面已部署到开发 Worker；CI 仍仅使用模拟 D1。由于 workers.dev、Preview、DNS 和路由入口保持关闭，尚未进行真实 D1 CRUD/审计端到端或浏览器交互/登录验收。
- 尚未完成真实 D1 查询/写入、浏览器端交互与 Access 登录端到端验收。

- 朋友分享、AI 生成和对象存储操作路由仍未开放。
- Worker 级 Access 规则会保护此 Worker 后续关联的路由、Custom Domain 和 workers.dev 地址；将来绑定 fishe.qzz.io 时无需为该 Worker 再创建一套重复的 Worker 级保护规则。

## AI 岗位调度

- src/ai/role-router.mjs 已提供五类岗位的能力门槛、上下文限制、质量/均衡/成本策略和手动覆盖逻辑。
- 岗位调度尚未接入实际生成流水线或管理界面；模型目录也尚无真实模型配置和调用基准。
- 未经实测的模型评分仅作估算，不代表质量保证。

## 对象存储

- 选择：Tigris S3-compatible Object Storage。
- 用户已确认 Tigris 账户、Bucket 和访问密钥准备完成。
- Cloudflare Worker Secret 列表已确认存在以下名称：STORAGE_PROVIDER、STORAGE_BUCKET、STORAGE_ENDPOINT、STORAGE_REGION、STORAGE_ACCESS_KEY_ID、STORAGE_SECRET_ACCESS_KEY。
- 只核对了 Secret 名称，没有读取或回显任何密钥值。
- 尚未完成真实 Tigris 请求验证，也没有上传任何个人素材或真实聊天数据。
- 预签名 GET/PUT 实现尚未开放为 API；需等管理员/分享链接鉴权、大小限制、MIME/哈希验证、日志脱敏和删除策略完成后再启用。

## 版本恢复

1. 代码：Git commits / feature branches。
2. Schema：numbered SQL migrations + checksum ledger。
3. 单个档案：append-only persona/evidence revisions；恢复时创建新的 restore revision。
4. 整库：D1 Time Travel。当前 Workers Free 计划窗口为 7 天，恢复会覆盖目标时间点之后的数据。
