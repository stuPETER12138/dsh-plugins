# dsh-selective-memory 优化路线（P0–P3）

> 状态：实施中。本文件把 [v2 设计](DESIGN.md) 拆成可验收的工作包；日期：2026-12-24。实际进度以本页「实施状态」为准，其余未勾选项仍是提案。

## 实施状态（2026-12-25）

- **已落地**：semantic / procedural / reflective 自动召回的 `never`/`search-only` 硬过滤；模型工具忘却的 attach 空间校验；ephemeral 持久化并覆盖工具、命令、后台、working 与自动召回；主写入路径的事务、嵌套 savepoint 与失败回滚；`PRAGMA user_version` 迁移框架、schema 版本迁移备份（当前 v7）和完整性保留。
- **已落地（召回）**：pinned 对 procedural/reflective 统一生效并计入各类型 topK；working 不再自动注入；无抽取结果时不再逐轮生成 fallback episode；只取当前真实用户输入的查询；`recallDeadlineMs` 实际止损并记 `recall-timeout` 审计事件（不含查询正文）；`semanticTopK` / `proceduralTopK` / `reflectiveTopK` 对 pinned 与 on-hit 的总数生效。对应 `test/v2.test.mjs` 的 13 项回归。
- **已落地（目标上下文）**：通过 `ctx.get('goals')` 只读当前目标；活动/暂停/阻塞目标并入查询，complete 目标不参与，接口失败只回退到用户输入；不修改宿主目标。W-07 覆盖。
- **已落地（完整性）**：`addSource` 拒绝既无 session 又无 message ids、或既无 quote 又无 message ids 的来源；无来源导入整批回滚；`integrityReport()` 检查孤儿记忆、缺少类型扩展行、弱来源和 FTS 行数；启动时发现问题只记录告警、不自动改库。P0-12/13 覆盖。
- **已落地（本地探针基线）**：`test/probes.mjs` / `npm run eval` 运行 14 个确定性场景；4/4 相关命中、0/4 误注入、3/3 守卫、3/3 控制通过；有注入探针平均 68.67 token，1000 active 检索 P95 约 2–4ms（多次采样，受机器负载影响）。基线记录在 [docs/eval/memory-probes-baseline.md](../docs/eval/memory-probes-baseline.md)。真实 LLM 抽取质量与压缩后的注入重建尚未验证。
- **已落地（真实 DSH 宿主注入）**：用临时 headless profile、临时 SQLite 与本地 OpenAI 兼容 mock provider 跑真实 DSH 会话；会话日志出现 `source.kind=dsh-selective-memory` 的已提交 `user/message`（seq 9、26），假模型请求含记忆块和临时口令；`--session-id` 恢复后旧注入与会话历史可重建。发现并修复 `webServer` 强制依赖，W-08 覆盖无 Web 服务时的插件激活。证据见 [docs/eval/real-dsh-host-verification.md](../docs/eval/real-dsh-host-verification.md)。真实模型写入质量与压缩后重建仍待验证。
- **已落地（P1.1 claim 元数据）**：schema v3 新增 `claim_key` / `origin` / `last_confirmed_at` 并为旧 semantic 回填 claim_key；valid_from 参与召回与 active 视图；显式写入、自动候选、批准、合并与导出/导入均记录/保留元数据；v1 可直接迁移并备份。V3-01–04 覆盖。
- **已落地（P1.2 边界窗口）**：新增 `extraction_windows`（schema v4）；turn/end 仅持久窗口并维护 working；compaction/summary、session/disposed、空闲 `extractIdleMinutes`、达到 `maxWindowTurns` 时触发；每窗口只调用一次 LLM，事务完成后清快照并幂等；失败保留 attempts/last_error 可重试，重启后能恢复 processing/按空闲处理；V4-01–06 覆盖。
- **已落地（P1.2 窗口与配额可见性）**：状态 API 返回 `extractionWindows` 与摘要；活动页显示窗口状态、轮数、尝试次数、最后错误，可重试或丢弃未完成窗口；策略表显示每会话 `writesUsed / maxWritesPerSession`。V4-07 与 W-04 覆盖。
- **已落地（P1.3 证据与冲突）**：semantic 校验只接受用户消息原文，提示词同步；同一会话相同原文不重复增加来源/置信度；批准冲突会关闭整组其余 disputed/active 版本；拒绝挑战者恢复旧 active，拒绝旧值则把挑战者转回 candidate 等待个人决定；V5-01–03 覆盖。
- **已落地（P1.4 证据驱动巩固核心）**：程序按当前 active episode 重算 success/failure/最后验证时间，独立成功门槛用 session 去重，失败反例阻止新候选；已拒绝/归档旧程序不阻塞新候选；无证据时 consolidated active 程序降回候选。反思按独立 session 支持、更新支持数与证据，删除证据使 active 降回 draft；重复巩固幂等；V6-01–04 覆盖。无参 consolidate 只处理 space_activity 中的脏 space，处理后清脏；显式 space 仍可强制；schema v5 增加 space_activity 并迁移已有空间。V7-01–02 覆盖。正文与教训完全一致、且 origin 为 user_explicit/user_confirmed 的 active semantic 也作为独立反思证据，模型推断 semantic 不计入；V6-05 覆盖。
- **已落地（巩固运行历史）**：schema v6 增加 `consolidation_runs`；实际处理 space 的 consolidate 记录结果与空间，空运行不记；状态 API 返回最近 10 条，维护卡展示服务器最新一次（含后台自动）结果。V7-03 覆盖。
- **已落地（按钮优先的会话与手动选择）**：输入区 `conversation.input.left` 的「记忆」轻按钮（与原生工具栏控件同高、无外框）和 `conversation.input.dock` 已选行；默认单层「选择记忆」列表按当前可读空间搜索并点选；会话配置收进「会话设置」二级面板，覆盖读取空间、「读取记忆」/「自动带入」开关、写入空间和自动收集。schema v7 增加 `session_selection` 和 `injection_log.form`；手动选择仅在下一条真实用户消息进入 pre-step 时消费，后台步骤不消耗；按需模式也能手动注入，绕过相关度阈值和同会话已注入去重，但仍受空间、注入策略、`manualTopK` 与总预算约束；`source.form`、`injection_log.form` 和活动记录区分 manual/auto。可选 `webServer` 走 `ctx.inject` 等真实 Cordis 可选服务；无 Web 宿主仍激活。V8-01–04、W-09–11 覆盖。
- **待办**：真实模型写入质量与压缩后注入重建（`p0-host-eval` 余项）；P2/P3。首版按钮 UI 不包含 `write auto` 按钮、用户可用的 ephemeral 开关、工作区默认策略和正文编辑器。无过滤 FTS 回退已改为“经同一硬过滤的词面兜底”（保留 B-03 的召回；未消除全表扫描）。
- **验证**：当前 104/104 自动测试通过（含 V8 4 项与 W-09–11 的手动选择/可选服务回归）；`scripts/verify-repo.mjs` 240 项检查通过、文档链接检查通过；本地探针 14/14 通过；按钮 UI 的 jsdom 交互与隔离真实 DSH Web/headless 证据见 [docs/eval/button-first-memory-ui.md](../docs/eval/button-first-memory-ui.md)。

