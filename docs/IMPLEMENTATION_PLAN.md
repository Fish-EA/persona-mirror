# Persona Mirror 改造实施计划

目标仓库：Fish-EA/persona-mirror（用户自己的 Fork）
开发分支：feature/cloud-foundation
上游仓库：仅作只读参考，禁止推送或提交。

## 不可退化原则

- 保留原有 52 题速写版、204 题深描版、七个章节、三种生成风格。
- 保留完整/轻量提示词、语感样例、JSON 与 Markdown/TXT 导出。
- 保留声音采样室、WAV 规范化、ZIP 样本包及 ATiLink 集成。
- 保留独立 HTML 构建与原有桌面/移动端体验。
- 管理端与原问卷入口分离，不向 public/index.html 注入管理逻辑。
- 先建立回归基准，再逐步增加云端能力。

## 阶段 1：云端基础与安全

- 目标平台：Cloudflare Workers + D1；文件对象存储使用 Tigris。
- 数据：D1 保存档案元数据、答卷、权限、任务及版本；Tigris 私有 Bucket 保存原始上传文件。
- 管理员身份第一层：Cloudflare Access 提供登录身份，Worker 只信任 ctx.access.getIdentity() 返回的身份。
- Cloudflare Access 的 Worker 级应用和 Owner-only 策略已配置；正式浏览器登录仍待绑定域名后端到端验收。
- 应用层再使用 ADMIN_OWNER_EMAIL 和 ADMIN_EMAIL_ALLOWLIST 做精确邮箱匹配；首个 Owner 由指定邮箱初始化，其他人不能自动成为管理员。
- 未配置 Owner 和邮箱白名单时，所有管理 API 默认关闭。
- 独立应用密码 / 二次验证仍是待完成事项；完成前不得开放正式公网入口。
- AI 密钥与 Tigris 密钥仅保存在 Worker Secrets，不进入浏览器、仓库或日志。
- API：所有管理员接口服务端鉴权；公开 AI 接口改为受控业务接口；增加速率限制、输入上限和成本保护。
- 开发/生产隔离：先使用独立开发资源；未经确认不绑定正式域名、不触碰现有 Worker 路由或 DNS。

## 阶段 2：管理员档案工作台与「采集室」

### 已实现并部署到开发 Worker（端到端验收待完成）

- 受保护的档案列表 API 支持文本搜索、归档筛选和最多 100 条结果。
- 单档案详情 API 返回基本信息、关联人格档案和证据核验状态汇总。
- 档案编辑 API 只允许修改显示名称与备注。
- 归档与恢复采用软归档，不删除关联证据和人格历史版本。
- 编辑、归档、恢复写入 append-only 审计日志。
- 写入仍受同源校验、请求体限制和每管理员每小时 40 次限制。
- 当前没有新增数据库迁移；现有 D1 schema 已包含所需人物/人格/证据/审计表。
- CI：49 项测试全部通过，独立 HTML 构建通过。
- 已上传并部署至 persona-mirror-dev-api：Version ID 6861479d-c55d-4d4f-95d9-e32b806fcf4b，Deployment ID 27108b84-5251-4181-908a-a120b907fa6b，流量比例 100%。
- 上传保留了 D1 与所有 8 个 secret_text 绑定；复核 DB 仍指向既有开发 D1，原有 10% 日志/追踪采样、查询字符串脱敏与兼容日期保持不变。
- Worker-level Cloudflare Access 与 Owner-only 策略仍关联同一 Worker；workers.dev、Preview、Custom Domain、Routes 和 DNS 仍关闭，没有对外可访问入口。
- 上述 CI 仍是模拟 D1 环境测试；真实 D1 CRUD/审计端到端、浏览器 UI 和 Access 登录流程尚未验收。

### 下一步

- 独立「采集室」页面已部署，源码位于 src/admin/assets.mjs，由同一 Worker 路由提供 /admin、/admin/styles.css 和 /admin/app.js；没有修改 public/index.html。
- 页面和每个静态资源请求都会再次校验 Cloudflare Access 身份与应用层 Owner 白名单；使用严格同源 CSP、no-store、noindex，不依赖第三方脚本。
- 当前界面支持移动端档案列表、搜索、新建、详情、编辑、软归档与恢复；列表展示档案/证据计数和待核验数。
- UI 通过文本节点写入数据，不把档案内容注入 innerHTML；归档确认会说明不会删除历史证据。
- 当前最新代码测试：49 项测试全部通过，独立 HTML 构建通过。测试覆盖页面与静态资源的认证边界、CSP 和基础内容，但不等于浏览器交互验收。
- 新 Worker 版本部署成功且 100% 生效；D1 和 8 个 Secret 绑定、日志/追踪设置及 Worker-level Access 策略均已复核保留。
- 因 workers.dev、Preview、Custom Domain、Routes 和 DNS 均关闭，当前没有可用浏览器入口；真实 D1 CRUD/审计端到端和 Access 登录仍未完成。
- 下一步：在确认可用且明确授权的 Access 保护测试入口后，完成浏览器登录、移动端交互、真实 D1 CRUD/归档恢复与审计检查；不为测试擅自打开 workers.dev、Preview 或 DNS。
- 之后扩展证据列表、导入任务、人工校正、人格版本比较与发布功能。

## AI 岗位调度

初始岗位：
1. 图片识别 / OCR 复核
2. 聊天记录分批分析
3. 人格证据汇总
4. 最终人格生成
5. 结果复核 / 事实一致性检查

配置模型时记录供应商、模型 ID、能力声明、上下文窗口、输入/输出价格、视觉支持和可用状态。系统按岗位硬性能力门槛筛选，再按质量/均衡/成本策略评分。管理员可手动覆盖岗位；没有合格模型时明确报错，不静默降级。

自动推荐只提供可解释建议。模型实测基准（中文表达保真、证据准确、结构化输出、视觉识别、成本/延迟）逐步纳入评分；未经实测的模型标记为估算，不宣称质量保证。

## 阶段 3：证据采集与人格生成

- 朋友分享链接、答卷提交及初始结果访问。
- 文本/图片/压缩包导入、OCR、发言人映射、去重、人工核验。
- 语言指纹与证据库、人工修正、版本比较及最终结果发布。
- 将 AI 岗位调度接入真实任务流水线，补上模型目录与供应商密钥的管理员管理。
- 对原始上传素材建立私有对象存储链路、短时授权和删除/保留策略。

## 阶段 4：发布前验收

- 移动端体验和无障碍验收。
- 安全测试、权限边界、成本限额、备份恢复演练。
- Access 浏览器登录端到端验证与真实 D1 / Tigris 验证。
- 正式部署和域名绑定必须单独确认，不默认发布。

## 部署边界

- 所有提交仅发生在用户 Fork 的 feature/cloud-foundation 分支。
- 不向上游仓库提交，不自动创建 Pull Request。
- 开发环境与生产环境分离。
- 计划正式访问域名：fishe.qzz.io。当前 qzz.io 不在本 Cloudflare 账户的 Zones 中，暂不添加 DNS 记录或 Worker 路由。
- 将来绑定前，先确认 qzz.io 的 DNS 管理位置与现有记录；Cloudflare Workers Custom Domain 要求对应域名位于活动 Cloudflare Zone，且目标主机名不能已有冲突 CNAME。若需切换 Zone/Nameservers，先导出现有 DNS 记录并取得用户明确确认。
- 未确认 R2 启用/计费状态之前，不开通 R2。
- workers.dev 和 Preview 子域名保持关闭，直到管理员身份、安全与成本控制验收完成。
