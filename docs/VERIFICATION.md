# 验证记录

## 当前适配：DSH Desktop 0.4.0-alpha.1（2026-12-24）

本仓库三个插件均升级到 DSH `0.4.x`：`dsh-completion-notify` 2.1.0、`dsh-sticky-wall` 3.1.0、`dsh-selective-memory` 0.3.0。清单统一声明 `engines.dsh: ^0.4.0-alpha.1`；所依据的 0.4 变更面、接口替代与边界见 [COMPATIBILITY.md](COMPATIBILITY.md)。

### 环境

- DSH Desktop `0.4.0-alpha.1`（`Runtime.getVersion`、`dsh -V` 与 `@deepseek-ai/dsh/package.json` 一致）。
- Windows 11；Desktop 内嵌运行时 Node `24.22.3`、pnpm `11.28.5`。
- 隔离安装使用 DSH 自带 CLI：`resources/runtime/cli/bin/dsh.cmd`，`DSH_HOME` 指向新建的系统临时目录，使用 `--from-default-profile web` 的临时 profile，不触碰真实 `desktop` profile。

### 结果汇总

| 验证 | 结果 |
| --- | --- |
| `node scripts/verify-repo.mjs`（含新增 `engines.dsh` 与客户端包根行检查） | **221 checks / 0 failure / 0 warning** |
| `dsh-completion-notify` 自动测试 | **46 pass / 0 fail**：`core.test.mjs` 29、`host.test.mjs` 17 |
| `dsh-selective-memory` 自动测试 | **60 pass / 0 fail**：`p1` 26、`p2` 20、`p3` 5、`wiring` 6、`client` 3 |
| `scripts/verify-install.ps1` 真实 0.4 运行时链路 | **30 checks / 0 failure**：三个插件全部安装、进入 `dsh.profile.bundles`、组合树出现包根行、Web 服务启动、`__DSH_BOOT__` 列出三个客户端模块、各 client bundle 返回 200、未知 bundle 为 404、服务日志无加载错误 |
| 隔离实例 Host 操作探测 | 首页 200；`GET /completion-notify` 200 且 `prefs.enabled=true`；`GET /selective-memory/api/state` 200（1 个内置空间）；`GET /selective-memory` 200（7,102 字节）；隔离 `DSH_HOME/dsh-selective-memory/memory.db` 已自动创建；服务 stderr 为空 |
| `index.json` 真实校验器 | DSH 0.4 自带 `@deepseek-ai/dsh-plugin-market-index` 的 `parseMarketIndex` 与 `marketInstallTarget` 通过：format 1、3 个插件，版本 `2.1.0` / `3.1.0` / `0.3.0` 均固定到包含本次代码的提交 `097ec32`，可生成三条 Git 安装地址 |

**真实 `desktop` profile 的已链接插件**：在运行中的 0.4 Desktop 上对已有 link 安装的 `include:completion-notify` 与 `include:sticky-wall` 各执行一次 `set_plugin(enabled: true)` 触发重组合，结果均为 `application: applied`、`warnings: []`。随后的 `list_bundles` 显示版本 `2.1.0` / `3.1.0`，`list_plugins` 显示两行 `enabled: true`、`fiberPhase: active`；`Slots.listSubTree` 仍看到 `settings.general.item` 的 `completion-notify` 占位，以及 `sidebar.panellist` / `main` / `shell.overlay` 的 `sticky-wall` 占位。未向该 profile 自动安装原本不存在的 `dsh-selective-memory`。

### 0.4 迁移内容与对应证据

1. **版本门槛**：三个插件分别写入 `engines.dsh: ^0.4.0-alpha.1`。修复前，`dsh-selective-memory` 0.2.0 因 `>=0.3.0-alpha.1 <0.4.0-0` 被 0.4 以 `incompatible-version` 拒绝；修复后安装通过。`verify-repo` 现在还要求每个插件都有非空、非 `workspace:` 的范围。
2. **记忆插件的客户端 bundle**：迁移中实测发现，0.2.0 的 `@local/dsh-selective-memory/host` 子路径组合行在 0.4 中不会再被 `dsh-client-modules` 当作客户端包（Host 行仍加载，但 `__DSH_BOOT__` 缺客户端模块）。0.3.0 把 `cordis.patch.yml` 改回包根名 `@local/dsh-selective-memory` 后，bundle 200 提供并列出；`verify-repo` 新增「声明 `dsh.client` 的 bundle 必须使用包根行」检查。
3. **通知的提问观察者**：0.4 的 `Scoped<Agent>` 改为仅路由 carrier，不暴露 `this.agent`。`index.js` 从 `user-questions/request` 的请求负载读取 `agent.session`；`host.test.mjs` 新增 / 改写了以空 carrier 调用、仍能从负载识别会话并继续 `next()` 的用例；17 项 Host 测试全绿。`core.js` 对 0.4 的 `TurnEndReasonMap`（含 `error.error`、`interrupted`、`forked`）的分类与既有测试一致。
4. **当前工作目录**：0.4 的 `Session.header.cwd` 继续表示原始项目，Host 移动后的当前目录由 `workingDirectory.get(session)` 提供。通知插件的目录回退标签新增服务优先读取测试；记忆插件的 pre-step、工具、命令、会话结束事件都改用当前目录，并新增 `W-06`，用临时 SQLite 与工作区预设验证从服务读取 `D:/Moved/Current` 而非原始 header。
5. **工具生命周期**：记忆插件的 8 个 `ctx.tools.register` 描述符纳入 `ctx.effect`；接线测试仍确认 8 个工具、2 个命令、3 条路由、3 个钩子，且 disposer 可释放。
6. **未改动的客户端 API**：0.4 实时 `cordis_inspect` 与源码确认 `settings.general.item`、`sidebar.panellist`、`main`、`shell.overlay`、`ctx.locale` 与 `shortcuts` 仍提供原签名 / 注册方式；React 19 可用的 `createElement`、hooks、`useSyncExternalStore` 无移除项。便签墙 3.1.0 仅发布清单与版本范围更新，数据格式和 CSS / DOM 契约不变；其 bundle 在隔离 0.4 实例中由真实运行时提供。

### 范围与未重跑项

- 当前验证的是 **0.4.0-alpha.1**；`^0.4.0-alpha.1` 之外（含 0.5）不保证。更低 DSH 会被 `engines.dsh` 拒绝，不提供豁免。
- 旧版历史记录中的便签墙 69 项交互 E2E、记忆面板的逐按钮人工巡检是在 0.2.2 / 0.3.0 环境完成的，本次没有在新版上重放整套浏览器交互脚本；本次 0.4 结论来自真实运行时安装 / 组合 / 启动、bundle 服务、Host 路由探测与自动测试。对通知和记忆的 0.4 新接口均补了针对性回归测试。

### 复跑命令

```powershell
node scripts/verify-repo.mjs
npm test --prefix dsh-completion-notify
npm test --prefix dsh-selective-memory
pwsh -NoProfile -File scripts/verify-install.ps1
```

---

## 历史记录：DSH Desktop 0.2.2-rc.1 时代的安装与加载验证

> 以下内容只作历史存档，版本、插件数量（含已移除的插件）与旧 API 结论不对应本仓库当前状态。当前结论以上方 0.4.0-alpha.1 一节为准。

> **2026-11-16 更新**：`dsh-style-studio` 已从本仓库移除（插件源码、索引条目与本机安装副本均已删除）。
> 下文 2026-11-07 的首次全链路验证与各插件增量记录中，凡涉及 `dsh-style-studio` 的内容仅作历史存档，
> 不再对应当前仓库；该插件的三份增量验证记录（2.0.0 / 2.1.0 / 2.2.0）已随插件一并删除。
>
> **2026-11-22 更新**：`dsh-session-share` 已从本仓库移除（插件源码与索引条目均已删除）。
> 下文首次全链路验证与各插件增量记录中，凡涉及 `dsh-session-share` 的内容仅作历史存档，
> 不再对应当前仓库；该插件的 0.2.1 增量验证记录已随插件一并删除。
>
> **2026-11-25 更新**：`dsh-gamepad-voice` 与 `dsh-agent-memory` 已从本仓库移除（插件源码与索引条目均已删除）。
> 下文中涉及这两个插件的内容仅作历史存档；`dsh-gamepad-voice` 的 1.0.0 / 1.1.0 增量验证记录已随插件一并删除。
> 当时仓库为 3 个插件（completion-notify、sticky-wall、usage-stats），其余结论继续有效。
>
> **2026-11-28 更新**：`dsh-completion-notify` 重写为 2.0.0，验证记录见文末
> 「增量记录 · dsh-completion-notify 2.0.0」；上文 1.0.0 的结论仅作历史存档。
>
> **2026-12-15 更新**：`dsh-usage-stats` 已从本仓库移除（插件源码、索引条目与 `scripts/storage-audit.mjs` 均已删除）。
> 下文涉及它的内容仅作历史存档。当前仓库为 2 个插件（completion-notify、sticky-wall）。


本文件记录本仓库插件的实测结果（2026-11-07 首次验证时仓库为 5 个插件）：每个插件都走完了「静态校验 → 安装 → 组合 → Host 启动 → client bundle 提供」
全链路，并按发布路径（插件市场索引、GitHub 子目录 git 安装）补充了验证。

