# 兼容性

本仓库当前面向 **DeepSeek Harness Desktop `0.4.0-alpha.1`**（Windows 11 实测）。三个插件都在 `package.json` 中声明：

```json
{ "engines": { "dsh": "^0.4.0-alpha.1" } }
```

这个范围接受 `0.4.0-alpha.1`、其后的 0.4 预发布和 0.4.x；更低版本会被 DSH 插件管理器以 `incompatible-version` 拒绝，`0.5.0` 起不在当前验证范围内。`dsh-selective-memory` 仍额外声明 `node >= 24.0.0`。

## 验证矩阵

| 插件 | 版本 | 类型 | DSH 范围 | 0.4.0-alpha.1 上的验证 |
| --- | --- | --- | --- | --- |
| `dsh-completion-notify` | 2.1.0 | Host + 浏览器 | `^0.4.0-alpha.1` | 46 项自动测试全绿（核心 29 + Host 接线 17）；隔离 profile 安装 / 组合 / Host 启动 / 客户端 bundle 通过；`/completion-notify` GET 实测 200 |
| `dsh-sticky-wall` | 3.1.0 | 纯浏览器 | `^0.4.0-alpha.1` | 隔离 profile 安装 / 组合 / Host 启动 / 客户端 bundle 通过；实时 `cordis_inspect` 确认侧栏、主面板、对话框与提示条注册仍有效 |
| `dsh-selective-memory` | 0.3.0 | Host + 浏览器 | `^0.4.0-alpha.1` | 104 项自动测试全绿（Host 90 + 接线 11 + 客户端 3）；隔离 profile 安装 / 组合 / Host 启动 / 客户端 bundle 通过；管理面板、状态 API 与会话选择 API 实测 200，自动创建 `memory.db`；输入区「记忆」按钮与手动注入经 React/jsdom 和真实 DSH 临时环境验证 |

更详细的步骤和原始结果见 [VERIFICATION.md](VERIFICATION.md) 的「当前适配：DSH Desktop 0.4.0-alpha.1」一节。

## 运行时环境

| 项目 | 值 |
| --- | --- |
| DSH 形态 | Desktop（Electron），`desktop` profile；隔离验证使用 `web` profile |
| DSH 版本 | `0.4.0-alpha.1`（`Runtime.getVersion`、`dsh -V` 与安装包清单一致） |
| 内嵌 Node | `24.22.3` |
| 内嵌 pnpm | `11.28.5` |
| 操作系统 | Windows 11（x64） |

## 插件依赖的 DSH 能力

| 插件 | 依赖的 DSH 能力 |
| --- | --- |
| `dsh-completion-notify` | Host：`session/event`、`user-questions/request`（从请求负载取 `agent.session`）、可选 `sessionTitle` 与 `workingDirectory`、`webServer`、`ctx.effect`。浏览器：`settings.general.item`、`shell.overlay`、`slots`、`locale`、React 模块表。系统通知本身使用 PowerShell / `osascript` / `notify-send` |
| `dsh-sticky-wall` | 纯浏览器：`sidebar.panellist`、`main`、`shell.overlay`、`locale`、可选 `shortcuts`、React、`localStorage`、`--dsw-*` 主题 token 与 `body[data-ds-dark-theme]`。**不依赖** `sessions`、`workspaces`、`uiWorkspace`、`uiConversation` 或聊天选区插槽 |
| `dsh-selective-memory` | Host：`tools`、`commands`、`llm`（可选）、`webServer`、`session/event`、`session/disposed`、`agent/pre-step`、可选 `workingDirectory`、`node:sqlite`。浏览器：`sidebar.panellist`、`main`、`shell.overlay`、`locale`、React、`--dsw-*` 主题 token、同源状态 / 动作 API |

## 0.4 升级要点

