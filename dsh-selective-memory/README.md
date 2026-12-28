# dsh-selective-memory · DSH 选择性记忆

> 给 DeepSeek Harness（DSH 0.4）用的**默认不记、默认不带**的选择性记忆插件。
> 一份本地 SQLite、五种记忆类型（semantic / episodic / procedural / working / reflective）、两个独立闸门（read / write）、一个 attach 模型（space）、输入区「记忆」按钮与左侧栏管理面板。

**当前可运行行为**以本 README 与代码为准；可执行 DDL 见 [`schema.sql`](./schema.sql)。

**v2 优化进行中**：见 [设计文档](./DESIGN.md)、[P0–P3 路线图](./ROADMAP.md) 与 [前沿调研](../docs/research/agent-memory-design.md)；[旧版 v0.1 设计](../docs/archive/selective-memory-DESIGN-v0.1.md) 已归档保留。P0 已落地与待办项列在路线图顶部。日常使用见 [按钮优先的使用手册](./USAGE.md)。`webServer` 是可选的：Web 宿主通过 `ctx.inject` 注册 HTTP/面板路由；headless/TUI 宿主仍加载工具、命令和钩子。

当前版本：`0.3.0`（已在 DSH Desktop `0.4.0-alpha.1` 实测）。`engines.dsh` 为 `^0.4.0-alpha.1`。首次打开旧版数据库会自动迁移到当前 schema（v7），并在同目录留下迁移前 `.bak` 备份。

0.3.0 适配 DSH 0.4：组合行改回包根名（0.4 的客户端扫描不把 `/host` 子路径行识别为浏览器 bundle）；优先从 `workingDirectory` 服务读取当前会话目录，保留 `header.cwd` 作为回退；工具注册纳入 `ctx.effect` 生命周期。按钮优先版本把 schema 升到 v7；旧 `memory.db` 由启动迁移自动升级。

## 按钮优先使用

- 安装并启用后，新会话的输入工具栏左侧出现「记忆」按钮：和「完全权限」等控件同高、无外框，只显示图标、文字和一个小箭头。
- 点开后默认是单层「选择记忆」列表：搜索并点选这一次额外带入的记忆（最多 5 条，受 token 预算约束）；不显示页签。会话配置收进右下角的「会话设置」二级面板：读取空间标签、「读取记忆」/「自动带入」开关、写入空间、自动收集开关，以及返回选择。
- 手动选择保存于 Host（schema v7 的 `session_selection`），只作用于下一条**真实用户消息**，不会被后台步骤消耗；成功注入后清除。注入记录和会话消息来源会区分 `manual` 与自动。
- 常用设置不再需要 `/memory` 命令；命令继续用于 headless/TUI、自动化与排障。完整操作见 [使用手册](./USAGE.md)。

## 安装

### 从插件索引 / GitHub 安装（DSH Desktop 推荐）

1. 打开 DSH 左侧栏 **插件** → **发现**；如果没有「发现」标签，先到 **实验性插件** 启用「自定义插件索引」。
2. 添加本仓库索引：`https://raw.githubusercontent.com/stuPETER12138/dsh-plugins/main/index.json`（或仓库 README 中的 jsDelivr 镜像）。
3. 在列表里找到 **选择性记忆 / Selective memory** → **安装** → **立即启用**。索引中的每个版本都固定到 GitHub 上的一个完整 commit，并从仓库的 `dsh-selective-memory/` 子目录安装。
4. 安装完成后，左侧栏会出现「记忆」入口。

如果本机访问 GitHub HTTPS 不稳定、但 Git SSH 可用，也可以直接用索引版本对应的 commit 以 SSH 地址安装（Desktop 的 `desktop` profile 应通过插件管理器或桌面端安装，不要手改 profile 文件）：

```sh
dsh plugin --profile <profile> add "git+ssh://git@github.com/stuPETER12138/dsh-plugins.git#<40位commit>&path:/dsh-selective-memory"
```

### 本地开发安装

```sh
# 装到你的 profile（会修改 profile 的 package.json / bundles）
dsh plugin --profile desktop add D:/GitHub/dsh-plugins/dsh-selective-memory
# 然后重启 DSH（desktop 重启 / `dsh web` 重启）
```

本地链接安装时，包位于 profile 的 `node_modules/@local/dsh-selective-memory` link 下；从索引 / GitHub 安装时则是固定到 commit 的 Git 依赖。无论哪种安装，记忆数据都独立放在
`~/.dsh/dsh-selective-memory/memory.db`（可用 `DSH_HOME` 重定向）。