## 怎么用这份路线

- 按 P0 → P1 → P2 的顺序落地；上一阶段的零容忍回归未全绿，不开始下一阶段的自动写入/召回改动。P3 是有条件的实验，不预先排期。
- 每个工作包先补失败测试，再改实现；改写行为时同步更新 README、配置说明和面板文案，不能只改代码。
- 每个阶段结束时跑：现有全部测试、本阶段新增测试、本地记忆探针和真实 DSH 冒烟。探针结果记录基线、改动和代价，不只看“更准”。
- 不为速度引入第三方运行时依赖、外部记忆服务或未经验证的模型改写；所有数据仍是本机 SQLite。

## 现状基线

v0.3.0 已具备默认 off、读写分离、空间隔离、候选审核、来源表、审计事件、注入日志、FTS5 和管理面板；已有 60 项测试，主要覆盖机制与权限。路线基于 2026-12-24 的实现审计，不是重新设想一个插件。

审计确认的首要缺口：召回硬过滤对某些类型/策略未完全生效；写入未统一置于事务；存在逐轮生成 episode 和会话配额静默停抽；巩固创建后不更新证据/支持度；working 与 DSH 的会话目标、摘要重复；工具忘却缺空间校验，ephemeral 未覆盖所有入口；部分配置声明无实际行为；没有质量探针与真实宿主注入验证。

## P0 可信性修复

**目标**：让现有承诺变成真的。不添加新功能面，先消除越权、混入上下文、半写和静默失效。

### P0.1 一套召回准入规则

