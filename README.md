# dsh-plugins

一组自研的 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) Web 插件，在本机 DSH Desktop 上日常使用。每个插件都是独立的文件夹、独立的 npm 包（`@local/dsh-*`），可以单独安装、单独卸载。

**当前适配版本：DSH Desktop `0.4.0-alpha.1`**（Windows 11 实测）。三个插件都在 `package.json` 的 `engines.dsh` 中声明 `^0.4.0-alpha.1`；更低版本会被 DSH 插件管理器拒绝，不冒充兼容。所有插件均为纯 ESM，无第三方 npm 依赖、无需构建步骤。

## 插件一览

| 插件 | 包名 / 版本 | 功能 | 在 DSH 里从哪里用 |
| --- | --- | --- | --- |
| [dsh-completion-notify](dsh-completion-notify/README.md) | `@local/dsh-completion-notify` · 2.1.0 | 会话跑完任务、出错、中断，卡在等你授权/回答，或后台任务结束时，由 DSH 主进程弹出**操作系统通知**，标题写明是哪个会话；可按类别开关、设静音时段、合并突发通知、给未处理的授权补一条提醒，并在设置里看到投递状态与最近记录 | 设置 → 通用 → 「任务完成与等待确认通知」（开关 + 测试通知 + 更多设置） |
| [dsh-sticky-wall](dsh-sticky-wall/README.md) | `@local/dsh-sticky-wall` · 3.1.0 | 左侧栏的**便签墙**：任何页面按 `⌘/Ctrl + Shift + K` 就能浮出记录框，Enter 就把想法落到墙上；整页负责找回、置顶、六种纸色、搜索、编辑与撤销删除，长短不一的便签用浏览器原生多列紧密排列。处理完的便签点「完成」收进「已完成」，不占墙面、随时可恢复。**只做便签**：不关联会话，也不再收藏会话文字 | 左侧栏「便签墙」+ 全局快捷键 |
| [dsh-selective-memory](dsh-selective-memory/README.md) | `@local/dsh-selective-memory` · 0.3.0 | **默认不记、默认不带**的选择性记忆：本地 SQLite、五种记忆类型、会话级读写闸门与记忆空间；输入区「记忆」按钮可设置当前会话、按需或自动召回并手动选择本轮记忆；左侧栏「记忆」管理面板可审核候选与反思、筛选和搜索记忆库、置顶或删除记忆、新建空间，并查看策略、注入与审计记录 | 输入区「记忆」+ 左侧栏「记忆」+ 命令后备（[使用手册](dsh-selective-memory/USAGE.md)） |

> **dsh-selective-memory 的 v2 方向（实施中）**：把插件收敛为本地、默认关闭、由用户共治的跨会话记忆层；P0 的注入策略、权限、事务/迁移、召回预算/去噪、来源完整性与本地探针基线已落地，P1 的 claim 元数据、边界窗口与证据冲突收尾也已开始落地，进度见 [P0–P3 路线](dsh-selective-memory/ROADMAP.md)。另见[前沿调研](docs/research/agent-memory-design.md)与 [v2 设计](dsh-selective-memory/DESIGN.md)。当前可运行行为仍以插件 README 和代码为准。

## 安装

三种方式任选其一，**每个插件单独安装**。完整步骤、卸载与常见问题见 [docs/INSTALL.md](docs/INSTALL.md)。

### 方式 A：从插件索引安装（DSH 插件页「发现」标签）

前提：插件页有 **发现 / Discover** 标签（即启用了 DSH 的可选插件「自定义插件索引」），且本机能访问 GitHub。

1. 打开 **插件** 页 → **发现** 标签 → **添加索引源**。
2. 填入本仓库的索引地址（任选其一）：

   ```text
   https://raw.githubusercontent.com/stuPETER12138/dsh-plugins/main/index.json
   ```

   如果 `raw.githubusercontent.com` 在你的网络下不可达，可用 jsDelivr 的 GitHub 镜像之一（内容相同，可能有几小时 CDN 缓存）：

   ```text
   https://cdn.jsdelivr.net/gh/stuPETER12138/dsh-plugins@main/index.json
   https://fastly.jsdelivr.net/gh/stuPETER12138/dsh-plugins@main/index.json
   https://gcore.jsdelivr.net/gh/stuPETER12138/dsh-plugins@main/index.json
   ```