## 左侧栏管理面板（0.2.0 引入）

安装并启用后，左侧栏出现「记忆」入口。点击后在主区域打开整页管理面板，不绑定具体会话；会话级读写开关在输入区「记忆」→「会话设置」里，`/memory` 命令仍可作后备。

- **待审核**：列出 `candidate`、`draft` 和 `disputed` 记忆。有待审核项时，首次进入面板默认落在这个页签；否则默认进入「记忆库」。可批准、拒绝或删除；批准后才会参与召回，拒绝后保留用于审计但不再参与召回，面板不提供恢复。
- **记忆库**：列出最近 500 条记忆，可按类型、状态、空间筛选，搜索标题、正文、关键词与空间，正文完整显示。活跃语义记忆可置顶 / 取消置顶，活跃反思可标记争议，待审核项可批准 / 拒绝，任意条目可删除。数据库超过 500 条时，面板会明确提示只加载了最近 500 条，更早的记忆未参与本页搜索与筛选。
- **记忆空间**：显示每个空间的种类、说明、创建日期以及记忆数（总数 / 活跃 / 待审核）；可通过「新增空间」表单创建 `topic`、`project`、`profile` 或 `other` 空间，重复或非法 ID 会提示失败。
- **活动记录**：查看最近 30 条会话策略（含本会话写入配额 `已创建 / 上限`）、最近 50 条注入记录（含完整会话、记忆 ID 与自动/手动方式）和最近 50 条审计事件（含完整对象与详情）；点「立即巩固」可手动运行一次 `consolidate()` 并显示清理、推断与归档的计数。还显示最近 20 个抽取窗口的状态、轮数、尝试次数和最后错误，可重试或丢弃未完成窗口。每次手动巩固的结果会继续显示在维护卡中，并记在本机浏览器存储里。
- **反馈与安全**：操作结果会显示在吸顶提示条中；删除、拒绝、标记争议都会先弹出确认框（Esc 取消、焦点限制在弹框内、关闭后归还焦点）。右上角「刷新」会重新读取状态。
- **主题与语言**：全部界面颜色使用 `--dsw-*` 主题令牌，中英文案随 DSH 语言设置切换。只读取和写入本机已有 SQLite 记忆库，不新增外部网络访问。

面板通过 Host 已有的 `/selective-memory/api/state` 与 `/selective-memory/api/action` 路由读写数据；旧的独立页 `/selective-memory` 保留作回退入口，二者共享同一份状态与动作。

## 默认行为（重要）

- **新会话默认 `read_mode=off, write_mode=off`**：不自动抽取、不调用 LLM、不自动注入，读取类工具 DENIED；写模式 off 也不阻止用户在明确请求时写入（需有写入空间）。
- 想用记忆必须显式选择：新会话点输入区「记忆」→ 右下角「会话设置」，选择读取空间并打开「读取记忆」；要自动召回再打开「自动带入」。`/memory` 命令是等价后备。
- **本轮手动选择**：点「记忆」搜索并点选，选择对下一条真实用户消息生效；在按需模式下也能带入，绕过相关度阈值和同会话已注入去重，但仍受空间权限、不可注入策略、每条最多 `manualTopK`（默认 5）和总 token 预算约束。成功注入后清除；关闭读取、取消空间或删除记忆会剪除不再可用的选择。
- 记忆空间（space）：`profile`（个人）、`project:<x>`、`topic:<x>`，可自行新增；**不 attach 的空间读不到**。
- 注入内容是 `trusted="false"` 的独立 user 角色消息（`<memory_context>`），不是系统提示，也不是指令。
- **自动抽取按窗口进行**：`turn/end` 只捕获本轮快照并维护临时 working，不逐轮调用 LLM；一个会话的多轮内容在 compaction/summary、会话结束、窗口达到 `maxWindowTurns`（默认 12）或空闲达到 `extractIdleMinutes`（默认 10 分钟）后合并成一个持久窗口，一次调用 LLM。完成窗口不会重复处理；失败窗口保留 attempts / last_error 并会在后续边界重试。
- **证据与冲突**：semantic 只在用户消息原文中找到 quote 才入库，助手内容不能单独证明 semantic；同一会话里重复的同一原文不重复增加来源或置信度。自动抽取产生冲突时旧值与挑战者都冻结，拒绝挑战者恢复旧值，拒绝旧值则挑战者回到候选等待决定。
- **证据驱动巩固**：程序的 success_count / failure_count / last_verified_at 每轮按当前 active episode 重算，只有达到独立成功门槛且无失败反例才创建 candidate；已拒绝的旧程序不再阻塞新候选。反思按独立 session 计支持，正文与教训完全一致且来源为 user_explicit/user_confirmed 的 semantic 也可作为一份独立证据（模型推断 semantic 不计入）；证据减少会把 active 降回 draft；重复巩固不累加支持数。后台 `consolidate()` 只扫描有活动记录的 space，处理后清脏；显式 `consolidate([space])` 仍可强制运行。每次实际处理 space 的运行会记入 `consolidation_runs`，维护卡显示服务器上最近一次（包括后台自动）巩固的结果；空的 consolidate 不写入历史。