- **仅放宽 / 声明版本不够**：三个插件都加了或改为 `^0.4.0-alpha.1`；同时按 0.4 的真实类型与运行行为迁移了以下表面。
- **客户端组合行必须是包根**：0.4 的 `dsh-client-modules` 会跳过包内子路径行。`dsh-selective-memory` 0.2.0 使用的 `@local/dsh-selective-memory/host` 行在 0.4 中只加载 Host 半、不会扫描到浏览器半；0.3.0 改为 `@local/dsh-selective-memory`。`./host` 导出保留用于兼容，但不再用于 Loader 行。
- **提问 Agent 在负载里**：0.4 的 `Scoped<Agent>` 是仅用于路由的 carrier，不再暴露 `this.agent`。`dsh-completion-notify` 改读 `user-questions/request` 请求负载的 `agent.session`，并保留了必须 `next()` 的观察者语义。
- **当前工作目录归 `workingDirectory`**：`Session.header.cwd` 继续表示原始项目；Host 移动后的当前目录由 `workingDirectory.get(session)` 提供。通知的目录回退标签与记忆的工作区预设 / 召回 / 工具 / 命令均优先使用该服务，并以 `header.cwd` 兜底。
- **工具注册纳入生命周期**：`dsh-selective-memory` 的 8 个工具通过 `ctx.effect` 注册，随插件卸载 / 重载释放，不再只注册一次而丢弃 disposer。
- **通知设置行**：`settings.general.item` 在 0.4 仍受支持；本插件保留原入口位置，不改用新的可选 `settings.general.group.notifications.item` 分组，避免把兼容升级变成界面迁移。
- **未受影响**：`session/event`、`session/disposed`、`agent/pre-step`、`tools.register`、`commands.register`、`llm.stream`、`webServer.register`、`shortcuts.register`、`window.__ModuleLoader__`、React 19 与 `ctx.locale` / `ctx.slots` 的实际签名均经 0.4 源码或实时检查确认；没有使用 `JobRegistry` 子类、Cordis 监听器布尔第三参、`.` 关联服务键或已移除的会话 / 工具 API。

## 平台说明

- **Windows 11**：全部功能及隔离验证均在本机执行。
- **macOS / Linux**：通知代码为 `osascript` / `notify-send` 保留了分支，但未在真实 macOS / Linux 上验证。便签墙只依赖 Web 标准 API。
- **外部浏览器（`dsh web`）**：插件只依赖 Web 平台；隔离验证走的就是 `web` profile 的 `dsh --port 0 --no-open`，但没有另行测试外部浏览器与桌面端字体渲染差异。

## 插件市场索引兼容性

- 根目录 `index.json` 使用 **Plugin market index format 1**；每个条目固定到包含对应插件版本的 Git commit 与子目录。0.4 的市场按**安装后的清单**读取 `engines.dsh` 计算兼容性，索引本身不单独声明版本范围。
- `scripts/verify-repo.mjs` 会检查每个插件都声明非空、非 `workspace:` 的 `engines.dsh`，并要求声明了 `dsh.client` 的 bundle 在组合补丁中使用包根行。这两条是本次 0.4 迁移后新增的静态防回归检查。
- 修改插件后必须**先提交代码，再运行 `node scripts/generate-index.mjs`**；索引绑定提交，不能用旧 commit 的索引发布新版本。若尚未提交 / 推送，GitHub 上的旧索引仍指向旧版；本地生成的索引只锁定到本地提交。

## 从旧版本升级

1. 先把 DSH Desktop 更新到 `0.4.0-alpha.1`（或兼容的 0.4.x）。
2. **本地链接 / 本地文件夹**：更新插件文件后重启 DSH Desktop（Host 半需要新模块代际）；若客户端仍是旧 bundle，刷新页面。
3. **GitHub 索引 / 已发布包**：先卸载旧版本，再安装兼容的新版本并启用；0.3 及更低版本会被插件管理器直接拒绝，*不要*用版本豁免绕过——豁免不会迁移缺失的接口。
4. 在插件页确认三个插件的行状态为运行中；`dsh-selective-memory` 应同时出现左侧栏「记忆」，`dsh-sticky-wall` 应出现「便签墙」，`dsh-completion-notify` 应在设置 → 通用的「任务完成与等待确认通知」中可操作。
5. 旧数据无需迁移：通知的 Host 偏好文件、便签的 `localStorage` 键、记忆插件的 SQLite 文件与 0.3 / 0.2 版本一致。