3. 在列表里找到插件 → **安装** → **立即启用**。

索引里的每个版本都固定在 GitHub 的具体 commit 上，从仓库对应子目录安装，不需要手动 clone。

### 方式 B：从本地文件夹安装（离线、最稳）

1. 获取仓库：

   ```powershell
   git clone https://github.com/stuPETER12138/dsh-plugins.git D:\github\dsh-plugins
   ```

   也可以直接下载 ZIP 解压。
2. 打开 DSH Desktop → 左侧栏 **插件** → 右上角 **添加插件**。
3. 填入**某个插件文件夹的绝对路径**，例如：

   ```text
   D:\github\dsh-plugins\dsh-sticky-wall
   D:\github\dsh-plugins\dsh-selective-memory
   ```

4. Host 读出包名/版本/简介后点 **安装**，完成后再点 **立即启用**（或之后在「已安装插件」里打开开关）。
5. 其他插件重复第 3–4 步即可。一般即时生效；若界面没变化，刷新页面或重启 DSH Desktop。

> 路径必须是**绝对路径**（可以是 `link:` 前缀），相对路径会被插件管理器拒绝。

### 方式 C：让 DSH 里的 Agent 安装

在 DSH 对话里直接说：

> 把 `D:\github\dsh-plugins\dsh-completion-notify` 安装到当前 profile 并启用。

Agent 会调用插件管理器完成同样的「安装 + 启用」流程（需要 danger-full-access 或一次审批）。

### 方式 D：命令行（适用于 `dsh` CLI profile）

```powershell
dsh plugin --profile <profile> add "link:D:\github\dsh-plugins\dsh-sticky-wall"
```

DSH `0.4` 的这条命令会在安装依赖后**自动把组合包加入 profile 的 `dsh.profile.bundles`**；重启该 profile 生效。Desktop 的 `desktop` profile 建议用方式 A/B，由桌面端自己管理依赖。

## 兼容性与验证

- 测试环境：Windows 11、DSH Desktop **`0.4.0-alpha.1`**（内嵌 Node `24.22.3`、pnpm `11.28.5`）。三个插件均已更新 `engines.dsh` 并通过隔离 profile 的 0.4 全链路验证。
- 自动测试共 **150 项**全绿：`dsh-completion-notify` 46 项（核心规则 29 + Host 接线 17），`dsh-selective-memory` 104 项（Host、P0 回归、P1 claim/窗口/证据/巩固/调度回归、按钮会话设置与手动召回、无需 webServer 的 headless 组合与可选服务注入、HTTP 面板、工作目录适配、客户端注册与样式约束）；`dsh-sticky-wall` 为纯浏览器插件，由真实 0.4 bundle 服务与隔离安装链路覆盖。
- `scripts/verify-install.ps1` 在 `0.4.0-alpha.1` 上通过 **30 项检查**：三个插件均安装、进入组合、Host 启动并列出客户端 bundle。`dsh-selective-memory` 0.3.0 的 0.4 面板与状态路由也已实测返回 200；详见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。
- 0.4 适配要点：`dsh-selective-memory` 的组合行改用包根名（0.4 的客户端扫描会忽略 `/host` 子路径行）；通知和记忆插件读取 `workingDirectory` 服务而非只信原始 `session.header.cwd`；通知插件从 `user-questions/request` 负载取 Agent，不再依赖 0.4 已不暴露属性的 scoped carrier。
- 全部插件已声明 `engines.dsh: "^0.4.0-alpha.1"`，更低版本会被 DSH 明确拒绝；升级 DSH 后请先看 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)。
- 全部插件不依赖第三方 npm 包，也不需要编译；没有 `node_modules`。

## 安全与隐私

- 不收集遥测，不上传会话内容。
- `dsh-completion-notify` 只调用本机系统通知通道：Windows 上是一个按需启动、空闲退出、随宿主 stdin 结束的 PowerShell 助手（WinRT toast，~65 MB 常驻、单条 ~10 ms），macOS / Linux 用 `osascript` / `notify-send`；偏好写在 `$DSH_HOME/cache/dsh-completion-notify/prefs.json`。
- `dsh-sticky-wall` 是纯前端便签插件，数据存在浏览器 `localStorage`；3.0.0 起不再读取或写入会话书签数据。
- `dsh-selective-memory` 的所有记忆保存在本机 `$DSH_HOME/dsh-selective-memory/memory.db`（默认 `~/.dsh/dsh-selective-memory/memory.db`）；管理面板只通过本机回环且需要 DSH 认证的 HTTP 路由读写这份数据，不上传会话内容。
- 插件页/索引安装时，pnpm 会访问 npm 源；索引安装还会访问 GitHub。这是 DSH 安装插件的正常网络行为。