- 涉及：`src/service.js` 的 active/FTS/LIKE 候选、`retrieveMemories`、`matchProcedures`、`recallAuto`、工具检索，以及 `src/config.js` 的公开配置。
- 建立单一生效判断（active、space、valid_from/valid_until、状态与反思门槛、`inject_policy`），召回和工具共用；所有 kind 都执行 `never`/`search-only`；pin/unpin 的语义与类型无关。
- 不得无过滤地回退到所有 active；保留词面兜底时必须经过同一策略/时效/空间过滤且相关性 >0，short query 的 LIKE 回退也先过同一过滤条件。
- 测试矩阵至少覆盖五类对象 × active/candidate/disputed/superseded/archived/expired × off/never/search-only/on-hit/pinned × attached/未 attach。
- 退出：充实预算/去重/策略的回归；不存在从 forbidden/expired/未 attach 记忆产生 `injection_log` 或上下文的测试用例。

### P0.2 权限和 ephemeral 在所有入口一致

- 涉及：`_readGate`、`toolSearch`、`toolGet`、`toolRemember`、`toolForget`、`toolWorkingGet`、`onSessionEvent`、命令/HTTP 动作。
- `memory_forget` 必须在目标记忆所在空间已 attach 时才可执行；根据用户明确请求和工具二次确认双重限制；不得凭 id 跨空间硬删。
- ephemeral 会话在所有会话入口（工具、命令、后台抽取、working、注入）都不可读写；状态存于可恢复的会话策略，不依赖某个入口才看得到的内存布尔值。管理面板没有会话身份，继续按明确的用户管理操作处理。
- 明确两档授权：模型工具必须符合会话空间与用户明示限制；人类管理面板/显式命令可管理全局库，但仍须目标明确、带确认，二者分别测试。
- 测试：模拟每个入口绕过一层的尝试；模型工具删除未 attach 空间的记忆必须返回 DENIED 且数据库不变；ephemeral 新开进程后仍被拒绝。

### P0.3 事务、来源和迁移底座

- 涉及：`src/db.js` 的 `tx`、`src/memories.js`、`src/service.js` 的 create/update/supersede/approve/reject/challenge/forget/pin/import，以及 `schema.sql`、完整性检查。
- 每条长期记忆写入把主表、类型扩展表、`memory_sources` 和 `memory_events` 放在同一事务；无真实来源整条拒绝。事件冲突或扩展插入失败时，数据库无残留行。
- 导入/导出、候选合并、巩固批量操作遵守相同不变量；为迁移加 `PRAGMA user_version` 框架和迁移前备份/失败中止。
- 测试：注入扩展表异常，确认主表不出现孤立记忆；`memory_sources` 缺失时拒绝；反复执行迁移/操作幂等；老库可备份、升级、读取。

### P0.4 对齐真实行为：预算、时限、working 和去噪

- 涉及：`recallAuto` 的时间与预算逻辑、`working.js`、`processTurn`、`extraction` 和 `index.js` 的 pre-step 入口。
- 先停掉两条已被审计确认的噪声路径：working 不再默认自动注入；每轮不再自动生成 fallback episode。保留用户明示写入和必要的临时状态，但 working 不得越权成为 DSH 的目标或摘要替代。
- 查询改为当前真实用户输入加宿主当前目标；不要把历史或上次注入的 memory 文本拼进检索。当前实现先只取最新真实用户输入；宿主目标并入待接口核对后补。
- 将 `recallDeadlineMs` 落实为止损预算（超时后不再加低优先级项并记录），或从 Config/README 删除；将按类型 topK 与 token 预算真正执行，pin 也计入总预算。
- 测试：working 不进自动上下文；过期 working 不可读；无 FTS 命中时不注入；预算、deadline、topK 的边界断言；每轮不产生 LLM 调用/逐轮 episode。

### P0.5 评测底座和真实宿主冒烟

- 新增本地探针目录与运行脚本（记录合成画像、项目空间、事实、冲突、过期、噪声和带指令的恶意记忆），先用固定/模拟抽取跑通；不要依赖真实私密聊天或云端数据。
- 记录当前基线：无记忆、v0.3、改动后；写入精确率/召回率、错误注入、误记、token、P95、待审负担、删除完整性；先用手工标签和确定性断言，模型回答质量再考虑 LLM judge。
- 增加至少一条真实 DSH 0.4 的宿主测试/手动证据路径：确认召回上下文进入会话日志，重启/恢复/压缩后能从日志重建，去重不会因重启把同一条重复塞入。现有 mock ctx 测试保留，但不能替代该验证。
- 退出：P0 测试和探针可复现运行；测试输出记录已知失败与基线，之后每次改动有可比数字。

**P0 总验收**：设计 §10 的零容忍不变量全部有测试覆盖且零失败；原有 60 项测试与新增回归通过；README 中仍写着的每个开关都有实际行为；任何面向用户的“已启用”状态不会因静默配额/死配置造成误解。

