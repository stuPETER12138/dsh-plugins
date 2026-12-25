# 按钮优先的记忆选择：设计与验证记录

日期：2026-12-25。范围：`dsh-selective-memory` 输入区「记忆」胶囊、会话设置浮层、本轮手动选择，以及 schema v7。

## 实现摘要

- 输入区左侧注册 `conversation.input.left`：「记忆」胶囊；已选时显示「记忆 · N」。
- 浮层通过 `react-dom` 的 `createPortal` 渲染到 body，分「本轮」「会话」两个页签；`conversation.input.dock` 显示本轮已选记忆。
- 「会话」页签用按钮覆盖读取空间、读取方式（关闭/按需/自动）、写入空间和自动收集（关闭/只收待审核）；不再需要 `/memory attach` 等日常命令。
- 「本轮」从 Host 搜索当前会话可读空间里的 active、可注入记忆并保存选择；手动选择对下一条真实用户消息生效，按需/自动模式均可带入。
- 手动选择在 `agent/pre-step` 才被消费；没有真实用户消息的步骤不消费。成功后清除选择，`user/message.source.form` 和 `injection_log.form` 标为 `manual`。
- schema v7 新增 `session_selection` 表，并给 `injection_log` 增加 `form` 列（旧记录默认 `auto`）；v6→v7 迁移先备份。
- Web 路由通过 `ctx.inject(['webServer'], ...)` 等方法在可选服务出现后注册；没有 webServer 的 headless host 仍能加载工具、命令和钩子。

## 自动测试

- `npm test`：**104/104** 通过，其中新增 `V8` 4 项、`W-09`/`W-10`/`W-11` 3 项；`client` 3 项覆盖新 slot 注册、模块表和主题令牌。
- `npm run eval`：14/14 确定性探针通过。
- `node scripts/verify-repo.mjs`：240 项检查、0 failure、0 warning。
- `V8-01` 覆盖 v6→v7 迁移、旧注入 `form=auto`；`V8-02` 覆盖可选记忆、上限、权限与关闭读取/命令改动后的待用选择剪除；`V8-03` 覆盖按需手动注入、绕过已注入去重、与 pinned 去重；`V8-04` 覆盖预算、持久化和 ephemeral 闸门。
- `W-09` 覆盖真实 HTTP JSON 动作、按空间搜索和预步骤手动注入；`W-10` 覆盖没有真实用户消息时后台步骤不消费选择；`W-11` 覆盖 Cordis 可选 `webServer` 注入路径。

## 真实 DSH 验证（隔离环境）

环境：DSH 0.4.0-alpha.1，临时 `DSH_HOME`、临时 web/headless profile、临时 SQLite 与本地 mock provider；没有使用真实凭据。

### Web 服务与 API

- 隔离 Web profile 安装当前工作区插件后，页面 200，`__DSH_BOOT__` 含插件；客户端 bundle 200（131,254 字节），包含 `MemoryComposerPill`、`/selective-memory/api/session` 与 `react-dom` 引用。
- 修复可选 webServer 注入后，登录后的 `GET /selective-memory/api/session` 返回 200；未登录返回 401。
- 登录后的 `POST /selective-memory/api/action` 能 `set-session-policy`（`readMode=on-demand`、`readSpaces=[profile]`）并返回 200，随后会话状态下可见两条种子记忆。
- `set-session-selection` 返回成功，随后状态中 `selection.memoryIds` 有一条；未登录动作请求返回 401。

### Headless 手动注入

- 临时 headless 会话先跑一轮（不在问题里提记忆）；定位真实 session id `session-…` 后，用服务保存 `readMode=on-demand`、`readSpaces=[profile]` 和一条种子记忆选择。
- 用 `--session-id` 恢复并发送新问题；mock provider 的主请求中出现 `<memory_context>`、所选记忆全文和 `manual]` 标记。
- 恢复后的 DSH 会话日志有 31 条事件，其中一条 `user/message`（seq 25）的 `source` 为 `{kind:'dsh-selective-memory', form:'manual'}`；内容含所选记忆。
- 临时 SQLite：`session_selection` 中该会话 0 行（选择已消费）；`injection_log` 1 行，`form='manual'`，memory id 为所选条目。

### React 组件交互验证

由于桌面窗口访问审批超时，未在真实浏览器窗口里点击；改在临时 React 19.3.1 + jsdom 测试台中加载**实际 `client.js`**，使用真实 `SelectiveMemoryService` 与内存数据库作为 fetch 后端，执行并断言了：

- 渲染「记忆」按钮并打开浮层，默认显示读取关闭；切到「会话」后勾选 `profile`，策略变为 `on-demand`；
- 点击「自动」后 `readMode=auto`；在写入空间下拉中选择 `profile`，点击「只收待审核」后 `writeMode=candidates`；
- 切到「本轮」，搜索并勾选种子记忆，Host 选择与输入框上方已选行、按钮计数同步；
- 用已选行的移除按钮清空选择；输入搜索词后 Host 搜索返回匹配条；按 Escape 关闭浮层。
- 这是真实组件与真实服务流程的 jsdom 验证，不等同于在真实 DSH 页面里的浏览器点击/截图验收。

## 清理与边界

- 临时 DSH_HOME/profile、临时 SQLite、mock server、测试会话和临时测试台已删除；正在使用的 `desktop` profile 与 `~/.dsh` 下的真实记忆库未为此测试修改。
- 没有对真实模型验证自动抽取的写入精确率/误记，也没有在本次验证压缩后的重建；这些仍是 [ROADMAP](../../dsh-selective-memory/ROADMAP.md) 的余项。
