# 真实 DSH headless 注入与恢复验证

日期：2026-12-25。环境：Windows 11；DSH Desktop 附带 CLI `0.4.0-alpha.1`；自定义临时 headless profile；插件从本地工作区以 link 方式安装。

## 结论

真实 DSH 运行中，选择性记忆确实把记忆作为上下文送进了模型请求，并把该注入作为会话日志中的已提交事件保存；重启进程后用 `--session-id` 恢复同一会话，模型请求同时包含了日志里的上一轮注入和本轮新注入。

这是**宿主注入链路**的证据，不是 LLM 抽取质量或长期回答质量的证据：模型使用本地 OpenAI 兼容的假 provider，不访问外部网络，也不需要真实模型密钥。

## 设置

- 从 shipped headless profile 新建临时 profile，未使用或修改 `desktop` profile。
- 通过 `dsh plugin --profile <temp> add link:<workspace>/dsh-selective-memory` 安装当前工作区插件。
- 用 overlay 将插件数据库设为临时 SQLite 文件，并关闭空闲/整理定时器；为临时工作目录写入 `workspace_policy`（`read_mode=auto`、`read_spaces=[profile]`），不改真实插件数据库。
- 用 `profile` 空间中的一条 active 记忆保存测试口令 `V2HOST-9152FB13DB42`；问题只问“宿主验证口令是什么？只回答口令本身。”，问题本身不包含口令。
- 临时将默认模型指向本地假的 `mock-chat` provider（`llm-pi-ai`，`127.0.0.1:19457`），记录模型请求但不返回真实内容。

## 观察

1. 第一次 headless 运行输出 `V2HOST-9152FB13DB42`，退出码 0。
2. 假 provider 收到的一手请求体包含 `<memory_context>` 与测试口令；该次主请求有 5 条 messages。另有一条辅助请求不含口令。
3. 第一次运行后的 DSH 会话日志共有 21 条事件，其中一条 `user/message`（seq 9）满足：`role=user`、`source.kind=dsh-selective-memory`、`source.form=recall`，内容包含 `<memory_context>` 与测试口令。
4. 用 `--session-id <该 session>` 再次运行 headless，仍输出同一口令，退出码 0。恢复后的主模型请求有 8 条 messages，同时包含首次问题和恢复问题，并出现两份记忆上下文块（持久日志中的旧注入 + 恢复后新增的召回）。
5. 两次运行后：会话日志 32 条事件，插件来源的 `user/message` 分别在 seq 9、seq 26；临时 SQLite 为 schema v6，`memories=1`、`injection_log=2`。

## 附带修复

初始运行发现插件强制 `inject=['webServer']`，因此在没有 Web 服务的 headless 宿主中不会激活。现已将 `webServer` 改为可选：插件在缺少它时仍注册工具、命令与钩子，只是不注册 HTTP/面板路由。W-08 覆盖这一组合。

## 限制与清理

- 没有触发真实模型写入 / 自动抽取，也没有触发压缩事件；验证的是已生效记忆的自动召回、日志持久化与 `--session-id` 恢复。压缩后的重建仍未被这一实验直接覆盖。
- 使用的不是实际生产 provider；没有读取或复制真实模型密钥。
- 临时 profile、临时 SQLite 与本次测试会话在验证后已删除；真实用户 profile 和真实插件数据库未被修改。
- 证据来自本次实际运行的公开测试数据（口令是随机生成的测试字面量）；会话正文和临时库未保存到仓库。