## P1 写入与巩固重构

**目标**：减少误记与噪声，让记忆的更新、支持和失效有证据。

### P1.1 声明身份与时效（数据增量）

- 涉及：`schema.sql`、迁移、`src/memories.js`、`src/service.js` 的 semantic 路径、读取/面板展示。
- 增量加入 `claim_key`、`origin`、`last_confirmed_at`，迁移时将无法判断来源的旧行标记为 `legacy`（不伪造用户确认；origin 枚举需同步加入此值）；`claim_key` 迁移只在结构明确的 semantic 上生成。
- 首次把 `valid_from`/`valid_until` 用于召回过滤和导出/导入；与 `supersedes` 的关系写入测试。
- 同一 `(space, claim_key)` 的 active 唯一性、冲突和替代由服务层事务强制；旧值保留替代链。
- 测试：迁移前后数据数量一致；无属性旧数据不被错误合并；有效期边界；同键并发生前/后只能有一个 active。

### P1.2 在边界成批写入，去掉逐轮摘要

- 涉及：session events/projection、`processTurn`、抽取调用、`working_state`/游标表、`fallbackEpisode`。
- 明确“任务边界”的触发：会话收尾、压缩、空闲阈值或显式动作；边界前只做无 LLM 的轻量捕获。把窗口 id、游标和待处理状态持久化；重放/重试幂等。
- 自动抽取按窗口批处理；episode 只在有结果/决定/产物/教训或到边界时生成；去掉逐轮 fallback episode。上限有可见状态和恢复策略，不静默停抽。
- 测试：多轮只调用一次抽取（默认路径）；同窗口重复事件不产生重复；重启后游标可恢复；候选模式的 episode 数量受控；无实质内容不产生记忆。

### P1.3 证据硬约束与冲突收尾

- 涉及：`src/extraction.js` 的 prompt/校验、`upsertSemantic`、`approveMemory`/`rejectMemory`、`memory_sources`。
- prompt 与验证器一致：semantic 的事实证明来自用户消息原文；助手内容可用于 episodic 摘要和上下文，但不能独立支撑长期事实。来源保存真实原文与消息/序号。
- 冲突按设计 §4.2 成对解决：拒绝挑战者能恢复旧 active；接受挑战者/旧值都收尾另一个；不接受无主的 disputed。重复巩固不虚增支持度。
- 测试：只由助手说出的偏好不生效；用户确认可用；冲突三分支；拒绝后恢复；相同证据重放幂等；跨 turn 相同原文只算一个独立来源。

### P1.4 证据驱动的巩固

- 涉及：`consolidate`、`inferProcedures`、`inferReflections`、`decayAndRetire`、反馈表/新字段。
- 只在 dirty/有新证据的 space 上有界执行；existing 检查按状态过滤，不因已拒绝的候选永远阻塞再生成；支持数、最后支持时间、成功/失败和最后验证有真实更新；证据失效会传播。
- 程序按归一化步骤和不同 episode 的成功证据生成，失败/反例阻止自动晋升；反思可以引用已核实的 semantic 与独立 episode，但不能引用反思；两者只生成候选/draft。
- 自动归档未使用项应可恢复；不自动清除生效内容。保留时只用于排序；用户配置的保留期除外。
- 测试：两条/三条不同证据，同一证据重复，旧候选已拒绝，来源删除，反证，再次巩固幂等；都只产生候选。

**P1 总验收**：设计 §10 仍全绿；探针显示自动写入的错误记忆率、待审负担、token 不劣于既有基线，并明确记录改善或取舍；没有新的无来源 active 记忆。

## P2 召回、反馈与控制面

**目标**：让模型拿到更小但更有用的上下文，让用户能解释、纠正和停止任何一条记忆。

### P2.1 上下文组装与按类预算

- 涉及：`recallAuto`、`retrieveMemories`、`matchProcedures`、Config/探测脚本。
- 实现设计 §6：真实用户输入 + 当前目标的查询；逐条、按类型和总预算；pin 计费；渐进呈现；题外或低分不注入；omitted 原因有记录。
- 评分先保持确定、可解释；只用探针校准，不引入未经验证的 online 学习。
- 测试：token 不超总/类预算；pin 不绕过；working/episodic 不自动；检索超时降级；无命中不产生 memory_context。

### P2.2 持久、可重建的注入