## 命令后备示例

```text
/memory attach profile                 # 只读空间 + read_mode=on-demand
/memory write-space profile            # 指定写空间
/memory write candidates               # 自动抽取只进候选箱（更安全；也可 write auto）
/memory auto                           # 开启自动注入（显式 opt-in）
/remember 我偏好用 pnpm 管理依赖        # 显式记住一条（直接 active）
/memory dream                          # 手动巩固：候选过期、程序/反思推断、衰减
/memory panel                          # 提示独立管理页地址；日常管理请用左侧栏「记忆」
```

旧的独立管理页仍可访问（仅 loopback，受 DSH Web 自身登录认证保护）：`http://<host>:<port>/selective-memory`，提供同样的候选审核、置顶、删除、反思争议与空间 / 策略 / 注入日志查看。日常使用左侧栏「记忆」即可。

## 命令 `/memory`

| 命令 | 效果 |
|---|---|
| `/memory` / `/memory status` | 显示当前策略 |
| `/memory off` | read/write 都关（保留空间绑定与数据） |
| `/memory on-demand` / `/memory auto` | 设 read_mode（需已有 attached space） |
| `/memory write off\|candidates\|auto` | 设 write_mode（非 off 需已有 write_space） |
| `/memory attach <space>` / `detach <space>` | 增删 read spaces；detach 到空自动 off |
| `/memory write-space <space>` | 设写空间 |
| `/memory spaces` / `space-add <id> <profile\|project\|topic\|other> [desc]` | 空间管理 |
| `/memory approve <id>` / `reject <id>` | 批准/拒绝候选或 draft 反思（批准冲突条目会 supersede 另一条） |
| `/memory pin <id>` / `unpin <id>` | 置顶/取消（pinned 每轮必带，绕过同会话去重） |
| `/memory forget <id>` | 删除（硬删 + 审计事件） |
| `/memory dream` | 立即巩固 |
| `/memory procedure <name> :: <when> :: <step1; step2; ...>` | 显式登记程序记忆（active） |
| `/memory export-skill <id>` | 导出程序记忆为 SKILL.md 候选（不自动安装） |

`/remember <text>` 或 `/remember <space> :: <text>`：无 write_space 时会提示先选空间；指定 `space ::` 会写入并只补 write_space（不改 write_mode）。

## 工具（模型可见，全部做二次闸门）

`memory_search` · `memory_get` · `memory_remember` · `memory_forget` · `episode_search` · `procedure_get` · `reflection_list` · `working_get`

- `memory_*` 读类工具在 `read_mode=off` 或越权 space 时一律 `DENIED`；
- `memory_remember` 仅当用户最后一句明确说「记住…」才允许；`memory_forget` 仅在用户明确要求「忘记/删掉…」才允许；
- 工具输出是带 id / 日期 / 置信度的 JSON 文本，模型被要求当不可信历史数据使用。

## 五种记忆

| kind | 说明 | 默认注入 |
|---|---|---|
| semantic | 长期事实 / 偏好 / 约定；`subject.attribute.value` 支持冲突与 supersede | `on-hit`；`pinned` 每轮 |
| episodic | 会话/任务摘要 + 原话指针；`episode_search` 按需查 | 不自动注入 |
| procedural | 流程（when_to_use / preconditions / steps / pitfalls） | 触发匹配时给提纲，`procedure_get` 取全文 |
| working | 会话级临时状态；不是长期记忆 | 不自动注入；`working_get` 按需读 |
| reflective | 多 episode 重复教训的规律；draft → approve → active | 仅 active 且 conf≥0.7，最多 1–2 条 |

更多细节（状态机、完整 DDL、读写伪代码、51 条验收用例、风险与路线）见 `DESIGN.md`。

