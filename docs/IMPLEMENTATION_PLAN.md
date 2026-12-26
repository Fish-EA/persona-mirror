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
- 手机端支持人物档案列表、搜索、新建、查看详情、编辑名称/备注、软归档和恢复。
- 人物详情展示关联人格档案、证据数与待核验数。
- 证据只读面板支持来源类型、发言人、片段预览、发生时间、核验状态和修订次数；支持关键词、核验状态筛选和游标分页。
- 证据列表每页默认 50 条，最大 100 条；只返回截断后的 excerpt 预览，不返回完整上下文或 provenance JSON。
- 查询排除已删除证据；分页使用 created_at + id 作为稳定的降序游标。
- 点击证据可打开只读详情窗口，查看完整 excerpt、上下文、provenance 来源信息，以及最近最多 50 条历史 revision 快照。
- 详情 API 使用人物 ID + 证据 ID 双重过滤，避免跨人物读取；已删除证据不返回。
- 证据 UI 当前只读，不允许直接覆盖原始证据或历史快照。
- 搜索请求有递增 request ID，旧请求晚返回时不会覆盖新结果；证据搜索框 Enter 不会触发人物资料表单提交。
- 管理 API 支持档案 CRUD（软归档/恢复）、按人物读取证据列表与证据详情/修订历史；档案编辑/归档/恢复写入 append-only audit_log。
- 最新 CI：commit db960ccbeb0fb1994d1e3910a7cd8eb9baf4ac16，57 项测试全部通过，独立 HTML 构建通过。
- 当前 Cloudflare 生效 Worker Version ID：a32950d6-ea07-4631-888c-1a05b60e5537；Deployment ID：85df02ba-4894-4286-aac3-ff7e066c1874，流量比例 100%。
- 部署时保留了原 D1 与 8 个 Secret 绑定；兼容日期、10% 日志/追踪采样和查询字符串脱敏保持不变。
- Worker-level Access 与 Owner-only 策略未变；workers.dev、Preview、Custom Domain、Routes 与 DNS 均关闭，当前没有对外可访问入口。

### 真实验收边界与下一步

- 已在真实 D1 上只读验证迁移记录、核心表结构，以及人物/人格/证据查询，包括证据列表筛选/分页、证据详情和 revision 查询。
- 详情与 revision 查询使用不存在的探测 ID，均为零行写入；没有访问任何个人证据内容。
- 当前真实 D1 中 people、profiles、evidence、audit_log、admin_users 计数均为 0；本轮没有写入或修改真实数据。
- 真实 D1 CRUD/审计端到端、浏览器 UI 和 Access 登录流程尚未完成；没有公开入口是因为 workers.dev、Preview、Routes、Custom Domain 和 DNS 均保持关闭。
- 如需浏览器联调，先获得明确授权，再使用受 Access Owner-only 策略保护的入口；不为测试擅自开启 workers.dev、Preview 或 DNS。
- 追加式人工校正与核验状态工作流已实现并部署：内容修正必须设为 corrected；单独改变核验状态同样创建新 revision。
- 操作理由必填；source_type 和 provenance 不可修改。首次校正会在缺少旧历史时补录原始 revision 1，再创建新 revision。
- 更新、revision 追加与审计记录在一个 D1 batch 中执行，并以 current_revision_number 做乐观并发控制；旧 revision 与审计记录受 append-only 触发器保护。
- 真实 D1 EXPLAIN 已验证四类校正事务 SQL 可解析，但尚未对真实 D1 执行写入。真实业务表当前仍为空。
- 下一步：扩展文本导入与文件导入任务，先设计导入文件清单、去重指纹、失败重试和对象存储删除/保留策略，再接 OCR 与发言人映射。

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