- 涉及：`index.js` 的 pre-step 注入、DSH agent/session 接口接线、去重状态、注入日志。
- 选择一条 DSH 0.4 支持的、模型可见即已记录的路径（优先 `agent.inject()`），不再用插件 `injection_log` 代替会话日志；完成恢复、fork、压缩后的去重与重建。
- 对记忆内容做不可信包装与分隔符转义；不进入 system prompt，不改变工具权限。
- 测试/证据：真实 DSH 会话的日志序列和模型请求可按日志重建；模拟重启后同条不重复；注入失败不放宽门禁。

### P2.3 反馈、逐条解释与生命周期联动

- 涉及：`injection_items`、`memory_feedback`、服务层更新、面板的活动记录、导出/导入。
- 每次自动召回记录候选、入选、未选原因、排名、token；能按 memory 查询最后一次注入及为什么选中；用户能标记有用/错误/过时并给出纠正；同一反馈只计一次。
- 反馈只影响候选状态、排序和置信；不凭“模型说被用过”生效；程序的成功/失败需明确用户动作或可靠结果。
- 测试：反馈幂等；错误/过时暂停自动注入；纠正生成新版本并替代；删除后依赖失效、召回明细与索引清理；导出不泄漏已删正文。

### P2.4 用户控制的最小完整闭环

- 涉及：`handleCommand`、`index.js` 命令注册、`panel.js`/`client.js` 及工具箱说明。
- 新增 `/memory correct`、`expire`、`inject`、`why`（名称/语法按现有命令风格确定）及等价面板动作；可切换 `on-hit`/`search-only`/`never`/`pinned`、恢复归档、查看来源和当前有效期。
- 回归：命令、面板和 HTTP 动作使用同一服务入口；非 loopback 仍拒绝；用户命令与模型工具权限边界明确；保留 `working_get` 兼容但改写说明。
- 测试：CLI/面板动作成功后数据库与审计一致；未授权 id 拒绝；无法通过 UI 操作绕过空间/ephemeral；中英文案一致；只用主题令牌。

**P2 总验收**：真实 DSH 冒烟、探针和 UI 路径完成；每个新召回/反馈/控制动作都有可重放证据；关闭 `auto` 或 detach 后无自动注入；默认 off 路径未退化。

## P3 有条件的增强（不预先排期）

先满足：P0–P2 的探针稳定，已有清晰的“词面检索失败”案例；额外复杂度有可量化收益。

- **本地向量召回**：仅作为可选 seat，默认关闭；明确本地嵌入提供方和失败降级；比较无记忆、FTS、混合检索。若引入外部模型，必须由用户配置，不上传历史。
- **关系/图结构**：仅当探针中的失败集中在多跳关联而非普通事实召回，且结构方案在固定任务上胜出时；不替换关系表之前的简单来源链。
- **LLM 辅助巩固/合并**：先证明确定性分组和人工审核的负担不可接受；输出仍然只能进候选，不能直接改写生效记忆。
- **跨设备/团队**：不在本插件路线内。

每项实验必须有独立的开关、成本报告、关闭方式和不会恶化基础不变量。

## 文件触点与检查顺序

| 区域 | 关键位置 | 主要工作 |
| --- | --- | --- |
| 服务与权限 | `src/service.js`、`src/policy.js` | P0 准入/事务/召回；P1 声明与巩固；P2 反馈 |
| 数据与迁移 | `schema.sql`、`src/db.js`、`src/memories.js` | 事务、索引、user_version、新表/字段 |
| 抽取 | `src/extraction.js`、`src/util.js`、`src/working.js` | 证据校验、窗口、边界、working 降级 |
| Host 接线 | `index.js` | 注册、注入路径、会话游标、工具/命令、空闲调度 |
| 控制面 | `panel.js`、`client.js`、locale | 解释、纠正、反馈、策略、恢复与文案 |
| 验证 | `test/*.test.mjs`、新探针目录/脚本 | 回归矩阵、探针基线、真实 DSH 冒烟记录 |
| 文档 | `README.md`、本目录文档、`docs/VERIFICATION.md` | 只把已实现行为写为现状；记录未完成项和证据 |

> 开始 P0 时先写 P0.1 的失败测试和 P0.5 的基线采集；没有这两样，后面的“提升”不可信。不要先加向量、图、自动改写或另一个记忆面板。

## 每个阶段的提交检查单

- [ ] 相关旧测试仍通过；新行为有失败→通过的测试；新表/字段有迁移与回滚/中止测试。
- [ ] 从无记忆、v0.3 基线、改动后三组跑同一探针，记录正确与错误两面的结果及 token/延迟。
- [ ] 设计 §10 的零容忍项无回归；README/配置/界面没有超前承诺。
- [ ] 数据可以备份、恢复，删除能清理索引与依赖；不在日志中写入记忆正文或凭据。