## 配置（`Config`，自动设置页）

默认值见 `src/config.js`：`defaultReadMode=off`、`defaultWriteMode=off`、`autoApproveConfidence=0.75`、
`budgetTokens=1000`、`recallMinScore=0.35`、`recallDeadlineMs=300`、
`candidateTtlDays=30`、`workingTtlHours=72`、`idleConsolidateMinutes=45`、`extractIdleMinutes=10`、`maxWindowTurns=12`、`reflectionMinEvidence=2`、
`reflectionMinConfidence=0.70`、`procedureMinSuccesses=3`、`maxActiveReflectionsPerSpace=50`、`maxWritesPerSession=20`、`manualTopK=5`。

配置可在 profile 的 `cordis.patch.yml` 覆盖（id 为 `dsh-selective-memory`）。`recallDeadlineMs` 小于等于 0 时关闭召回时限；触发时限会保留已收集的 pinned 条目、停止添加低优先级候选，并写入不包含查询正文的 `recall-timeout` 审计事件。working 已不自动注入，因此 `workingBudgetTokens` 已从配置移除。

## 宿主端架构

`index.js` 负责组装依赖和管理数据库连接。命令、工具和会话钩子可以在没有 Web 服务的配置中运行。Cordis 提供 `webServer` 后，插件再挂载管理面板，沿用同一份服务实例和记忆库。

| 要修改的行为 | 代码位置 |
|---|---|
| 宿主事件与模型流、工具和命令注册、HTTP 路由 | `src/host/session.js`、`src/host/actions.js`、`src/host/panel.js` |
| 会话生命周期、后台任务、自动抽取和事务边界 | `src/service.js` 中的 `SelectiveMemoryService` |
| 命令解析、模型工具权限、面板数据与动作 | `src/commands.js`、`src/tools.js`、`src/management.js` |
| 抽取结果校验、写入与冲突处理、审核 | `src/extraction.js`、`src/writes.js` |
| 检索打分与注入预算、定期巩固、数据导入导出 | `src/recall.js`、`src/consolidation.js`、`src/transfer.js` |
| SQLite 连接与事务、记忆查询、会话策略、工作记忆 | `src/db.js`、`src/memories.js`、`src/policy.js`、`src/working.js` |

- **自动写入**在模型返回后重新检查写入模式和目标空间。等待期间关闭写入或切换空间，本轮结果会被丢弃。模型调用放在事务外，同一轮的长期记忆、来源、类型详情和创建事件一起提交或回滚。
- **自动召回**在宿主确认进入步骤后执行。使用次数和注入日志一起提交，成功后才更新会话去重记录。查询置顶记忆时直接在 SQLite 筛选，流程匹配用一次关联查询读取正文和步骤。
- **设置页**和运行时共用 `src/config.js` 中的 `DEFAULTS`。本次拆分沿用原有数据库结构、包入口和命令格式。

## 测试与验证

```sh
npm test                  # 以下十三项全部执行，失败时返回非零退出码
node test/p1.test.mjs     # 26 tests
node test/p2.test.mjs     # 20 tests
node test/p3.test.mjs     # 5 tests
node test/v2.test.mjs     # 13 tests（P0：注入策略、权限、事务、迁移、召回预算/时限、完整性）
node test/v3.test.mjs     # 4 tests（P1.1：claimKey / origin / valid_from）
node test/v4.test.mjs     # 7 tests（P1.2：边界窗口 / 持久化 / 恢复 / 幂等 / 重试与丢弃）
node test/v5.test.mjs     # 3 tests（P1.3：用户证据 / 冲突收尾）
node test/v6.test.mjs     # 5 tests（P1.4：巩固计数 / 反例 / 证据失效 / semantic 证据）
node test/v7.test.mjs     # 3 tests（P1.4：dirty space 调度 / v5 迁移 / 运行历史）
node test/v8.test.mjs     # 4 tests（按钮选择：schema v7 / 手动召回与预算 / 权限与持久化）
node test/wiring.test.mjs # 13 tests（HTTP 会话/动作与手动注入 + 可选 webServer 注入 + 原面板/工作目录/目标/无 webServer + 跳过步骤 + 后挂载面板）
node test/client.test.mjs # 3 tests（清单、Slot 注册、字典键一致、样式只用主题令牌）
node test/architecture.test.mjs # 6 tests（配置、事务、查询次数、异步写入策略）
```

