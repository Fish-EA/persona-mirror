# Persona Mirror 改造实施计划

目标仓库：Fish-EA/persona-mirror（用户自己的 Fork）
开发分支：feature/cloud-foundation
上游仓库：只读参考，禁止推送或提交。

## 不可退化原则

- 保留原有 52 题速写版、204 题深描版、七个章节、三种生成风格。
- 保留完整/轻量提示词、语感样例、JSON 与 Markdown/TXT 导出。
- 保留声音采样室、WAV 规范化、ZIP 样本包及 ATiLink 集成。
- 保留独立 HTML 构建与原有桌面/移动端体验。
- 管理端与原问卷入口分离，不向 public/index.html 注入管理逻辑。
- 已应用的 D1 migration 不修改，只追加新 migration。

## 阶段 1：云端基础与安全

- 平台：Cloudflare Workers + D1；原始上传素材使用 Tigris 私有对象存储。
- D1 保存档案元数据、答卷、权限、任务和版本；Tigris 私有 Bucket 保存原始上传文件。
- 管理员身份由 Cloudflare Access 提供，Worker 只信任 ctx.access.getIdentity() 返回的运行时身份。
- Worker-level Access 应用与 Owner-only 策略已配置，且部署复核仍关联当前 Worker。
- 应用层使用 ADMIN_OWNER_EMAIL 和 ADMIN_EMAIL_ALLOWLIST 做精确邮箱匹配；首个 Owner 只在首次认证管理员请求时 bootstrap。
- 未配置 Owner 和邮箱白名单时，管理 API 默认关闭。
- 独立应用密码 / 应用层 MFA 尚未实现；正式公开入口前仍须完成安全验收。
- AI 与 Tigris 密钥只保存在 Worker Secrets，不进入浏览器、仓库或日志。
- 管理写接口有严格 Origin 校验、8 KB JSON 请求体限制、每管理员每小时 40 次写入限额和审计记录。
- 开发与生产资源隔离；没有用户明确确认，不绑定正式域名、不触碰 DNS 或现有 Worker 路由。

## 阶段 2：管理员档案工作台与「采集室」

### 已实现并部署到开发 Worker

- 管理页面由当前 Worker 提供：/admin、/admin/styles.css、/admin/app.js；未修改原有 public/index.html。
- 页面及每个静态资源请求都执行 Cloudflare Access 与应用层 Owner 白名单校验。
- 页面使用严格同源 CSP、no-store、noindex，不加载第三方脚本，不使用档案数据拼接 innerHTML。
- 手机端支持人物档案列表、关键词搜索、新建、查看详情、编辑名称/备注、软归档和恢复。
- 列表显示人格档案和证据数量、待核验条目；归档不会删除历史证据。
- 搜索请求带递增 request ID，旧的迟到响应不会覆盖新的结果。
- 管理 API 支持档案列表、搜索、创建、详情、编辑、软归档及恢复；编辑/归档/恢复写入 append-only audit_log。
- 档案归档为软归档；未开放物理删除，也未开放对证据和人格历史版本的编辑。
- CI：最新 commit 1101be222332a8b3281bd90cbf611a722ac30a0b，50 项测试全部通过，独立 HTML 构建通过。
- 当前 Cloudflare 生效 Worker Version ID：579e47f1-95da-4fe1-a6e7-b4cb4c172bbc；Deployment ID：ca4c31fd-0bae-4e65-b7d3-e88dd305235d，流量比例 100%。
- 部署时保留了原 D1 与 8 个 Secret 绑定；兼容日期、10% 日志/追踪采样和查询字符串脱敏保持不变。
- Worker-level Access 与 Owner-only 策略未变；workers.dev、Preview、Custom Domain、Routes 与 DNS 均关闭，当前没有对外可访问入口。

### 真实验收边界与下一步

- 已在真实 D1 上只读验证迁移记录、核心表结构及档案列表/人格档案/证据汇总查询；当前 people、profiles、evidence、audit_log、admin_users 计数均为 0。
- 没有在真实 D1 上创建或修改任何人物、档案、证据、管理员或审计数据。
- 真实 D1 CRUD/审计端到端、浏览器端 UI 和 Access 登录流程尚未完成；没有公开入口是因为 workers.dev、Preview、Routes、Custom Domain 和 DNS 均保持关闭。
- 如需浏览器联调，先获得明确授权，再使用受 Access Owner-only 策略保护的入口；不为测试擅自开启 workers.dev、Preview 或 DNS。
- 下一阶段先扩展证据列表与证据详情的只读 API/界面，展示来源、发言人、时间、核验状态与历史 revision 数量；随后再实现追加式人工校正，避免直接覆盖旧证据。
- 之后扩展文件导入/OCR、证据核验、语言指纹、人格版本比较与发布功能。

## AI 岗位调度

初始岗位：
1. 图片识别 / OCR 复核
2. 聊天记录分批分析
3. 人格证据汇总
4. 最终人格生成
5. 结果复核 / 事实一致性检查

- 配置模型时记录供应商、模型 ID、能力声明、上下文窗口、输入/输出价格、视觉支持和可用状态。
- 系统先按岗位硬性能力门槛筛选，再按质量/均衡/成本策略评分；管理员可手动覆盖岗位。
- 没有合格模型时明确报错，不静默降级。
- 自动推荐只提供可解释建议；未经实测的模型标记为估算，不宣称质量保证。
- 当前 role-router 仅为独立模块，尚未接入真实生成流水线。

## 阶段 3：证据采集与人格生成

- 朋友分享链接、答卷提交及初始结果访问。
- 文本/图片/压缩包导入、OCR、发言人映射、去重、人工核验。
- 语言指纹与证据库、人工修正、版本比较及最终结果发布。
- 将 AI 岗位调度接入真实任务流水线，补上模型目录与供应商密钥的管理员管理。
- 建立原始上传素材的私有对象存储链路、短时授权和删除/保留策略。
- Tigris 尚未完成真实 PUT/GET/DELETE 测试，也没有上传个人素材。

## 阶段 4：发布前验收

- 移动端体验与无障碍验收。
- 权限边界、安全测试、成本限额和备份恢复演练。
- Access 浏览器登录端到端验证与真实 D1 / Tigris 验证。
- 正式部署和域名绑定必须单独确认，不默认发布。

## 部署边界

- 所有提交仅发生在用户 Fork 的 feature/cloud-foundation 分支。
- 不向上游仓库提交，不自动创建 Pull Request。
- 开发环境与生产环境分离。
- 计划正式访问域名：fishe.qzz.io。当前 qzz.io 不在本 Cloudflare 账户的 Zones 中，暂不添加 DNS 记录或 Worker 路由。
- 将来绑定前，先确认 qzz.io 的 DNS 管理位置与现有记录；若需切换 Zone/Nameservers，先导出现有 DNS 记录并取得用户明确确认。
- 不擅自开启 workers.dev、Preview、自定义域名或任何公网路由。