## 仓库结构

```text
dsh-plugins/
├─ dsh-completion-notify/   # 每个插件：独立的 package.json + cordis.patch.yml + 源码 + README
├─ dsh-sticky-wall/
├─ dsh-selective-memory/    # 选择性记忆 Host 半 + 左侧栏管理面板（需 DSH 0.4.x）
├─ index.json               # DSH 插件市场索引（format 1），供「发现」标签使用
├─ docs/
│  ├─ INSTALL.md            # 安装 / 升级 / 卸载 / 排错
│  ├─ COMPATIBILITY.md      # 兼容性矩阵与版本说明
│  ├─ DEVELOPMENT.md        # 插件结构、开发、构建与发布流程
│  ├─ DESIGN.md             # 各插件共用的视觉规则与 kill-ai-slop 复查记录
│  ├─ VERIFICATION.md       # DSH 0.4.0-alpha.1 当前验证与历史实测记录
│  ├─ research/             # 前沿 agent 记忆设计调研
│  └─ archive/              # 旧版设计稿归档
├─ scripts/
│  ├─ generate-index.mjs    # 重新生成 index.json
│  ├─ verify-repo.mjs       # 仓库静态校验
│  └─ verify-install.ps1    # 隔离 profile 安装/启动验证
├─ LICENSE                  # MIT
└─ README.md
```

## 开发

想改代码或新增插件：见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)；界面规则（颜色、字号、圆角、动效与文案）见 [docs/DESIGN.md](docs/DESIGN.md)。记忆系统的前沿调研、v2 设计与待实施路线见 [docs/research/agent-memory-design.md](docs/research/agent-memory-design.md)、[dsh-selective-memory/DESIGN.md](dsh-selective-memory/DESIGN.md) 和 [ROADMAP.md](dsh-selective-memory/ROADMAP.md)（均为提案）。提交前跑一遍：

```powershell
node scripts/verify-repo.mjs
node scripts/generate-index.mjs   # 需要提交后重新生成索引
```

## English

Three personal [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) web plugins, each an independent package (`@local/dsh-*`), verified on **DSH Desktop 0.4.0-alpha.1**. Each manifest declares `engines.dsh: ^0.4.0-alpha.1`.

| Plugin | What it does |
| --- | --- |
| `dsh-completion-notify` | OS notifications (task finished / errored / waiting for approval or answer / background job done) sent by the DSH host, titled with the session, with per-category switches, quiet hours, burst digests, an approval reminder, delivery health, and recent history. |
| `dsh-sticky-wall` | A notes-only sticky wall in the left sidebar, plus `⌘/Ctrl + Shift + K` anywhere to capture a note with Enter; the browser's own multi-column layout packs notes of any height. The wall handles search, pinning, six paper colors, editing in a shared dialog, and undoable deletes; handled notes move to a Done shelf and can be restored. No session coupling and no chat bookmarks. |
| `dsh-selective-memory` | Selective memory that remembers and injects nothing by default: a local SQLite store, five memory kinds, per-session read/write gates, and isolated memory spaces. The left-sidebar Memory panel reviews candidates and reflections, searches and filters the library, pins or deletes memories, creates spaces, and shows policies, injections, and audit events. Requires DSH 0.4.x. |

**Install (offline):** clone this repo, open **Plugins → Add plugin** in DSH Desktop, and paste the absolute path of one plugin folder (for example `D:\github\dsh-plugins\dsh-sticky-wall`). Install and enable it, then repeat for the others.

**Install (plugin index):** if your Plugins page has a **Discover** tab, add this index URL and install from the list:

```text
https://raw.githubusercontent.com/stuPETER12138/dsh-plugins/main/index.json
```

More: [docs/INSTALL.md](docs/INSTALL.md) · [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) · [docs/VERIFICATION.md](docs/VERIFICATION.md)

## License

[MIT](LICENSE)