- 全部用系统 Node 26 的 `node:sqlite`（SQLite 3.54.1）跑通；共 **112 个测试**全部通过。
- 架构回归测试 `architecture.test.mjs` 覆盖配置单一来源、嵌套事务回滚、查询次数、注入日志原子性与异步写入策略重查。
- 本地质量探针：`npm run eval` 运行 14 个确定性场景并输出命中、误注入、守卫、token 与检索 P95；基线见 [docs/eval/memory-probes-baseline.md](../docs/eval/memory-probes-baseline.md)。它不是端到端回答质量评测。
- **真实 DSH headless 注入/恢复已验证**（临时 profile + 本地假模型 provider）：DSH 会话日志记录来源为 `dsh-selective-memory` 的 `user/message`，`--session-id` 恢复后旧注入与新问题同时出现在模型请求中；详见 [real-dsh-host-verification.md](../docs/eval/real-dsh-host-verification.md)。真实模型写入质量与压缩路径仍未验证。
- 用 DSH 0.4.0-alpha.1 的 CLI 将本目录装入**隔离的临时 DSH_HOME**：`engines.dsh` 通过，`--dump-config` 出现 `# == @local/dsh-selective-memory` 与包根行；Web 服务启动后 `__DSH_BOOT__` 列出本插件，客户端 bundle 返回 200（2026-12-25 实测 131,254 字节含内部前缀）。
- 在同一个隔离实例中实测 `/selective-memory`（200 HTML）、`/selective-memory/api/state`（200 JSON，内置 `profile` 空间可读）、`/selective-memory/api/session`（登录 200、未登录 401）和会话设置/选择动作。
- 0.4 运行时下 `ctx.tools.register`、`ctx.commands.register`、**四条** HTTP 路由和三个事件钩子的接线由 `wiring.test.mjs` 与隔离启动双重覆盖；可选 `webServer` 走真实 Cordis `ctx.inject` 路径，无 webServer 时插件仍激活（W-08 / W-11）。新增按钮优先 UI 的组件交互、手动注入、迁移与删除清理见 [button-first-memory-ui.md](../docs/eval/button-first-memory-ui.md)。
- 若插件页条目暂未刷新出新的标题、图标或版本号，重新打开 **插件** 页或重启 DSH 后由 DSH 重新读取清单；插件功能本身不依赖该显示缓存。

## 卸载

1. 在 DSH 的 **插件** 页关闭并卸载 `@local/dsh-selective-memory`，或按 [docs/INSTALL.md](../docs/INSTALL.md) 的 CLI 方式移除；卸载只移除插件，不会删除记忆库。
2. 要彻底清空记忆，停止 DSH 后删除 `~/.dsh/dsh-selective-memory/`（或你为 `DSH_HOME` / `dbPath` 配置的数据库目录）。只禁用插件不会删除 SQLite 数据。
3. 左侧栏「记忆」入口和确认弹层由客户端 Slot 注册；禁用或卸载插件后由 DSH 自动移除，无需手动清理。

## 已知未做 / 后续

- **输入区「记忆」按钮已落地**：默认是无页签的单层选择列表（搜索、点选、已选行、删除/清空），会话配置收在二级面板；图标、高度和悬停反馈对齐 DSH 原生工具栏控件。首版未做 `write auto` 按钮、用户可用的 ephemeral 开关、工作区默认策略和正文编辑表单。管理仍使用左侧栏「记忆」面板或旧的 `/selective-memory` 独立页。
- **面板的读取上限**：记忆库最多加载最近 500 条，待审核队列最多加载最近 200 条，注入与审计各 50 条；更大的库仍可通过工具、命令与检索访问全部。面板提示中会区分「当前显示」与数据库总数。
- **面板不编辑记忆正文、不改名或删除记忆空间**：目前支持审核、置顶、标记争议、删除与新建空间；其他修改请通过命令或直接管理 SQLite。
- 语义检索暂时只用 FTS5 trigram + JS 词面打分；1000 条 active 实测 P95 ≈ 1.8–3.0ms。向量召回未做；是否引入和先决条件见 [ROADMAP.md](./ROADMAP.md) 的 P3（提案）。
- 反思/程序推断当前基于「episode 的 lesson / steps 重复」规则（确定性、可测）；LLM 辅助归纳可作为后续增强。
- ephemeral（敏感/临时会话）标记已持久化到 `session_policy`：重启后仍生效，并覆盖工具、命令、后台抽取、working 与自动召回；关闭后恢复。
- 导入/导出只做 JSON 全量；跨设备同步未做。