- 验证日期：2026-11-07
- 验证对象：本仓库 `main` 上插件目录（对应提交 `417bb5c`）；`index.json` 固定在 `417bb5c`，索引提交为 `6fc08e3`（其后新增的提交仅包含本文档与 `scripts/verify-install.ps1`，不涉及插件内容）
- 验证方式：**隔离 DSH_HOME + 临时 profile + 本机 DSH Desktop 自带 CLI**，未登录、未联网安装、未触碰真实 `~/.dsh`
- 结果：**当时 5 个插件全部 PASS**（`dsh-style-studio` 已移除，其余中 completion-notify、sticky-wall 仍是当前插件）；`index.json` 通过 DSH 真实校验器；GitHub 子目录 git 安装实测通过
- 一键复跑：`pwsh -File scripts/verify-install.ps1`（见 [复现](#复现步骤)）

## 结果汇总

| 插件 | 版本 | 静态校验 | 安装（link:） | bundle 组合 | Host 加载 | client bundle 提供 | 单元测试 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| dsh-completion-notify | 1.0.0 | PASS | PASS | PASS | PASS | PASS | 无（无测试工具） | **PASS** |
| dsh-session-share | 0.1.0 | PASS | PASS | PASS | PASS | PASS | PASS（16 + 54 + 32 断言） | **PASS** |
| dsh-sticky-wall | 1.1.0 | PASS | PASS | PASS | PASS | PASS | 无（无测试工具） | **PASS**（1.2.0 增量见文末） |
| dsh-style-studio | 1.3.0 | PASS | PASS | PASS | PASS | PASS | 无（无测试工具） | **PASS** |
| dsh-usage-stats | 1.0.0 | PASS | PASS | PASS | PASS | PASS | 无（无测试工具） | **PASS**（1.1.0 与 2.0.0 增量见文末） |

整体断言数量（全部通过，0 失败）：

| 验证层 | 断言/检查数 | 结果 |
| --- | --- | --- |
| `scripts/verify-install.ps1`（安装 + 组合 + 启动 + client bundle） | 44 checks | 0 failure |
| `scripts/verify-repo.mjs`（仓库静态校验） | 289 checks | 0 failure, 0 warning |
| 独立静态/安全检查（本文档作者执行） | 5 插件 ×（14 项 manifest/YAML/exports/files/client 检查 + JS 语法 + locale） + 全仓扫描 | 0 failure |
| dsh-session-share 单元测试 | transcript 16 / export-core 54 / host 32 = 102 | 102 pass |
| `index.json` 真实校验器 | 32 断言（含 2 个负例） | 0 failure |
| 已发布索引（raw URL）复验 | 9 断言 | 0 failure |
| GitHub 子目录 git 安装 | 纯 HTTPS 2 插件 / SSH URL 重写 2 插件 + 启动加载 | 0 failure |
| 无头 Chrome 客户端加载探针 | 5 个 client 模块、2 个面板、侧栏入口 | 0 slot error、0 console error |

## 测试环境

| 项 | 值 |
| --- | --- |
| DSH | DSH Desktop `0.2.2-rc.1`（`app.asar` 内 `@deepseek-ai/dsh-plugin-market-index` 版本同为 `0.2.2-rc.1`；Web 端 `__DSH_BOOT__` 报告的构建 commit 为 `c59d10a`） |
| CLI | `D:\Software\DeepseekHarness\resources\runtime\cli\bin\dsh.cmd`（实测 `dsh -V` 输出 `0.2.2-rc.1`） |
| 运行时 | Node `24.21.0`、pnpm `11.28.5`（`resources/runtime/versions.json`） |
| 测试用 Node | 系统 Node `v26.8.1`（仅用于跑 `node --check` / 单元测试 / 校验器脚本） |
| OS | Windows 11（本机；逻辑回环地址 `127.0.0.1`） |
| Web 服务 | `dsh --profile <name> --port 0 --no-open`（本机回环随机端口） |

## 隔离与安全方法

全程不读写用户真实 DSH 环境，做法：

1. 每次验证新建临时目录，例如 `$env:TEMP\dsh-verify-run-1\home`，并只在该进程内设置
   `$env:DSH_HOME=<临时目录>`；CLI、pnpm、Web 服务全部继承该环境变量，profile 与缓存都落在临时目录。
2. 临时 profile 用 `--from-default-profile web` 从出厂 web 模板新建（`verifyweb` / `verifygit` / `verifyhttps`），
   不复制、不读取真实 `desktop` / `web` profile。
3. 安装用 `link:` 指向本仓库工作区做只读链接安装；GitHub 安装使用临时 profile 的独立 `node_modules`。
4. Web 服务用后台任务启动，检查完即 `taskkill /PID <pid> /T /F` 结束进程；无头 Chrome 也在检查后结束。
5. 每次验证后删除临时 `DSH_HOME`；本文档中的证据文件保存在仓库外的 `.dsh-tmp/` 下（未提交）。
6. 未修改真实 `C:\Users\<user>\.dsh`、真实 profiles、`开发机上的插件源目录`，也未对仓库做 git commit/push。

## 验证方法

### 1. 静态/安全检查

- 解析每个插件的 `package.json`：`name` 必须等于 `@local/<目录名>`、`version` 为 SemVer、`type: module`、`private: true`。
- `exports` / `main` 列出的每个文件必须存在（`./locale/*.json` 通配至少匹配一个文件）；`files[]` 条目（含目录与通配）存在。
- `dsh.bundle.patch` 指向的 YAML 可解析，且只 `insert` 一行、该行 `name` 与包名一致、`id` 合法。
- `dsh.client.platform === "web"`、`immediately === true`、`inject` 为字符串数组。
- `node --check` 检查插件内全部 `.js/.mjs/.cjs`（共 17 个文件）。
- `locale/en.json`、`locale/zh.json` 为合法 JSON。
- 全仓文本扫描：无真实用户主目录路径（`C:\Users\<user>`）、无开发机工作区绝对路径、无本机代理地址
  （本机常见本机代理端口段）、无密钥/密码模式命中。

### 2. 真实运行时安装与加载（隔离 profile）

```powershell
$env:DSH_HOME = '$env:TEMP\dsh-verify-run-1\home'
$cli = 'D:\Software\DeepseekHarness\resources\runtime\cli\bin\dsh.cmd'

# 创建临时 profile
& $cli --profile verifyweb --from-default-profile web --dump-config

# 逐个安装（DSH 0.2.2 会自动把组合包写入 profile 的 dsh.profile.bundles）
& $cli plugin --profile verifyweb add 'link:D:\github\dsh-plugins\dsh-completion-notify'
& $cli plugin --profile verifyweb add 'link:D:\github\dsh-plugins\dsh-session-share'
& $cli plugin --profile verifyweb add 'link:D:\github\dsh-plugins\dsh-sticky-wall'
& $cli plugin --profile verifyweb add 'link:D:\github\dsh-plugins\dsh-style-studio'
& $cli plugin --profile verifyweb add 'link:D:\github\dsh-plugins\dsh-usage-stats'

# 组合后的配置树
& $cli --profile verifyweb --dump-config

# 启动 web 服务（后台任务；输出 URL 后做 HTTP 检查）
& $cli --profile verifyweb --port 0 --no-open
```

判定标准：

- **安装**：`dsh plugin add` 退出码 0，输出含 `@local/<name>`；profile `package.json` 的 `dsh.profile.bundles`
  出现 5 个包名。
- **bundle 组合**：`--dump-config` 输出出现 5 个 `# == @local/<name>` 段及对应 `- id: <patch id>` /
  `name: '@local/<name>'` 行。
- **Host 加载**：web 服务启动无加载错误；`/` 返回的 `__DSH_BOOT__.entries` 列出 5 个 `@local/*` client 模块；
  Host 半带 HTTP 路由的插件（session-share、usage-stats）路由真实响应。
- **client bundle 提供**：按 boot 里的 `plugins/??@local/<name>/client.js&rev=<rev>` 逐条 GET，必须 200
  且字节数与仓库 `client.js` 一致（服务端附加 `//# sourceMappingURL=...` 行，约 +80 字节）。

### 3. 浏览器端加载（无头 Chrome）

用无头 Chrome（`--headless=new` + CDP）加载隔离环境 Web UI，等待 `__ModuleLoader__.mode === "live"` 后检查：

- 5 个 `style[data-dsh-plugin]` 是否全部注入（每个 client 模块 `apply()` 执行的直接证据）；
- `[data-slot-error]` 数量与 console/exception 事件；
- 侧栏入口是否渲染；打开「便签墙」「用量统计」面板并检查面板 DOM。

### 4. 插件市场索引校验（真实校验器）

从安装目录的 `app.asar` 抽出 DSH 自带的 `@deepseek-ai/dsh-plugin-market-index`（以及其依赖 `semver`），
直接 import 真实实现，调用：

```js
parseMarketIndex(JSON.parse(indexJson), 'https://raw.githubusercontent.com/stuPETER12138/dsh-plugins/main/index.json')
marketInstallTarget(plugin.name, version)
```

同时做两个负例（`format: 2`、7 位 commit）确认校验器确实会拒绝；并校验每个版本的 commit 在本仓库存在、
其 `path` 在该 commit 中存在、版本号与该 commit 里的 `package.json` 一致、内联 SVG 图标可解码且 < 32 KiB。

### 5. GitHub 子目录安装

用 `index.json` 生成的真实 spec 在隔离 profile 里安装：

```powershell
& $cli plugin --profile verifygit add "git+https://github.com/stuPETER12138/dsh-plugins.git#417bb5c13439cbba9be2139a2c2e1706ba4c6e9d&path:/dsh-sticky-wall"
```

注意（Windows 命令行细节）：`dsh.cmd` 用 `%*` 透传参数，而 `&path:` 中的 `&` 会被 `cmd.exe` 当作命令分隔符，
所以 PowerShell 里必须把整个 spec 再加一层引号作为一个 token 传入，否则 `&path:` 会被截断：

```powershell
$spec = 'git+https://github.com/stuPETER12138/dsh-plugins.git#<40位commit>&path:/dsh-sticky-wall'
$arg  = '"' + $spec + '"'          # 传给 dsh.cmd 时保留引号
& $cli plugin --profile verifygit add $arg
```

（DSH 插件管理器 UI / 市场「发现」安装不经 `cmd.exe`，直接以 argv 调 pnpm，无此问题；这是 CLI 包装层的
Windows 特有行为，已在注意项中记录。）

## 逐项证据

### 1) 静态/安全检查（最终提交状态）

5 个插件全部 PASS（脚本输出摘录）：

```text
[PASS] dsh-completion-notify (@local/dsh-completion-notify@1.0.0)
  checks: 14 | syntax files: 2 all ok=true | exports: 5 | files[]: 6 | locale: 2
  patch row: id=completion-notify name=@local/dsh-completion-notify
[PASS] dsh-session-share (@local/dsh-session-share@0.1.0)
  checks: 14 | syntax files: 9 all ok=true | exports: 5 | files[]: 9 | locale: 2
  patch row: id=session-share name=@local/dsh-session-share
[PASS] dsh-sticky-wall (@local/dsh-sticky-wall@1.1.0)
  checks: 14 | syntax files: 2 all ok=true | exports: 5 | files[]: 6 | locale: 2
  patch row: id=sticky-wall name=@local/dsh-sticky-wall
[PASS] dsh-style-studio (@local/dsh-style-studio@1.3.0)
  checks: 14 | syntax files: 2 all ok=true | exports: 5 | files[]: 6 | locale: 2
  patch row: id=style-studio name=@local/dsh-style-studio
[PASS] dsh-usage-stats (@local/dsh-usage-stats@1.0.0)
  checks: 14 | syntax files: 2 all ok=true | exports: 5 | files[]: 7 | locale: 2
  patch row: id=usage-stats name=@local/dsh-usage-stats

text files scanned: 59
forbidden machine paths: 0
repo clone-path examples (documented install path, accepted): 26
local proxy addresses: 0
possible secrets: 0
RESULT: PASS (0 failures)
```

- 全文 17 个 JS 文件 `node --check` 通过；JS 语法检查使用 DSH 运行时同一 Node 24.21.0 与系统 Node 26.8.1 均通过。
- 仓库中保留的 `D:\github\dsh-plugins\...` 只出现在安装文档示例中（文档要求用户 clone 到该路径），
  不含真实用户名、凭据或代理；`scripts/verify-install.ps1` 的默认 `-DshCli` 是本机 DSH Desktop 自带 CLI 路径，
  可用参数覆盖。
- 复制完整性：初始导入时 5 个插件目录逐文件 SHA-256 与 `开发机上的插件源目录` 完全一致（8/17/8/8/9 个文件）；
  之后为公开发布对文档/元数据做了清理（见提交 `417bb5c`）。

### 2) 安装与 bundle 组合

`dsh plugin add`（隔离 profile `verifyweb`）全部退出码 0，pnpm 输出（节选）：

```text
+ @local/dsh-completion-notify 1.0.0 <- ..\..\..\..\..\..\..\github\dsh-plugins\dsh-completion-notify
+ @local/dsh-session-share 0.1.0 <- ..\..\..\..\..\..\..\github\dsh-plugins\dsh-session-share
+ @local/dsh-sticky-wall 1.1.0 <- ..\..\..\..\..\..\..\github\dsh-plugins\dsh-sticky-wall
+ @local/dsh-style-studio 1.3.0 <- ..\..\..\..\..\..\..\github\dsh-plugins\dsh-style-studio
+ @local/dsh-usage-stats 1.0.0 <- ..\..\..\..\..\..\..\github\dsh-plugins\dsh-usage-stats
```

profile `package.json` 自动记录依赖与组合包（节选）：

```json
{
  "dependencies": {
    "@local/dsh-completion-notify": "link:D:/github/dsh-plugins/dsh-completion-notify",
    "@local/dsh-session-share": "link:D:/github/dsh-plugins/dsh-session-share",
    "@local/dsh-sticky-wall": "link:D:/github/dsh-plugins/dsh-sticky-wall",
    "@local/dsh-style-studio": "link:D:/github/dsh-plugins/dsh-style-studio",
    "@local/dsh-usage-stats": "link:D:/github/dsh-plugins/dsh-usage-stats"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@local/dsh-completion-notify",
        "@local/dsh-session-share",
        "@local/dsh-sticky-wall",
        "@local/dsh-style-studio",
        "@local/dsh-usage-stats"
      ]
    }
  }
}
```

`--dump-config` 组合树（节选，共 1259 行）：

```yaml
# == @local/dsh-completion-notify
- id: completion-notify
  name: '@local/dsh-completion-notify'
# == @local/dsh-session-share
- id: session-share
  name: '@local/dsh-session-share'
# == @local/dsh-sticky-wall
- id: sticky-wall
  name: '@local/dsh-sticky-wall'
# == @local/dsh-style-studio
- id: style-studio
  name: '@local/dsh-style-studio'
# == @local/dsh-usage-stats
- id: usage-stats
  name: '@local/dsh-usage-stats'
  config: {}
```

### 3) Host 启动与加载

```text
$ & dsh.cmd --profile verifyweb --port 0 --no-open
dsh web: http://127.0.0.1:57708/?token=<redacted>
```

- 启动过程无 error/exception 输出，服务进程稳定运行。
- 首页 HTML（41769 字节）的 `__DSH_BOOT__.entries` 含全部 5 个 `@local/*`（78 个 client 模块中的 5 个），
  例如：

```json
{ "id": "@local/dsh-sticky-wall", "url": "plugins/??@local/dsh-sticky-wall/client.js&rev=b00c17d329a9", "rev": "b00c17d329a9", "immediately": true }
```

- Host 半注册了 HTTP 路由的插件实测（带页面 token 的会话 cookie）：

| 请求 | 响应 | 说明 |
| --- | --- | --- |
| `GET /dsh-usage-stats?days=7` | `200`，`application/json`，3873 B | usage-stats Host 路由已挂载，返回聚合 JSON（`{"version":3,...}`） |
| `GET /dsh-usage-stats/live` | `200`，`application/json`，817 B | live 路由已挂载 |
| `GET /dsh-session-share/transcript?session=does-not-exist` | `404`，JSON `{"error":{"code":"session-not-found",...}}` | session-share Host 路由已挂载并进入业务判断 |
| `POST /dsh-session-share/transcript` | `405`，JSON `{"error":{"code":"method-not-allowed",...}}` | 只读路由方法限制生效 |

### 4) client bundle 由 `/plugins` 路由提供

按 `__DSH_BOOT__` 的 url/rev 逐条请求（同一 token 会话）：

| 插件 | HTTP | Content-Type | 响应字节 | 仓库 client.js 字节 | 结论 |
| --- | --- | --- | --- | --- | --- |
| dsh-completion-notify | 200 | text/javascript | 13703 | 13618 | PASS（+85B sourceMappingURL） |
| dsh-session-share | 200 | text/javascript | 92016 | 91935 | PASS（+81B） |
| dsh-sticky-wall | 200 | text/javascript | 33824 | 33745 | PASS（+79B） |
| dsh-style-studio | 200 | text/javascript | 38396 | 38316 | PASS（+80B） |
| dsh-usage-stats | 200 | text/javascript | 125179 | 125100 | PASS（+79B） |
| `@local/dsh-does-not-exist`（对照） | 404 | — | 0 | — | 未安装包不会被提供 |

响应内容与仓库文件逐字节一致，仅在末尾附加：

```js
//# sourceMappingURL=??@local/dsh-sticky-wall/client.js.map&rev=b00c17d329a9
```

### 5) 浏览器端加载（无头 Chrome + CDP，隔离环境）

`__ModuleLoader__.mode` 最终为 `live`，探针结果：

```json
{
  "moduleLoaderMode": "live",
  "pluginStyles": ["sticky-wall","session-share","usage-stats","completion-notify","style-studio"],
  "bootEntries": ["@local/dsh-completion-notify","@local/dsh-session-share","@local/dsh-sticky-wall","@local/dsh-style-studio","@local/dsh-usage-stats"],
  "slotErrors": [],
  "problems": []
}
```

- 5 个 client 模块的 `apply()` 均执行（各自注入 `style[data-dsh-plugin=...]`）。
- 侧栏渲染出「便签墙」「用量统计」入口（`document.body.innerText` 命中）。
- 点击「便签墙」：面板渲染（`sw-composer`/`sw-note` 等 5 个节点、空态文案），`slotErrors=0`。
- 点击「用量统计」：面板渲染并访问 Host 路由，显示「更新于 …」「本周期 Token 0 / 成本 $0 / 会话明细」空态，`slotErrors=0`。
- 全流程 console 无 error、无 exception。

### 6) dsh-session-share 单元测试（Node）

```text
$ node tools/test-transcript.mjs
SUMMARY pass=16 fail=0 skip=0
transcript test OK
$ node tools/test-export-core.mjs
PASS: 54 passed, 0 failed
$ node tools/test-host.mjs
32 passed, 0 failed
```

（`test-transcript.mjs` 在真实 `~/.dsh` 可读时会额外只读一条最近真实会话日志做冒烟；本环境以隔离 DSH_HOME 运行，
16 项全部通过。）

### 7) 仓库静态校验（`scripts/verify-repo.mjs`）

```text
$ node scripts/verify-repo.mjs
verify-repo: 5 plugin(s), 289 checks, 0 failure(s), 0 warning(s)
verify-repo: OK
```

### 8) 插件市场索引 `index.json`（真实校验器）

- 校验器来源：`app.asar` 内 `dsh/node_modules/@deepseek-ai/dsh-plugin-market-index/lib/index.js`（0.2.2-rc.1，
  依赖 `semver` 一并从 `app.asar` 抽取），非手写模拟。
- 本地 `index.json`：`parseMarketIndex(...)` PASS；5 个插件、每插件 1 个版本；icon 内联 SVG 解码均 < 32 KiB。
- 负例控制：`format: 2` 与 7 位 commit 均被 `MarketIndexError` 拒绝（路径分别为 `$.format`、
  `$.plugins[0].versions[0].source.commit`），证明校验器真实生效。
- `marketInstallTarget` 输出（每个插件一条，全部断言 PASS）：

```text
git+https://github.com/stuPETER12138/dsh-plugins.git#417bb5c13439cbba9be2139a2c2e1706ba4c6e9d&path:/dsh-completion-notify
git+https://github.com/stuPETER12138/dsh-plugins.git#417bb5c13439cbba9be2139a2c2e1706ba4c6e9d&path:/dsh-session-share
git+https://github.com/stuPETER12138/dsh-plugins.git#417bb5c13439cbba9be2139a2c2e1706ba4c6e9d&path:/dsh-sticky-wall
git+https://github.com/stuPETER12138/dsh-plugins.git#417bb5c13439cbba9be2139a2c2e1706ba4c6e9d&path:/dsh-style-studio
git+https://github.com/stuPETER12138/dsh-plugins.git#417bb5c13439cbba9be2139a2c2e1706ba4c6e9d&path:/dsh-usage-stats
```

- 每个版本的 commit 在本仓库存在、`path` 在该 commit 中存在、版本号与该 commit 的 `package.json` 一致：
  全部 PASS。
- 已发布索引复验：从 `https://raw.githubusercontent.com/stuPETER12138/dsh-plugins/main/index.json` 取回
  （HTTP 200，14772 B），内容与本地/提交内容完全一致，`parseMarketIndex` 与 5 条 spec 再次 PASS。
- 远端确认：`git ls-remote` 远端 `main = 6fc08e3b73d978b521fa89e693d3eb72eab69a1d`（索引提交）；
  索引固定的代码 commit `417bb5c...` 即该提交的父提交，已 push。

### 9) GitHub 子目录安装（真实网络）

**A. 纯 HTTPS（无代理、无 URL 重写）**：临时 profile `verifyhttps` 直接安装 2 个插件，全部 PASS：

```text
$ & dsh.cmd plugin --profile verifyhttps add '"git+https://github.com/stuPETER12138/dsh-plugins.git#417bb5c13439cbba9be2139a2c2e1706ba4c6e9d&path:/dsh-sticky-wall"'
+ @local/dsh-sticky-wall 1.1.0
$ & dsh.cmd plugin --profile verifyhttps add '"git+https://github.com/stuPETER12138/dsh-plugins.git#417bb5c13439cbba9be2139a2c2e1706ba4c6e9d&path:/dsh-usage-stats"'
+ @local/dsh-usage-stats 1.0.0
```

- 安装后的 `node_modules/@local/<name>` 包含 `package.json`、`index.js`、`client.js`、`cordis.patch.yml`、
  `locale/*.json`、`icon.svg` 与 README（GitHub 子目录打包完整）；版本与索引一致。
- profile `dependencies` 记录完整 spec（含 `#commit&path:/dir`），`dsh.profile.bundles` 自动追加；
  `--dump-config` 出现对应行。

**B. 启动加载复验（同一 git 安装，SSH URL 重写路径）**：临时 profile `verifygit` 用 git spec 安装
`dsh-sticky-wall`、`dsh-usage-stats` 后启动 Web 服务：`__DSH_BOOT__` 列出两个包，client bundle 分别返回
`200`（33824 B / 122565 B；git checkout 为 LF 换行，故比工作区 CRLF 副本略小），组合树出现两行 → PASS。

**网络说明**：本机访问 GitHub 时通时断：

- 带残留代理环境变量 `HTTPS_PROXY=http://127.0.0.1:<port>` 时 git 立即失败（该端口无进程监听）；
- 去掉代理后用 `git+https` 直连 GitHub 成功（本次实测）；
- `raw.githubusercontent.com/main/index.json` 多次请求中 1 次 200、1 次超时，属网络抖动，不是索引内容问题。

## 未验证项与风险

| 项 | 状态 / 原因 | 影响 |
| --- | --- | --- |
| DSH Desktop `desktop` profile 与桌面 UI 内安装 | 未验证：约束要求不触碰真实环境，实测走 CLI 的隔离 web profile；桌面端与 web 共用同一 loader/pnpm 过程，风险低 | 需用户在真机做一次 UI 点击安装确认 |
| completion-notify 的系统通知实际弹出 | 未端到端验证：需要真实会话完成/等待授权事件（隔离 profile 无模型凭据、无会话） | OS 通知文案/点击聚焦行为未实测；模块加载、设置页注册代码路径已验证 |
| usage-stats 1.0.0 真实统计数字与图表 | 1.0.0 未验证：隔离 DSH_HOME 无会话日志，接口返回 0 值空态；1.1.0 的供应商用量卡片已用真实会话数据副本完成无头端到端验证（见文末增量记录） | 1.0.0 旧面板整体未在真实数据上回归；1.1.0 的供应商卡片、成本卡片与会话表渲染已实测，图表细节仍以视觉抽查为准 |
| 市场「发现」标签页端到端安装 | 未验证：需要启用可选插件「自定义插件索引」，且 raw URL 网络抖动；已用真实 validator + 真实 git 安装等价验证 | UI 点击流程未实测；spec 本身已实测可安装 |
| 非 Windows 平台 | 未验证（仅 Windows 11 实测） | 插件含 macOS/Linux 分支（如系统通知命令），未实测 |
| 更低 DSH 版本兼容性 | 未验证：仓库声明适配 0.2.2-rc.1，更低版本缺 slot API 可能无法加载 | 见 docs/COMPATIBILITY.md |
| GitHub 网络可达性 | 本机 raw/HTTPS 时通时断；无代理时 HTTPS git 成功 | 索引安装要求用户网络能访问 GitHub |
| git checkout 的 CRLF/LF 差异 | 提交内容为 LF，工作区复制为 CRLF；仅换行差异，加载与 dsh 无关 | 无功能影响 |
| `docs/`、`README` 中的 `D:\github\dsh-plugins` | 这是文档示例的 clone 路径（有意保留），非个人信息 | 不影响可移植性 |
| `scripts/verify-install.ps1` 默认 CLI 路径 | 默认指向本机 DSH Desktop 自带 CLI（`-DshCli` 可覆盖） | 其他机器需传参或安装 dsh CLI |

## 复现步骤

```powershell
# 1) 仓库静态校验
node scripts/verify-repo.mjs

# 2) 真实运行时：安装 + 组合 + 启动 + client bundle 断言（隔离 DSH_HOME，自动清理）
pwsh -File scripts/verify-install.ps1
#   可指定本机 CLI / 临时目录：
pwsh -File scripts/verify-install.ps1 -DshCli 'D:\Software\DeepseekHarness\resources\runtime\cli\bin\dsh.cmd' -TempHome "$env:TEMP\dsh-verify-manual"

# 3) 单元测试（直接执行测试文件；测试运行器会起子进程，受限环境里会 EPERM）
node dsh-completion-notify/test/core.test.mjs

# 4) 索引校验（需从 app.asar 抽出 @deepseek-ai/dsh-plugin-market-index 与 semver 后 import）
#    parseMarketIndex(JSON.parse(fs.readFileSync('index.json')), '<index raw URL>')
#    marketInstallTarget(plugin.name, version)
```

`scripts/verify-install.ps1` 参数与行为：

| 参数 | 说明 |
| --- | --- |
| `-DshCli` | dsh CLI 可执行路径，默认本机 DSH Desktop 自带 `dsh.cmd` |
| `-RepoRoot` | 仓库根目录，默认脚本所在目录的上一级（可从任意工作目录运行） |
| `-TempHome` | 临时 DSH_HOME，默认系统临时目录下的 `dsh-plugins-verify-*`；只允许临时位置（系统 temp 或 `.dsh-tmp`），并拒绝清空真实 `~/.dsh` |
| `-ProfileName` | 临时 profile 名，默认 `verify-install` |
| `-StartupTimeoutSec` | Web 启动等待秒数，默认 120 |
| `-KeepTempHome` | 保留临时目录便于排查 |

脚本退出码：`0` 全部通过；`1` 有失败（逐条打印原因）。每次运行结束都会停止后台 web 服务进程。

## 增量验证：dsh-usage-stats 1.1.0 供应商用量（2026-11-10）

本记录针对**工作区中的未提交变更**（插件版本 `1.1.0`，载荷 `version: 4`），不是已发布索引的一部分；
验证对象只有 `dsh-usage-stats`，其余插件与 1.0.0 的记录相同。

**新增功能**：面板新增「供应商用量」卡片——选定一个供应商后，看它在本统计范围内的按模型消耗
（调用次数 / Token / 成本 / 占比）与按会话消耗（哪些会话用了多少、会话内按模型的拆分）。
数据来自 Host 在同一份载荷中新增的 `sessions[].modelUsage`；没有新增 HTTP 路由。

**方法**（全程隔离，未触碰真实 `~/.dsh` 与正在运行的 DSH Desktop）：

1. 新建临时 `DSH_HOME`，用出厂 `web` 模板建临时 profile，`dsh plugin add "link:<仓库>/dsh-usage-stats"` 安装；
2. 把真实会话存储与统计缓存**只读复制**进临时 home（283 个会话文件、124.9 MiB + `summaries.v5.json`），
   因此面板拿到的是真实数据而不是空态；
3. `dsh --profile <临时> --port 0 --no-open` 启动隔离 Web 服务，Node 脚本取三个范围的载荷并做独立重聚合校验；
4. 用无头 Edge（CDP，`--headless=new`）打开真实页面：点击侧栏「用量统计」，断言卡片选择、行数、数值、
   供应商切换、会话展开，并截图；同时检查控制台/插槽错误；
5. Harness 自检：对 `git archive HEAD` 的旧版插件（1.0.0）跑同一套断言，必须失败——
   实测 26 项契约失败并识别出「payload version 3 / 卡片缺失」，证明绿测不是默认通过。

**结果**：71/71 断言通过（HTTP + 浏览器 + 回归 + 模型列表表头），0 失败、0 跳过。

| 范围 | 会话 | 模型 | 供应商 | 请求 | Token | 成本 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 最近 7 天 | 69 | 4 | 3 | 3,530 | 754,154,394 | $10.874948 |
| 最近 30 天 | 116 | 11 | 6 | 7,765 | 1,682,124,420 | $38.963906 |
| 全部时间 | 280 | 14 | 8 | 14,130 | 2,488,738,555 | $140.799402 |

- HTTP 不变量：三个范围的 `version` 均为 4；每个会话都有 `modelUsage` 数组且字段类型正确；
  `provider/model` 为键的首段/其余部分；按 Token 降序；旧有 `models` 数组与 `modelUsage` 键一致；
  每个会话 ΣToken/Σ成本/Σ调用 = 行内合计；`range.models` 与独立重聚合一致；供应商维度合计一致；
  `/dsh-usage-stats/live` 为 version 4；`/dsh-usage-stats/provider?...` 与未知子路由均 404（确认未新增路由）。
- 浏览器：卡片 `data-state="ready"`、默认选中成本最高的供应商；chip 数量/顺序/单选状态与载荷一致；
  7 天 60 个会话行、2 个模型行（模型列表带「调用 / Token / 成本 / 占比」表头）；事实数字与载荷一致（如 Token 660,352,332 / $9.9938 / 3,305 次 / 60 个会话）；
  切换供应商后行数与模型行随之更新；展开会话行出现按模型明细与「占该供应商」占比；
  存量时间线、成本卡片、会话表与范围切换均正常；0 控制台错误、0 插槽错误、未请求新路由。
- 静态检查：`node --check index.js`、`node --check client.js` 均通过；`node scripts/verify-repo.mjs`
  为 5 插件 / 294 检查 / 0 失败 / 0 警告。

**证据**（临时目录，未提交，已被 `.gitignore` 的 `.verify-*/` 覆盖）：
`.verify-usage-stats/evidence/20261110-001328-phase-b-final2/`（results.json、browser-observations.json、
driver.log、orchestrator.log、脱敏载荷、截图）与 `.verify-usage-stats/screenshots/`。

**残余风险与说明**：

- 验证 harness 依赖本机 Edge 与真实数据副本，未提交到仓库，无法在本仓库一键复跑；复跑方法记录在
  `.verify-usage-stats/README.md`（临时目录，不随插件发布）。
- 真实 `desktop` profile 中已安装的插件副本仍是 1.0.0，本次未触碰；要让新卡片生效，需要把工作区
  的变更更新到安装源并重启 DSH（Host 半变化必须重启，浏览器半刷新可更新）。
- 会话数会随正在运行的 DSH 持续写入而变化，上表数字取自同一次载荷快照；面板断言在浏览器阶段重新取载荷，
  两者时间差小于 1 秒。

## 增量验证：dsh-sticky-wall 1.2.0 便签交错紧密排列（2026-11-10）

本记录针对**工作区中的未提交变更**（插件版本 `1.2.0`），不是已发布索引的一部分；
验证对象只有 `dsh-sticky-wall`，其余插件与上文记录相同。

**新增功能**：便签墙从等高网格改为按「当前最短列」落位的瀑布流——每条便签按自身文字高度排列，长短不一时
卡片紧密交错，不再像网格那样在短便签下方留出整行空洞；窗口缩放、侧栏变宽变窄、编辑框长高时都会重新排列。
数据格式、localStorage 键、侧栏入口，以及搜索 / 置顶 / 复制 / 删除 / 撤销行为均未改变。

**方法**（全程隔离，未触碰真实 `~/.dsh` 与正在运行的 DSH Desktop）：

1. 新建临时 `DSH_HOME`，用出厂 `web` 模板建临时 profile，`dsh plugin add "link:<仓库>/dsh-sticky-wall"` 安装；
2. `dsh --profile <临时> --port 0 --no-open` 启动隔离 Web 服务，读取带 token 的地址；
3. 无头 Edge（CDP，`--headless=new`）在页面脚本执行前写入 9 条长短不一的便签（含题图中的四条），
   打开侧栏「便签墙」，在 1400×900 / 800×900 / 520×900 三个视口，以及新增、编辑中、取消编辑三个交互状态下，
   量取每张卡片的包围盒与墙的尺寸；
4. 断言（容差写入结果文件）：列数与 `floor((墙宽 + 14) / (228 + 14))` 一致、同列左缘与宽度一致、
   列间距 14±1px、同列相邻卡片垂直缝隙 14±1px、任意两张卡片不重叠、卡片不越出墙宽、
   墙高等于最高列底部 ±1px；
5. Harness 自检：对 `git show HEAD:dsh-sticky-wall/client.js` 的 1.1.0 网格布局跑同一套断言，必须失败——
   实测 9 项失败（三个视口与新增 / 编辑 / 取消后的 `*-tight`，以及样式契约），证明绿测不是默认通过。

**结果**：当前实现 45/45 断言通过（静态 2 + 浏览器 43），0 失败、0 跳过；1.1.0 基线 36/45（9 项失败）。

| 视口 | 墙宽 | 列数 | 列宽 | 列间距 | 同列缝隙 | 墙高 |
| --- | ---: | ---: | ---: | --- | --- | ---: |
| 1400×900 | 1015px | 4 | 243.25px | 14/14/14px | 5 处均为 14px | 328px |
| 800×900 | 671px | 2 | 328.5px | 14px | 14px | 534px |
| 520×900 | 463px | 2 | 224.5px（`--sw-wall-min` 切到 200px） | 14px | 14px | 644px |

- 交互：输入框 `Ctrl+Enter` 后 9→10 条，新便签排在首位、计数与 localStorage 同步，重排后 0 重叠 / 45 对；
  双击编辑时输入框 98px→334px（未保存），墙高 475px，仍 0 重叠；`Esc` 取消后文本恢复、卡片收回。
- 静态检查：`node --check client.js` 通过；`node scripts/verify-repo.mjs` 为 5 插件 / 294 检查 / 0 失败 / 0 警告。
- 控制台：0 个错误 / 未捕获异常；浅色主题生效。

**证据**（临时目录，未提交，已被 `.gitignore` 的 `.verify-*/` 覆盖）：
`.verify-sticky-wall/evidence/20261110-161050-current3/`（results.json、layout-snapshots.json、driver.log、
orchestrator.log、8 张截图）与 `.verify-sticky-wall/evidence/20261110-161121-baseline-final/`（基线 9 项失败）。

**残余风险与说明**：

- 断言 `W4-wide-height` 在网格布局下按构造也会通过（最后一行底部即墙高），真正区分瀑布流的是同列缝隙
  （`*-tight`）与样式契约；9 项失败全部来自这两类。
- 便签按最短列落位，底部边缘参差是设计取舍；编辑中的卡片只在自身列内变高、不会跳列，但会推动同列下方卡片。
- 本机 `desktop` profile 安装的插件副本已同步为本次代码（`D:\Project\dsh-normal\plugins\dsh-sticky-wall`，
  package.json 版本同为 `1.2.0`），刷新页面即可生效；未重启 DSH Desktop，未改真实 profile 配置。

## 增量验证：dsh-usage-stats 2.3.0 模型用量（2026-11-16）

**改了什么**：只有浏览器半变化，Host 与载荷契约不变。

- 「模型成本」卡改为「模型用量」：按 Token 量从多到少排序，占比列改为 Token 占比。
- 1% 折叠规则沿用，但口径随卡片改为 **Token 占比**：不到 1% 的模型折叠成一行「其他 N 个模型」，悬停可看名单。

**结果**：41/41 断言通过，0 console error、0 slot error。

| 层 | 检查项 | 结果 |
| --- | --- | --- |
| 排序 | 行序与载荷按 Token 排序一致：`deepseek-v4.1-flash 43%`、`deepseek-flash 36%`、`step-5-preview 9%`、`deepseek-flash 8%`、`qwen3.8-max-0902 4%` | PASS |
| 折叠 | 5 个 ≥1% 的模型单独成行，其余 9 个折叠为「其他 9 个模型」，其 Token `23.4M`、成本 `$40.52`、占比 `1%` 与独立汇总一致 | PASS |
| 其他口径 | 默认 90 天、会话 100 条上限、日历格子数/周列数/月份标签、六项数字与载荷一致 | PASS |
| 范围切换 | 全部时间 → 68 格 / 11 列 / 30px；30 天 → 30 格 / 6 列；会话仍为 100 行 | PASS |

**残余风险与说明**：

- 截图证据在 `.verify-usage-stats/evidence/20261116-230/`（`panel-90.png`、`panel-all.png`、`panel-30.png`、`e2e.log`，被 `.gitignore` 覆盖）。
- 折叠按 Token 占比；某个成本高但 Token 少的模型会留在可见行里（它的成本列仍然照常显示），而 Token 少、成本也少的会进「其他」。

## 增量验证：dsh-usage-stats 2.2.0 默认 90 天与列表口径（2026-11-16）

**改了什么**：

- 面板默认范围从「全部时间」改为 **90 天**（默认值在浏览器半，Host 不变）。
- 模型成本改为按**成本占比**排序，占比列显示成本占比；成本不到 1% 的模型折叠成一行「其他 N 个模型」，悬停可看到被折叠的模型名。折叠在浏览器端完成，载荷不变。
- 会话列表上限从 200 收到 100（Host 的 `MAX_SESSIONS`），其余会话仍计入合计。

**结果**：43/43 断言通过，0 console error、0 slot error。

| 层 | 检查项 | 结果 |
| --- | --- | --- |
| 默认范围 | 打开即选中「90 天」，90 个格子 / 14 列 / 20px 方块 | PASS |
| 汇总数字 | 六项与载荷一致：`3.2B` / `$151.46` / `17,399` / `290` / `45` / `deepseek-v4.1-flash` | PASS |
| 模型折叠 | 保留 7 个成本 ≥1% 的模型，其余 7 个折叠为一行「其他 7 个模型」，其成本 `$2.76` 与 6 项检查逐行核对；被保留的每一行占比都 ≥1% | PASS |
| 会话上限 | 三个范围都只渲染 100 行，并给出「仅列出最近的 100 个会话」 | PASS |
| 范围切换 | 全部时间 → 68 格 / 11 列 / 30px；30 天 → 30 格 / 6 列；各自会话仍为 100 行 | PASS |

**残余风险与说明**：

- 截图证据在 `.verify-usage-stats/evidence/20261116-220/`（`panel-90.png`、`panel-all.png`、`panel-30.png`、`e2e.log`，被 `.gitignore` 覆盖）。
- 折叠阈值按成本算；若某个模型成本极低但 Token 很多（例如缓存命中极高的便宜模型），它会进「其他」，悬停名单里能看到它。
- 本机 `desktop` profile 已同步并热重载（见仓库外的安装副本 `D:\Project\dsh-normal\plugins\dsh-usage-stats`），刷新页面生效。

## 增量验证：dsh-usage-stats 2.1.0 日历热力图（2026-11-16）

**改了什么**：只有浏览器半变化，Host 半与载荷契约（`API.md`）完全没动。

- 按天柱状图换成日历热力图：一格一天、一列一周（周一开始）、一行一个工作日位置；四档单色阶，按当天用量在区间内的排名分位取档（像贡献图）。
- 概览做成一张卡：左边日历，右边六个数字（Token 用量、预估成本、消息数、会话数、活跃天数、最常用模型），数字纵向居中；窄屏（≤900px）改为上下排列。卡片不再自带标题，范围由右上角控件与第一个数字的标签说明。
- 格子大小随列数取 30 / 20 / 14px（列少放大、列多收小，一年 53 列也放得进卡片，再长在卡内横向滚动）；悬停明细用浏览器原生 `title`。
- 范围控件收到 30 天 / 90 天 / 全部，默认全部（7 天在日历上只有一列，无法成图）。

**结果**：33/33 断言通过，0 console error、0 slot error。

| 层 | 检查项 | 结果 |
| --- | --- | --- |
| 汇总数字 | 六项与路由载荷逐项一致：`3.2B` / `$151.29` / `17,345` 条消息 / `290` 个会话 / `45` 个活跃天 / `deepseek-v4.1-flash` | PASS |
| 日历布局 | 格子数 = 载荷天数（68）；周列数 = 按周一对齐独立算出的 11 列；月份标签 9 / 10 / 11 月 | PASS |
| 日历外观 | 30px 方块、7 行 + 月份行共 254px 高、四档 + 空格、活跃日覆盖全部四档、空闲日（23 天）全空、每格都有 `title` | PASS |
| 范围切换 | 30 天 → 30 格 / 6 列 / 30px / 25 活跃天；90 天 → 90 格 / 14 列 / 20px | PASS |
| 其他卡片 | 模型 14 行、会话 200 行（上限）、页脚隐私说明、无 slot error | PASS |

**残余风险与说明**：

- 截图证据在 `.verify-usage-stats/evidence/20261116-heatmap/`（`panel-all.png`、`panel-30.png`、`panel-90.png`、`e2e.log`，临时目录，被 `.gitignore` 覆盖）。
- 截图是深色主题；面板只用 `--dsw-*` token 与其 `color-mix()`，浅色主题未单独截图。
- 本机 `desktop` profile 未重启 DSH：Host 半仍是 1.1.0 的旧载荷，页面刷新后会提示「Host 端还是旧版本」，重启后即恢复。

## 增量验证：dsh-usage-stats 2.0.0 精简面板（2026-11-16）

验证对象只有 `dsh-usage-stats`，其余插件与上面的记录相同。

**改了什么**：面板整体重写，代码从 `index.js` 1458 行 + `client.js` 3193 行收到约 700 + 620 行。

- 路由从 3 个收成一个 `GET /dsh-usage-stats?days=<n>`：去掉 `/live` 轻量轮询与 `POST /refresh`，面板每 5 秒取整份载荷，Host 自己按 15 秒节流重新枚举会话日志。
- 载荷去掉 `totals`/`range` 两层嵌套、`sessions[].modelUsage`、`delta`、`prices` 回显，以及 turns / userMessages / toolCalls 三个计数；每个数字都按所选范围给出。
- 界面去掉供应商卡片、成本环、环比药丸、搜索 / 排序 / 分页 / 会话展开、扫描胶囊、骨架屏、每周聚合与图表浮层；时间线改成一排 CSS 柱子，悬停明细用浏览器原生 `title`。
- 缓存文件改为 `$DSH_HOME/cache/dsh-usage-stats/summaries.json`（`v1`，价格指纹比对），摘要改成纯 JSON，不再需要自读写层；`config` 只保留 `prices` 与 `fallback`。

**验证环境**：隔离 `DSH_HOME` + 临时 profile + `link:` 安装（`dsh plugin --profile verify-usage add`），把真实 `~/.dsh/sessions`
（331 个文件、151 MB）只读拷贝到临时 home，`dsh --profile verify-usage --port 0 --no-open` 起服务，再用无头 Edge
（CDP）打开页面点击侧栏「用量统计」。

**结果**：28/28 断言通过，0 console error、0 slot error。

| 层 | 检查项 | 结果 |
| --- | --- | --- |
| Host 路由 | 只注册一个精确路由；`?days=7` 与 `?days=0` 的 `totals` / `timeline` / `models` / `sessions` 齐全 | PASS |
| 回环限制 | 外部 `Origin` 头 → `403`；非 `GET` → `405`（Host 自检） | PASS |
| 面板渲染 | 侧栏入口、标题、四个数字、7 天 7 根柱子（图高 150px）、4 段图例、模型行、会话行、页脚 | PASS |
| 数字一致 | 面板首位数字与路由载荷相同：7 天 `651.6M`；全部 `3.1B`（`$151.12`、`17,249` 次请求、`290` 个会话） | PASS |
| 范围切换 | 切到「全部」后柱子数 = 载荷天数（68），模型行 = 14，会话行 = 200（上限） | PASS |
| 冷扫描 | 331 个日志约 60 秒索引完成；过程中面板显示「索引中 n/N」并逐步出数 | PASS |

Host 另有一套假服务自检（`tmp/` 下，未提交）：fork 继承前缀不重复计数、未知模型按兜底价并标记、7 天与全部时间两种折叠、磁盘缓存往返与价格指纹失效、
回环三条件（peer / `Host` / `Origin`）与 405、`?days=banana` 回落到 7 天，全部通过。

**残余风险与说明**：

- 截图证据在 `.verify-usage-stats/evidence/20261116-slim-final/`（`panel-week.png`、`panel-all-time.png`、`e2e.log`，临时目录，被 `.gitignore` 覆盖）。
- 本机 `desktop` profile 里安装的是同一份源码，但**没有重启 DSH**：Host 半仍是旧进程里的代码，页面刷新后新面板会提示「Host 端还是旧版本」，重启后即恢复。
- 浅色主题未单独截图；面板只使用 `--dsw-*` 主题 token（外加同 token 的 `color-mix()`），没有写死颜色。

## 增量验证：dsh-usage-stats 3.0.0 资源与清理（2026-11-17）

验证对象只有 `dsh-usage-stats`，其余插件与上面的记录相同。

**改了什么**：插件从「用量统计」扩成「用量与资源」，并在面板里加入清理入口。

- 新增 `resources.js`：Host 进程的 CPU（`process.cpuUsage` 差值，单核与整机两个口径）与内存、Windows 上整应用进程树的合计内存（`tasklist /FO CSV`，30 秒最多一次）、系统内存与核数。
- 新增 `storage.js`：按会话目录求真实占用（含历史格式代际）、最后写入时间、附件 / 域存储 / 缓存三个目录的大小；`selectCleanup` 按「已归档 + 非运行 + `lastWrite <= cutoff`」选候选；`deleteSessionDirs` 只接受本次扫描出的行、要求目录正好在 `<root>/<group>/<id>` 且 basename 等于 id。
- 新增 `GET/POST /dsh-usage-stats/cleanup`：GET 是 dry run，POST 必须带 `confirm: true` 与明确 id 列表；Host 重新扫描后复核资格，任何不再符合条件的 id 都 409 `not-eligible`，一个都不删。
- 载荷新增 `resources` / `storage` / `cleanup` 三段；面板新增「资源占用」卡与「可回收空间」卡（勾选 → 删除 → 二次确认）。
- 新增 `scripts/storage-audit.mjs`（离线 dry run，默认只读，`--apply --confirm` 才删）与 `dsh-usage-stats/test/host.test.mjs`（7 个隔离测试）。
- 展示名改为「用量与资源 / Usage & Resources」；包名与目录仍是 `@local/dsh-usage-stats`，已安装的 profile 不需要重装。

**验证环境**：隔离 `DSH_HOME` + 临时 profile `verifyres` + `link:` 安装；从真实 `~/.dsh/sessions` 只读拷贝 9 个会话目录，把 mtime 改到 100 天前，并拷贝 `storages/workspace.json` 提供归档集合；`dsh --profile verifyres --port 0 --no-open` 起服务，用无头 Edge（CDP）打开页面点击侧栏「用量与资源」。

**结果**：29/29 断言通过，0 console error、0 页面异常；Host 另有 7 个隔离单元测试全通过；`node scripts/verify-repo.mjs` 对本插件的 299 项检查中 0 失败。

| 层 | 检查项 | 结果 |
| --- | --- | --- |
| 载荷 | `resources` / `storage` / `cleanup` 三段齐全；`storage.sessions = 9`、`bytes > 0`；`cleanup.total.count = 9`、候选带大小与最后写入 | PASS |
| 清理规则 | 9 个候选全部来自归档集合；`cleanup.archived.sessions = 9`；dry-run 路由与主载荷计划一致 | PASS |
| 删除闸门 | 未带 `confirm` → `400 confirmation-required`；近期 / 未知 / 运行中的 id → `409 not-eligible` 且目录未动 | PASS |
| 面板 | 侧栏入口、资源卡 4 个数字、可回收空间卡 9 行、10 个勾选框、摘要「9 个会话可删除 · 可释放 17 MB」 | PASS |
| 两步删除 | 勾选 2 行 → 按钮变「删除选中的 2 个会话」→ 点击出现「确认删除」→ 取消后不删除 | PASS |
| 资源数字 | CPU 整机 0.3%（Host 进程 4.4% · 16 核）、DSH 内存 2.5 GB（7 个进程）、系统内存 14 GB / 23.3 GB | PASS |

Host 自检（`node --test dsh-usage-stats/test/host.test.mjs`，临时 home，不碰真实数据）：载荷三段、dry-run 与载荷一致、未确认拒绝、近期 / 未知 / 运行中三种拒绝且目录不变、
确认后只删符合条件的两个会话、`selectCleanup` 的 90 天边界（正好 90 天前保留、早 1 分钟入选）、`deleteSessionDirs` 对越界路径拒绝。

**残余风险与说明**：

- 截图证据在 `.verify-usage-stats/evidence/20261117-003918-resources-4/`（`panel-top.png`、`panel-cleanup.png`、`panel-confirm.png`、`payload.json`，临时目录，被 `.gitignore` 覆盖）。
- 本机真实归档会话最早只有 65 天，默认 90 天窗口下候选为 0（`node scripts/storage-audit.mjs --days 90` 输出 `No session matches`）；60 天 27 个 / 11.7 MB，45 天 37 个 / 22.0 MB，30 天 53 个 / 27.4 MB。这是数据分布问题，不是规则问题。
- 本机 `desktop` profile 未重启 DSH：Host 半仍是 2.3.0 的旧载荷，页面刷新后新面板会提示「Host 端还是旧版本」，重启后即恢复。
- 整应用内存只在 Windows 上取（`tasklist`），其它平台退化为 Host 进程数字并在面板注明；浅色主题未单独截图，面板只用 `--dsw-*` token。

## 增量验证：dsh-usage-stats 4.0.0 换数据源（2026-11-26）

验证对象只有 `dsh-usage-stats`，其余插件与上面的记录相同。

**改了什么**：从「自己解析会话日志」改成「读 DSH 已经持久化的会话投影」，并据此删掉整条自建缓存与扫描链路。

- Token / 成本：改用 `sessionProjectionCache.cachedSnapshot(header, ['tokenUsage','title','modelSelection','sessionStats'])`（已存会话，同步零 I/O）与 `sessionProjections.snapshot(session, …)`（运行中会话），不再 `open()` 任何日志、不再 `sessionQuery.readSession()`、不再写 `$DSH_HOME/cache/dsh-usage-stats/`。
- 计价：去掉峰谷（投影里没有调用时间），按标准价；整个会话按它最后使用的模型计价。
- 资源：去掉 `tasklist` 子进程与整应用内存，只保留 `process.cpuUsage()` / `process.memoryUsage()` / `os`。
- 路由：`GET /dsh-usage-stats?days=` + `POST /dsh-usage-stats/cleanup`；删掉 `GET …/cleanup`；载荷改为 `contract: 4`。
- 面板：去掉日历热力图（无每日数据），改为「汇总 / 资源 / 模型 / 会话 / 可回收空间」五段；会话行加成本占比条；颜色改用 Theme 实际存在的 14 个 token。

**验证环境**：本次改动的机器上没有 `dsh` CLI（`Get-Command dsh` 为空），且会话沙箱禁止带管道 stdio 的子进程，因此**没有执行隔离实例 E2E**。实际执行的是下面三层。

| 层 | 做法 | 结果 |
| --- | --- | --- |
| 静态 | `node --check index.js / storage.js / client.js` | PASS |
| Host 单测 | `node dsh-usage-stats/test/host.test.mjs`（临时 `DSH_HOME` + 假投影 + 假 HTTP 请求） | 13/13 PASS，196 ms |
| 真实数据对账 | 用本机真实 `storages/session_projcache`（379 条记录）按同一套视图与聚合离线复算 | 见下 |

Host 单测覆盖：载荷聚合（合计 = 会话之和 = 模型之和、排序、`unmeasured`）、窗口过滤（按会话最后写入，运行中会话恒计入）、兜底定价与配置覆盖、缺少投影缓存 → `available:false, reason:"no-projection-cache"`、有缓存无 `tokenUsage` → `no-token-usage`、回环闸（非回环 peer / 伪造 `Host` / 跨站 `Origin` 一律 403）、方法闸（405）、删除闸（未确认 / 空 ids / 超 500 / 近期 / 未知 / 运行中一律拒绝且目录不变；合法确认只删目标目录）。

**真实数据对账**（`node tmp/simulate-host.mjs`，读真实投影缓存 + 会话目录 mtime）：

| 口径 | 4.0.0 离线复算（379 会话） | 旧版 3.0.0 路由（同一时刻，扫描未完成时） |
| --- | --- | --- |
| 会话数 | 379 | 343（`scan.scanned 300/379`） |
| Token 合计 | 4,710,811,280 | 4,409,601,526 |
| 输入 / 输出 / 缓存读 | 138,896,186 / 27,267,984 / 4,544,647,110 | 127,962,504 / 24,480,792 / 4,257,468,230 |
| 预估成本 | $220.02 | $172.53（含 36 个会话未扫完；旧版按峰谷价，偏低） |
| 模型调用 | 24,418（Σ `sessionStats.steps`） | 22,562（Σ assistant 消息，扫描未完成） |

两侧同轨：会话数、Token 与调用次数都随扫描进度同比例；成本差主要来自「旧版峰谷价 + 已扫完的 343 个会话」与「新版标准价 + 全部 379 个会话」，符合预期，且在 README 的已知限制里写明。

**真实数据的路由冒烟**（`node tmp/smoke-real.mjs`，把真实 `$DSH_HOME` 填进假的服务表后调用 `apply()` 注册的两个 handler）：

| 项 | 结果 |
| --- | --- |
| 会话 / 归档 id | 379 / 179 |
| 首个请求（含磁盘走查） | 365 ms（其中假服务读 5.8 MB JSON 占大头） |
| 第二个请求（热） | 2.9 ms |
| `days=30` | 198 会话、3,548,801,666 token、$77.64、717 轮 / 16,082 次模型调用、9 个模型 |
| `days=0` | 379 会话、4,733,046,155 token、$220.25 |
| 不变式 | `Σ sessions = Σ models = usage.total`，`cleanup.count - candidates = more` 均成立 |
| 磁盘 | 379 目录 / 382 文件 / 202,704,107 B，`error: null` |
| 闸门 | 伪造 `Host` → 403；清理未知 id → 409 `not-eligible` |
| 可回收空间 | `count 0`（本机 179 个归档会话都在 90 天内写过，与旧版 3.0.0 的 `cleanup.total.count = 0` 一致） |

**性能实测**（本机，379 会话 / 382 文件 / 201.8 MB 压缩日志）：

| 动作 | 旧版 3.0.0 | 4.0.0 |
| --- | --- | --- |
| 首次出数 | 解压全部日志，证据 `elapsedMs 6826`、`readMs 52192`；本机重扫 ≈10 s | 目录走查 57 ms（冷 85 ms）+ 内存读投影 |
| 每 30 秒额外一次 | 重扫日志（同左） | 列表 + 磁盘各一次（≈0.15–0.4 s） |
| 插件写入 | 355 KB `summaries.json` | 0 字节 |

**残余风险与说明**：

- 隔离实例 E2E（`.verify-usage-stats/`）已按新契约重写（含 `storages/session_projcache` 拷贝、`contract: 4` 不变量、`data-us-*` DOM 断言），但**本次没有执行**：需要 `dsh` CLI 与可用的子进程管道。
- 本机 `desktop` profile 里插件是 `link:` 安装，Host 半仍是旧模块代际：**重启 DSH** 后才会加载 4.0.0；本文件不声称已看到新面板渲染。
- `resources.js` 因为运行中的 DSH 进程占着文件句柄，本次只能改写成墓碑文件，重启后可删除。
- 成本口径的偏差（整会话按最后模型、无峰谷）是设计取舍，已写进 README 与 API.md。

## 增量验证：dsh-sticky-wall 2.0.0 重建（2026-11-26）

本记录针对**工作区中的未提交变更**（插件版本 `2.0.0`，`client.js` 从 2140 行 / 104.6 KB 重写为 1497 行 / 73.0 KB）；
验证对象只有 `dsh-sticky-wall`，其余插件与上文记录相同。

**改了什么**：布局从按最短列落位的 JS 瀑布流改为 CSS 多列（`column-width:220px` / `column-gap:14px` /
`break-inside:avoid`，不再逐张量高、不写内联坐标）；新增 `shell.overlay` 悬浮记录框与
`sticky-wall.capture` 命令（`⌘/Ctrl + Shift + K`，走宿主 `shortcuts` 服务，可在设置里改键）；
书签去掉精确文字 Range 还原、逐层展开与黄色定位框，改为「打开会话并通过 `loadThrough` 补齐历史后滚到那一轮」；
编辑改为复用顶部输入框（点便签正文即进入）。localStorage 三个键与数据形状保持兼容。

**方法**：沿用隔离实例 + `link:` 安装 + 无头 Edge（CDP）的方式，把 `.verify-sticky-wall/` 的契约整体重写：

1. 临时 `DSH_HOME` + 出厂 `web` 模板 profile，`dsh plugin add "link:<仓库>/dsh-sticky-wall"`；
2. `dsh --profile <临时> --port 0 --no-open` 启动隔离 Web 服务，读带 token 的地址；
3. 页面脚本执行前种入 9 条便签（1 条「置顶且最旧」用于区分置顶优先与时间序）与 3 条书签
   （同一会话 2 条 + 1 条 1.4.4 形状、带全部旧锚点字段的旧书签）；
4. 断言分四组：静态（bundle 形状 / 无布局测量 / 是否提供记录框与命令）、列契约（三个视口各五项）、
   交互（整页增删改查、置顶、搜索、快捷键记录框开→取消→保存）、书签索引（分组、轮次、展开、搜索、删除撤销）；
5. 容差写入 `results.json.tolerances`；截图覆盖浅色 / 深色 / 三个视口 / 记录框。

**结果**：`54/54` 断言通过（静态 4 + 浏览器 50），0 失败、0 跳过；`node scripts/verify-repo.mjs`
为 3 插件 / 174 检查 / 0 失败 / 0 警告。

| 视口 | 墙宽 | 列数 | 列宽 | 列间距 | 同列缝隙 | 墙高 |
| --- | ---: | ---: | ---: | --- | --- | ---: |
| 1400×900 | 1019px | 4 | 244.3px | 14/14/14px | 均为 14px | 310px |
| 800×900 | 675px | 2 | 330.5px | 14px | 14px | 482px |
| 520×900（`column-width` 切到 180px） | 467px | 2 | 226.5px | 14px | 14px | 581px |
| 回到 1400×900 | 1019px | 4 | 244.3px | 14/14/14px | 均为 14px | 310px |

- 列契约逐视口验证：列数与 `floor((墙宽 + 14) / (最小列宽 + 14))` 一致、同列宽度一致、列间距 14±1px、
  每列首卡贴顶、同列相邻卡片缝隙 14±1px（无网格空洞）、任意两卡不重叠、卡片不越出墙宽；`.sw-wall`
  无内联高度，卡片无 `position:absolute`，视口缩小时列数单调不增。
- 快捷键记录框：`Ctrl+Shift+K` 打开且 textarea 自动聚焦、底部提示「Ctrl + Shift + K 随时记录」
  （键帽取自 `shortcuts.catalog`）；`Esc` 关闭且不新增；`Enter` 保存后框关闭、新便签排第一、
  localStorage 同步。整页侧：`Ctrl+Enter` 新增、置顶/取消置顶、搜索（命中 / 清空 / 空状态）、
  点正文进入编辑并保存、删除后撤销。
- 书签：2 个分组（会话标题 + 「2 条 / 1 条」）、未知会话回落到「未知会话」、轮次显示「第 2 / 5 / 7 轮」、
  长书签提供「展开」、按正文搜索、删除后撤销；控制台 0 错误、0 未捕获异常；深色主题
  `body[data-ds-dark-theme]` 生效。
- 首轮实跑先暴露了两个问题并已修：静态契约 `S4` 把注释里提到的 API 当成调用（改为只匹配调用形状）；
  书签「展开」原用字符数阈值判断截断，长文本仍可能被误判（改为量自身的 `scrollHeight`，
  即唯一保留的一处布局读取，不参与墙的排列）。

**证据**（临时目录，未提交，已被 `.gitignore` 的 `.verify-*/` 覆盖）：
`.verify-sticky-wall/evidence/20261126-171451-rebuild3/`（results.json、layout-snapshots.json、
browser-observations.json、driver.log、orchestrator.log、8 张截图）。

**残余风险与说明**：

- 书签跳转**没有被断言**：fixture 里的会话 ID 在临时 profile 中不存在，`openSession` 无对象可开；
  分组 / 轮次 / 搜索 / 删除有断言，跳转本身仍需在真实会话上手动核对一次。
- 快捷键与宿主已注册的组合（`session.search` 的 `Mod+K`、右侧栏的 `Mod+Shift+B` 等）不冲突；
  若日后被占用，注册会抛错并被插件捕获，其余功能照常，只是少了键盘入口。
- `index.json` 仍固定在 1.4.4 的提交上；要让市场安装到 2.0.0，需要先提交代码再执行
  `node scripts/generate-index.mjs` 并提交索引。
- 本机 `desktop` profile 是 `link:` 安装，刷新页面即可加载新的浏览器半；本记录未重启 DSH Desktop。

## 结论

在 DSH Desktop `0.2.2-rc.1` 上，上述插件（首次验证时为 5 个，其中 `dsh-style-studio` 已于 2026-11-16 移除、`dsh-session-share` 已于 2026-11-22 移除、`dsh-gamepad-voice` 与 `dsh-agent-memory` 已于 2026-11-25 移除、`dsh-usage-stats` 已于 2026-12-15 移除）均可通过真实 CLI 安装、进入 profile 组合包、由 Host 启动加载，
并由 `/plugins` 路由提供各自的浏览器模块；仓库静态校验、插件单元测试、插件市场索引
（真实校验器 + 已发布 raw 索引）与 GitHub 子目录 git 安装均通过。未验证项集中在**需要真实登录会话或
桌面 UI 交互**的功能细节，不影响「可安装、可加载」的结论。

## 2026-11-28 · dsh-sticky-wall 3.0.0（只做便签）

3.0.0 是减法重建：会话书签整套移除，`conversation.chat.text-interaction` 不再注册，插件也不再注入
`sessions` / `workspaces` / `uiWorkspace` / `uiConversation`；记录与编辑共用 `shell.overlay` 里的同一个对话框；
新增「完成 / 恢复」生命周期；排序改为创建时间；每次提交先重读 localStorage 再按 id 合并；整页草稿留在内存；
删除撤销挂在框架层（切面板不丢、连续删除合并、支持 `⌘/Ctrl+Z`）；标题 / 搜索 / 页签吸顶；相对时间每分钟刷新。
旧版的 `dsh.sticky-wall.bookmarks.v1` 保持原样，不读、不写、不删。

**环境与方法**：

- DSH Desktop `0.2.2-rc.5`、Windows 11；隔离 `DSH_HOME` + 出厂 `web` 模板 profile，`dsh plugin add "link:<仓库>/dsh-sticky-wall"`；
  真实 `~/.dsh`、运行中的 Desktop 与插件源码均未写入。
- 复跑：`pwsh -NoProfile -File .verify-sticky-wall/e2e.ps1 -Label <名字>`（需要 `dsh` CLI 与 Edge/Chrome）。
- 夹具：8 条未完成（1 条「置顶且最旧」，1 条没有 `done` 字段的 2.0.0 形状）、2 条已完成、1 条 2.0.0 书签记录；
  页面脚本执行前写入 `notes.v1`、`prefs.v1` 与作为哨兵的 `bookmarks.v1`。
- 断言：静态 6 项 + 浏览器 63 项，共 **69 项全部 PASS**，0 失败、0 跳过；编排层 7 项全部 PASS。
  `node scripts/verify-repo.mjs` 当时为 4 插件 / 229 检查 / 0 失败 / 0 警告；随后仓库移除了 `dsh-side-chat`，
  本次复跑为 3 插件 / 186 检查 / 0 失败 / 0 警告。

| 视口 | 墙宽 | 列数 | 列宽 | 列间距 | 同列缝隙 | 墙高 |
| --- | ---: | ---: | ---: | --- | --- | ---: |
| 1400×900 | 1019px | 4 | 244.3px | 14/14/14px | 均为 14px | 297px |
| 800×900 | 675px | 2 | 330.5px | 14px | 14px | 474px |
| 520×900（`column-width` 切到 180px） | 467px | 2 | 226.5px | 14px | 14px | 584px |
| 回到 1400×900 | 1019px | 4 | 244.3px | 14/14/14px | 均为 14px | 297px |

- 列契约逐视口验证：列数与 `floor((墙宽 + 14) / (最小列宽 + 14))` 一致、同列宽度一致、列间距 14±1px、
  每列首卡贴顶、同列相邻卡片缝隙 14±1px（无网格空洞）、任意两卡不重叠、卡片不越出墙宽；`.sw-wall`
  无内联高度，卡片无 `position:absolute`，视口缩小时列数单调不增。
- 记录与编辑：`Ctrl+Shift+K` 打开「记录便签」且 textarea 聚焦，底部键帽为 `Ctrl` / `Shift` / `K`（`+` 作为分隔符）；
  `Esc` 关闭且不新增；`Enter` 保存后对话框关闭、新便签排第一、localStorage 同步。点卡片正文打开「编辑便签」
  并预填原文，`Ctrl+Enter` 保存、`Esc` 取消且草稿不落盘；有改动时点遮罩不会关闭对话框。
- 墙与生命周期：`Ctrl+Enter` 新增、置顶 / 取消置顶、搜索（命中 / 清空 / 空状态）、跨架搜索提示与跳转、
  删除撤销、完成 → 已完成后位于 Done 架首位 → 恢复回墙面；完成与恢复都带撤销提示。
- 删除撤销的耐久性：删一条后切到「插件」页，撤销条仍在并可点击，撤销后的便签回到墙面；连续删两条合并成
  「2 条便签已删除」的一次撤销；`Ctrl+Z` 也能触发当前撤销。
- 布局与发现性：`.sw-bar` 在 520×500 视口滚动 240px 后距容器顶部 0px；完成勾常驻 24px；色块命中区 24px。
- 草稿与并发：在整页输入框写一段草稿，切到「插件」页再回「便签墙」，草稿仍在且没有写进 localStorage；
  另一个「窗口」直接写入一条便签后，本窗口再保存一条，外部便签仍在（storage 12 → 14，墙 10 → 12）。
- 数据安全：2.0.0 的 `bookmarks.v1` 在全部交互之后逐字节未变；浅色 / 深色截图各就位，控制台 0 错误、0 未捕获异常。
- **深色模式**：暗色 token 实测 `bg-base #151517`、`layer-1 #232324`、`layer-2 #2c2c2e`。旧实现把纸色 14%
  混进 layer-2，彩度只剩约 0.02，整墙像灰泥；而且深色黄 `#5D4300` 与橙 `#653D1C` 色相只差约 25°，
  看起来是同一种棕。现在六种纸色各有一块用 OKLCH 定值、再固化成 hex 的深色纸：黄 `#685400`、
  橙 `#602C1C`、粉 `#643843`、蓝 `#2E496A`、绿 `#2C513B`、紫 `#4C3E6C`。黄与橙色相差约 58°，
  亮度也差一档（黄 L≈0.45、橙 L≈0.36），不会再糊成同色。边框是同色 34% 发丝线；
  时间与卡片操作从 tertiary 提到 secondary；整页输入框混 10% 当前纸色，对话框混 8% 并抬到 layer-2。
  `W18c` 用 canvas 把计算色解析回 sRGB 后计算 WCAG 对比度：正文最低 **7.03:1**、时间最低 **4.88:1**。
  截图 `08-notes-dark.png`、`09-capture-dark.png`、`10-done-dark.png`。

**本轮实跑修掉的问题**：

1. `shortcuts.catalog` 的 `keys` 把 `+` 也作为元素返回；逐键渲染会把它画成键帽，空态文案还会拼出重复加号。
   改为把 `+` 当分隔符渲染，并归一化空态文本。
2. 编辑对话框最初用「有没有取消按钮」推断记录 / 编辑模式，导致记录对话框沿用「修改这条便签…」占位符；
   改为显式 `editing` 属性。
3. 记录对话框原先 `autoFocus`，会把「打开前的焦点」记成对话框自己的 textarea，关闭时无法把焦点还给卡片；
   改为在 layout effect 里先记录旧的 `activeElement`、再聚焦并写入初始草稿。
4. 验证脚本自身把「未完成数」当成 localStorage 总数断言，捕获保存一项误报；改为记录打开前的存储长度。

**独立 UI/UX 审查后的修正**（审查基于截图与源码，未接管实时浏览器）：

5. **删除撤销会丢**：原实现把撤销条放在便签墙组件里，删两条再切面板就再也找不回。把提示条移到
   `shell.overlay` 的常驻组件，删除进入框架级数组；连续删除合并为一次撤销，提示条 6 秒后才过期，
   `⌘/Ctrl+Z` 在非输入框焦点时等价于点撤销。
6. **卡片静止时没有操作**：空态让人点「完成」，但完成按钮只在悬停时出现。把完成 / 恢复勾常驻卡片右上角，
   置顶 / 复制 / 删除仍在悬停或键盘聚焦时出现。
7. **点遮罩会静默丢草稿**：改为「有改动时点遮罩不关闭」，Esc / 关闭按钮才是明确的放弃；新增 `W12d`。
8. **长墙工具条会滚走**：标题、搜索、页签包进 `position: sticky` 的 `.sw-bar`，新增 `W20` 在 520×500
   视口滚动 240px 后断言吸顶。
9. **相对时间会冻结**：便签墙挂载期间加一个 60 秒的分钟刻度，离开面板即停。
10. **色块点击区偏小**：色块按钮从 16px 扩到 24px，内部仍是 16px 纸片；`W4` 断言计算样式为 24px。
11. **生命周期动作后焦点丢失**：完成 / 删除 / 恢复后把焦点交给相邻卡片；提示条支持 `Ctrl+Z`（`W13g`）。
12. **深色模式发灰、黄橙不分**：见上。纸色不再和近黑底做低比例混合，而是每色一块 OKLCH 定值的深色纸；
    黄偏金、橙偏锈，色相拉开约 58°、亮度差一档；时间 / 操作提亮、输入框与对话框带所选纸色；
    新增 `W18c-dark-contrast` 断言。

**证据**（临时目录，未提交，已被 `.gitignore` 的 `.verify-*/` 覆盖）：
`.verify-sticky-wall/evidence/20261129-235145-400-dark-paper-5/`（results.json、layout-snapshots.json、
browser-observations.json、driver.log、orchestrator.log、10 张截图）。

**残余风险与说明**：

- 本机 `desktop` profile 是 `link:` 安装，浏览器半刷新页面即可加载新的 `client.js`；本记录**没有重启**
  DSH Desktop，也没有在真实 `desktop` profile 的侧栏里点过 3.0.0 的面板。
- 「另一个窗口写入」是用页面脚本直接写 localStorage 模拟的，没有真的开第二个浏览器窗口，
  也没有断言 `storage` 事件的同步路径（合并写入本身已断言）。
- 删除撤销仍只有 6 秒；过期后不可恢复。跨面板、连续删除、`Ctrl+Z` 已断言，但没有「回收站」。
- 60 秒分钟刻度没有单独断言（等待一分钟的测试成本不划算），只由代码路径与截图时间文本覆盖。
- 独立 UI/UX 审查基于 2026-11-28 的截图与源码，不是实时浏览器；它提出的 8 条里，列优先阅读顺序只做了
  文档说明（README 的「列优先」与创建时间排序），没有改动布局。
- 剪贴板被拒、快捷键组合冲突、输入法组合键三条降级 / 守卫分支没有单独断言，只经过代码审阅。
- 2.0.0 的旧书签数据保持原样但不再展示，也没有迁移入口；确认不需要后需手动删除该键。
- 草稿只在内存里保留：切面板不丢已断言，刷新页面会丢属于设计取舍，没有断言。
- 英语界面、macOS 键帽、首次使用的空态与 500 条满墙没有截图级验证；深色 Done 架已截图
  （`10-done-dark.png`），但深色下编辑对话框的「已填充 + 长文本」状态没有单独截图。
- 深色对比度只对当前打开的卡片做了断言（Done 架未单独测）；深色纸是冻结的 hex，不随主题 token 变化，
  在极端自定义主题下仍是这六块纸色。黄 / 橙的分离是设计取舍：深黄天然接近橄榄，橙色必须压暗偏红才拉得开。
- `index.json` 仍固定在此前的提交上；要让市场安装到 3.0.0，需要先提交代码，再执行
  `node scripts/generate-index.mjs` 并提交索引。

## 增量记录 · dsh-completion-notify 2.0.0

- 验证日期：2026-11-28
- 对象：`dsh-completion-notify` 2.0.0（按「检测 / 判断 / 投递 / 偏好」四层重写：`index.js` 接线、`core.js` 纯决策、`deliver.js` 平台通道、`client.js` 设置行）
- 环境：DSH Desktop `0.2.2-rc.5`、CLI `D:\Software\DeepseekHarness\resources\runtime\cli\bin\dsh.cmd`、Windows 11、Node 24.21.0 / pnpm 11.28.5
- 方法：纯函数与接线测试 + 仓库静态校验 + 隔离 `DSH_HOME` / 临时 profile 的安装与启动 + 隔离实例上对真实路由发请求 + 本机 Windows 通知通道的直接测量

### 自动化结果

| 层 | 命令 | 结果 |
| --- | --- | --- |
| 纯决策核心 | `node dsh-completion-notify/test/core.test.mjs` | **29 pass / 0 fail**（约 20 ms）：9 种结束原因的分类、偏好归一化与 1.0 迁移、静音时段（同日 / 跨午夜 / 边界）、决策顺序、去重键（含「完成紧接授权」的回归）、突发合并、CJK 宽度截断、标签回退链、中英文案、`Tag`/`Group` 身份 |
| Host 接线 | `node dsh-completion-notify/test/host.test.mjs` | **15 pass / 0 fail**（约 81 ms）：事件→投递、焦点抑制只作用于完成类、去重、合并摘要、授权提醒可被 `approval/decided` 取消、提问瀑布必须 `next()`、回环 / Origin / 方法 / 体积 / 非法 JSON 的拒绝、偏好落盘与回读、迁移只应用一次、测试通知返回真实耗时、英文页面得到英文通知、销毁释放通道；**性能门槛**：5000 条无关会话事件 **4.98 ms**（门槛 100 ms） |
| 仓库静态校验 | `node scripts/verify-repo.mjs` | 3 plugins / **186 checks / 0 failure / 0 warning** |
| 隔离安装 | `pwsh -File scripts/verify-install.ps1 -ProfileName verify-notify2` | **30 checks / 0 failure**：`link:` 安装 2.0.0、组合包选择、`--dump-config` 出现 `id=completion-notify`、Web 服务启动、`__DSH_BOOT__` 列出模块、`/plugins/…client.js` 返回 200（30649 B，本地 30564 B + 85 B sourceMappingURL）、日志无加载错误 |

### 隔离实例上的真实调用（`dsh --profile e2e --port 0 --no-open`）

| 调用 | 结果 |
| --- | --- |
| `GET /completion-notify` | 200，返回默认偏好（9 个类别、静音时段关闭、提醒 3 分钟）、`prefsExists:false`、健康 `{mode:"idle",os:"unknown"}` |
| `POST {op:"test"}`（冷） | `ok:true`，**461 ms**，健康转为 `{mode:"warm",os:"enabled"}` |
| `POST {op:"test"}`（热） | `ok:true`，**13 ms** |
| `POST {op:"client.state"}` | GET 快照的 `clients` 变为 1 |
| `POST {op:"prefs.set"}` | 返回 `revision:1`、`persisted:true`；`$DSH_HOME/cache/dsh-completion-notify/prefs.json` 出现且内容为归一化后的模型（含 `quietHours.from:"23:30"`、`categories.subagent:true`） |
| `recent` | 两条测试记录，带各自耗时（461 / 13 ms） |

### Windows 通知通道的直接测量（本机）

| 项 | 结果 |
| --- | --- |
| 1.0 的冷启动基线（每条通知） | 约 613 ms：324 ms 进程 + 约 220 ms `Add-Type` 编译 P/Invoke + 17 ms WinRT + 9 ms `Show`；峰值约 70 MB |
| 2.0 常驻助手：首条 | 489–523 ms（进程启动 + WinRT 装载 + 首条 `Show`） |
| 2.0 常驻助手：之后每条 | **8 ms**（三次独立测量：8 / 8 / 13） |
| 同 `Tag`/`Group` | 请求返回 `ok`，通知中心里只保留一条（替换而非堆叠） |
| `Setting` 判定 | 助手在 `ready` 与每条 `done` 里回传 `setting`（0=启用、1=系统禁用），隔离实例实测为 `enabled` |
| 空闲退出 | 把空闲窗口设为 4 s 后，6 s 时状态回到 `idle`、进程消失；再次发通知重新拉起约 500 ms |
| stdinEOF 退出 | 关闭 stdin 后 **66 ms** 退出（宿主正常销毁的路径） |
| 宿主被强杀 | `taskkill /F` 宿主后 5 s 内助手消失（无孤儿进程） |
| 无 `Add-Type` 是否可行 | 可行：桌面端的 Start 菜单快捷方式已注册 `electron.app.DeepSeek Harness`，运行期不再声明 AUMID 也能弹窗 |

### 残余风险与说明

- 本机 `desktop` profile 是 `link:` 安装：**本轮没有重启 DSH Desktop**。已运行的 Host 仍是 1.0.0 的代码；重启后才会加载 2.0.0 的 `index.js` / `core.js` / `deliver.js`，浏览器半刷新页面即可。
- 真实会话的「跑完 / 等待授权 / 等待回答 / 后台任务」事件**没有在本轮触发**：隔离实例没有模型凭据与会话，桌面端的真实事件又被尚未重启的 1.0.0 Host 占用。事件到投递这一段由 `host.test.mjs` 用真实事件形状覆盖，路由与通知通道由隔离实例覆盖。
- 通知的**视觉**（横幅布局、通知中心里的替换效果、点击是否把 DSH 带到前台）只做了进程级验证，没有截图级断言。
- 专注助手 / 勿扰 / 锁屏下的表现未实测；插件不读取这些状态（见 README 的「已知限制」）。
- macOS `osascript` 与 Linux `notify-send` 分支沿用 1.0 的写法，未在真实系统上跑过。
- 常驻助手在 Windows 上约占 65 MB 私有内存；空闲 3 分钟退出是默认值，机器极紧时可调小 `deliver.js` 的 `IDLE_MS`。
- `index.json` 仍固定在此前的提交上；要让市场安装到 2.0.0，需要先提交插件代码，再执行 `node scripts/generate-index.mjs` 并提交索引。

## 增量记录 · dsh-selective-memory 0.2.0（2026-12-15）

- 验证环境：DSH Desktop `0.3.0-rc.2`（Electron 44）、Windows 11、系统 Node `26.15.0`（单测）、pnpm `11.28.5`（Desktop 内置）。
- 插件内容：本地 SQLite 选择性记忆、五类记忆、会话级读写闸门，以及左侧栏「记忆」管理面板。
- 自动测试：`npm test --prefix dsh-selective-memory` → **59 pass / 0 fail**（Host 语义 26、策略/检索 20、反思/巩固 5、接线/HTTP 面板 5、客户端注册与主题约束 3）。
- 仓库校验：更新索引与生成器后 `node scripts/verify-repo.mjs` → **3 plugins / 215 checks / 0 failures / 0 warnings**。

### 实际界面验证（Desktop 0.3.0-rc.2）

- 左侧栏出现「记忆」入口；主面板有「待审核 / 记忆库 / 记忆空间 / 活动记录」四个页签，有待审核项时默认先打开「待审核」，否则打开「记忆库」。
- 真实走通：候选批准与拒绝（确认弹层）、反思标记争议、删除确认、置顶 / 取消置顶、搜索与空筛选态、长正文完整显示、新建空间及非法 ID 内联校验、立即巩固及结果提示、右上角刷新。
- 英文界面、浅色 / 深色主题分别切换检查；浅色与深色都只使用 `--dsw-*` 主题令牌。独立 UI/UX 评审后修复了大库上限提示、`NOT_FOUND` 后刷新、拒绝文案、无障碍反馈、长正文截断和空间 ID 校验问题。
- 以 502 条临时记忆验证超过 500 条时页面提示「仅加载最近 500 条，共 502 条；更早的记忆未参与搜索与筛选」；验证后临时记忆、空间、策略与日志均已清理，原数据库恢复为空记忆库。

### GitHub 发布与远程安装

- 发布流程：`feat(selective-memory)` 提交 `10b5ebb` 推送到 `stuPETER12138/dsh-plugins` 的 `main`；随后发现长驻 Host 重装同名包时会沿用旧的入口 namespace，因此在 `62ab899` 用包的 `./host` 显式子路径导出加载 Host 半，并让 `verify-repo` 接受包与包子路径模块名。
- 索引：`node scripts/generate-index.mjs` 生成的 `index.json` 固定到 **`62ab89945b1bf1e2520a26fbf6d3c7d477bf09fe`**（完整 40 位）的 `dsh-selective-memory` 目录，版本 `0.2.0`；三个插件的索引条目各有本地化标题、描述与内联图标。
- 本机安装：先用 `plugin_manager remove_bundle` 移除原有的 `link:D:/GitHub/dsh-plugins/dsh-selective-memory`，再用固定 commit 的 GitHub Git spec 调用 `plugin_manager install_bundle`：
  `git+ssh://git@github.com/stuPETER12138/dsh-plugins.git#62ab89945b1bf1e2520a26fbf6d3c7d477bf09fe&path:/dsh-selective-memory`
  返回 `bundle: @local/dsh-selective-memory`、`version: 0.2.0`、`application: applied`、`warnings: []`。
- 本机结果：profile `package.json` 记录 `github:stuPETER12138/dsh-plugins#62ab89945b1bf1e2520a26fbf6d3c7d477bf09fe&path:/dsh-selective-memory`；`pnpm-lock.yaml` 解析为 `codeload.github.com/.../tar.gz/62ab899...` 的 GitHub 归档；`node_modules/@local/dsh-selective-memory` 是真实安装目录（不是 link），其 `cordis.patch.yml` / `package.json` 与发布的 commit 一致。原工作区目录没有被这次安装删除。
- 安装后复核：`sidebar.panellist` 出现 `selective-memory` occupant；`memory_*` 工具恢复可用；打开「记忆」面板能读到本机记忆库（0 条记忆、`profile` 空间、2 条原有会话策略保持原样）。

### 残余说明

- 本机访问 GitHub HTTPS Git 时常被重置，因此发布推送用 SSH remote，安装 spec 用 SSH 形式；pnpm 最终把依赖规范化为 `github:...#<commit>&path:/...` 并从 GitHub 的 commit tarball 拉取。插件市场索引仍按 format 1 记录标准 HTTPS Git 来源，`pinnedGitOrigin` 会比较为同一 GitHub 源。
- 本次没有重启 DSH Desktop；插件页当前长驻实例的清单显示仍缓存为旧的包名/默认图标，而直接用 DSH 的 `readPluginMeta('@local/dsh-selective-memory', ...)` 可读到新的中英标题、描述和图标。重启 DSH 后应由宿主重新读取，本次未验证重启后的显示。
- 未在 macOS / Linux 上实测；未验证其他 DSH 0.3.0 预发布版本或 0.2.2。
