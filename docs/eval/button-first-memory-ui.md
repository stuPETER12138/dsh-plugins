# 按钮优先的记忆选择：设计与验证记录

日期：2026-12-25；2026-12-26 重新设计。范围：`dsh-selective-memory` 输入区「记忆」按钮、会话设置二级面板、本轮手动选择，以及 schema v7。

## 当前实现摘要

- 输入区左侧注册 `conversation.input.left`。入口是高度 28px、无外框、透明背景的「记忆」轻按钮，带 16px 图标、文字、数量徽标和小箭头；hover / 展开时只显示宿主同款浅底，与「完全权限」等原生工具栏控件对齐。
- 没有页签。点击后默认是单层「选择记忆」：搜索框 + 紧凑的可点选结果（圆形勾选标记、标题、摘要、类型/空间），右下角只有一个「会话设置」入口。
- 「会话设置」是二级面板，带返回箭头；包括读取空间标签、`读取记忆` 和 `自动带入` 两个开关、写入空间、`自动收集` 开关，以及一行说明。`读取记忆` 关闭＝不读取；开启且自动带入关闭＝按需；自动带入开启＝自动召回。
- 已选记忆在输入框上方以轻量已选条显示，可逐条移除或清空；按钮旁的数量徽标同步。`conversation.input.dock` 不再画整条约框。
- Host 侧：schema v7 的 `session_selection`、`injection_log.form`、会话状态/策略/搜索 API 与手动召回逻辑保持不变。手动选择只对下一条真实用户消息生效，按需/自动模式均可带入；后台步骤不消费；成功后清除；会话/权限变化会剪除。
- **样式错误修复**：首次实现的 STYLES 中，`.sm-mempill` 规则前意外多了一个补丁标记 `+`，导致整条规则无效，浏览器只显示一个图标在上、文字在下的方形默认按钮。现已删除，并在 `client.test.mjs` 增加回归断言：发出的样式必须含 `.sm-mempill{`、`.sm-mem-pick{`、`.sm-mem-switch{`，且任何行都不能以 `+` 开头。
- 输入浮层仍通过 `react-dom` 的 `createPortal` 渲染到 body；Esc、外部点击、焦点归还和 380px 内自适应宽度保留。

## 自动测试

- `npm test`：**104/104** 通过（`client` 仍 3 项；更新了样式断言）。
- `npm run eval`：14/14 确定性探针通过。
- `node scripts/verify-repo.mjs`：240 项检查、0 failure、0 warning。
- `V8-01` 覆盖 v6→v7 迁移、旧注入 `form=auto`；`V8-02` 覆盖可选记忆、上限、权限与关闭读取/命令改动后的待用选择剪除；`V8-03` 覆盖按需手动注入、绕过已注入去重、与 pinned 去重；`V8-04` 覆盖预算、持久化和 ephemeral 闸门。
- `W-09` 覆盖真实 HTTP JSON 动作、按空间搜索和预步骤手动注入；`W-10` 覆盖没有真实用户消息时后台步骤不消费选择；`W-11` 覆盖 Cordis 可选 `webServer` 注入路径。

## 真实 DSH 验证（2026-12-25，隔离环境）

环境：DSH 0.4.0-alpha.1，临时 `DSH_HOME`、临时 web/headless profile、临时 SQLite 与本地 mock provider；没有使用真实凭据。

### Web 服务与 API

- 隔离 Web profile 安装当前工作区插件后，页面 200，`__DSH_BOOT__` 含插件；客户端 bundle 200（当时 131,254 字节），包含 `MemoryComposerPill`、`/selective-memory/api/session` 与 `react-dom` 引用。
- 修复可选 webServer 注入后，登录后的 `GET /selective-memory/api/session` 返回 200；未登录返回 401。
- 登录后的 `POST /selective-memory/api/action` 能 `set-session-policy`（`readMode=on-demand`、`readSpaces=[profile]`）并返回 200，随后会话状态下可见两条种子记忆；`set-session-selection` 也返回成功，未登录动作请求返回 401。

### Headless 手动注入

- 临时 headless 会话先跑一轮（不在问题里提记忆）；定位真实 session id `session-…` 后，用服务保存 `readMode=on-demand`、`readSpaces=[profile]` 和一条种子记忆选择。
- 用 `--session-id` 恢复并发送新问题；mock provider 的主请求中出现 `<memory_context>`、所选记忆全文和 `manual]` 标记。
- 恢复后的 DSH 会话日志有 31 条事件，其中一条 `user/message`（seq 25）的 `source` 为 `{kind:'dsh-selective-memory', form:'manual'}`；内容含所选记忆。
- 临时 SQLite：`session_selection` 中该会话 0 行（选择已消费）；`injection_log` 1 行，`form='manual'`，memory id 为所选条目。

### React 组件交互验证（2026-12-26 重新设计后）

在临时 React 19.3.1 + jsdom 测试台中加载**实际 `client.js`**，使用真实 `SelectiveMemoryService` 与内存数据库作为 fetch 后端，执行并断言了：

- 渲染出的按钮 `display` 为 `inline-flex`（证明 `.sm-mempill` 基础样式生效，不是此前被污染的区块）；样式行没有 `+` 开头。
- 打开后标题为「选择记忆」，没有页签；读取关闭时显示空状态，仅有「会话设置」入口。
- 进入「会话设置」后点击 `profile` 空间，策略变为 `on-demand`；`读取记忆` 开关为开。
- 点击 `自动带入` 后 `readMode=auto`；选择写入空间 `profile` 后打开 `自动收集`，`writeMode=candidates`。
- 返回选择列表：有两条可选记忆；点选第一条后 Host `selection.memoryIds` 等于该条，按钮数量徽标为 1、aria-label 含已选数量、footer 显示「本轮已选 1 / 5」、dock 行和选中标记出现。
- 再次点击取消选择；重新选择后点 dock 上的移除按钮清空；搜索「桌面版」只返回匹配条目。
- Escape 关闭，再次打开回到「选择记忆」而不是设置页。

这是真实组件与真实服务流程的 jsdom 验证；结合桌面窗口截图检查了旧版的实际错位，再通过真实 DSH 安装后页面确认当前最终样式。它不等同于逐像素视觉回归测试。

## 清理与边界

- 临时 DSH_HOME/profile、临时 SQLite、mock server、测试会话和临时测试台已删除；`desktop` profile 的更新只安装本次插件版本，不改动真实记忆内容。
- 没有对真实模型验证自动抽取的写入精确率/误记率，也没有在本次验证压缩后的重建；这些仍是 [ROADMAP](../../dsh-selective-memory/ROADMAP.md) 的余项。
