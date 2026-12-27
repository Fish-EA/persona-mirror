# 人物级清理：离线合成数据沙盒

状态：已实现并纳入 CI；仅验证本地合成数据和模拟对象存储。不代表真实 D1、Worker 或 Tigris 已验收。

## 运行

需要 Node.js 20+ 和本机 Python 3（标准库自带 sqlite3）。

```sh
npm run sandbox:person-erasure
```

该命令只运行 tests/person-erasure-sandbox.test.mjs。同一测试也已加入 npm test / GitHub Actions。

## 安全边界

- 每个测试在操作系统临时目录创建独立 SQLite 文件；执行测试 fixture 与未应用的 migration 0006，结束后删除整个临时目录。
- 只写入固定的合成人物 sandbox-target 与旁观人物 sandbox-bystander，以及合成 profile、evidence、任务、文件清单、分享和审计关联记录。
- 对象存储请求通过注入的 fake fetch 处理；签名 URL 只允许主机 synthetic-bucket.synthetic.invalid。该域名不可用于真实服务，测试不会调用全局 fetch。
- 使用伪造访问凭据、固定测试 Bucket 名称和合成对象版本；不读取 .env、Shell Secret、Cloudflare 绑定或 Tigris 凭据。
- 不执行 PUT、Bucket 配置修改、真实网络访问、D1 / Worker API 调用、部署或 DNS 操作。

## 覆盖内容

1. 对象版本超过单次上限时分批处理；验证普通版本删除后进入模拟 Soft Delete 视图，再逐个 purge。
2. storage 完成前不得执行 D1 最终擦除事务；完成后才执行生产 processPendingPersonErasure() 与 finalizePersonErasure() 使用的 SQL。
3. 目标人物及其 profile、revision、evidence、任务事件、文件、对象登记、分享、问卷和关联审计记录被清除。
4. 旁观人物及其关联记录仍完整存在；全局完成计数与匿名诊断单行保留。
5. 模拟 Fork Bucket 时只执行 HEAD 检查，禁止列举或删除；人物继续 pending，且仅增加全局拓扑阻止计数。
6. D1 登记对象 key 超出目标人物前缀时，在发起任何对象存储请求前停止，并只增加全局范围异常计数。

## 结果如何理解

通过表示生产清理逻辑在本地 SQLite 和模拟 S3/Tigris 响应下满足这些边界。它不能证明真实 Bucket 的权限、Snapshot / Fork / Soft Delete / Object Lock 配置，不能证明真实 Tigris 的协议差异，也不能替代真实环境单独审批后的临时对象验收。

测试失败时保留失败报告即可；不要为了让测试通过而把 Endpoint 改成真实 Tigris、接入真实凭据、应用 D1 迁移或部署 Worker。
