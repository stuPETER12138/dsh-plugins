import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, run } from './runner.mjs'
import { createSvc, S, seedMemory, userEvent } from './helpers.mjs'
import { openDatabase, tx, SCHEMA_PATH, SCHEMA_VERSION } from '../src/db.js'
import { latestUserPrompt } from '../src/util.js'
import { SelectiveMemoryService } from '../src/service.js'

async function attachAuto(svc, sessionId) {
  const a = await svc.handleCommand(sessionId, 'attach profile')
  assert.equal(a.kind, 'success', a.text)
  const b = await svc.handleCommand(sessionId, 'auto')
  assert.equal(b.kind, 'success', b.text)
}

function remember(svc, seed) { return seedMemory(svc, seed) }

test('P0-01 自动召回执行 semantic 的 search-only / never', async () => {
  const { svc } = createSvc(null)
  const m = await remember(svc, { text: '用户偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
  await attachAuto(svc, 'sem-allow')
  const allowed = svc.recallAuto({ sessionId: 'sem-allow', query: 'pnpm 管理 依赖' })
  assert.ok(allowed && allowed.ids.includes(m.id), '基线应能召回')
  svc.repo.updateMemory(m.id, { injectPolicy: 'search-only' }, { action: 'update', actor: 'user' })
  await attachAuto(svc, 'sem-deny')
  assert.equal(svc.recallAuto({ sessionId: 'sem-deny', query: 'pnpm 管理 依赖' }), null, 'search-only 不应自动注入')
  const found = JSON.parse(svc.toolSearch('sem-deny', { query: 'pnpm' }))
  assert.ok(found.ok && found.hits.some((h) => h.id === m.id), 'search-only 仍应能被工具查到')
  svc.repo.updateMemory(m.id, { injectPolicy: 'never' }, { action: 'update', actor: 'user' })
  await attachAuto(svc, 'sem-never')
  assert.equal(svc.recallAuto({ sessionId: 'sem-never', query: 'pnpm 管理 依赖' }), null, 'never 不应自动注入')
})

test('P0-02 自动召回执行 procedural / reflective 的注入策略', async () => {
  const { svc } = createSvc(null)
  const proc = svc.createProcedure({ spaceId: 'profile', sessionId: 's-proc-seed', proc: { name: '发布桌面版', whenToUse: '发布桌面版或打 tag 之前', steps: ['构建', '冒烟', '发布'] }, status: 'active' })
  await attachAuto(svc, 'proc-allow')
  assert.ok(svc.recallAuto({ sessionId: 'proc-allow', query: '发布桌面版流程' })?.ids.includes(proc.id), '基线应能召回流程提纲')
  svc.repo.updateMemory(proc.id, { injectPolicy: 'search-only' }, { action: 'update', actor: 'user' })
  await attachAuto(svc, 'proc-deny')
  assert.ok(!(svc.recallAuto({ sessionId: 'proc-deny', query: '发布桌面版流程' })?.ids ?? []).includes(proc.id), 'search-only 流程不得自动注入')

  const reflSvc = createSvc(null).svc
  const refl = reflSvc.repo.insertMemory({ kind: 'reflective', spaceId: 'profile', title: '结论先行', body: '用户总是希望先给结论，再给细节', keywords: '结论 先行 细节', importance: 0.6, confidence: 0.9, status: 'active', injectPolicy: 'never' })
  assert.ok(refl)
  await attachAuto(reflSvc, 'refl-deny')
  assert.ok(!(reflSvc.recallAuto({ sessionId: 'refl-deny', query: '结论 先行 细节' })?.ids ?? []).includes(refl.id), 'never 反思不得自动注入')
})

test('P0-03 模型工具不能删除未 attach 空间的记忆', async () => {
  const { svc } = createSvc(null)
  await svc.handleCommand('admin', 'space-add project:a project')
  const m = await remember(svc, { text: '项目 A 使用 PostgreSQL 16', space: 'project:a', subject: 'project', attribute: 'database', value: 'postgres16' })
  await attachAuto(svc, 's-cross')
  svc.onSessionEvent(S('s-cross'), userEvent('忘掉那条项目数据库的记忆', 1))
  let res = JSON.parse(svc.toolForget('s-cross', { id: m.id }))
  assert.equal(res.ok, false)
  assert.match(res.error, /DENIED/)
  assert.ok(svc.repo.getMemory(m.id), '越空间拒绝后记忆必须仍在')
  const attached = await svc.handleCommand('s-cross', 'attach project:a')
  assert.equal(attached.kind, 'success', attached.text)
  res = JSON.parse(svc.toolForget('s-cross', { id: m.id }))
  assert.equal(res.ok, true, res.error)
  assert.equal(svc.repo.getMemory(m.id), null)
})

test('P0-04 ephemeral 持久化并覆盖工具、命令、working 与自动召回', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-v2-ep-'))
  const dbPath = path.join(dir, 'memory.db')
  try {
    const first = createSvc({ dbPath })
    const m = await remember(first.svc, { text: '用户偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
    await attachAuto(first.svc, 's-ep')
    first.svc.markEphemeral('s-ep', true)
    assert.equal(first.svc.policy.getPolicy('s-ep').ephemeral, true)
    first.svc.db.close()

    const second = createSvc({ dbPath })
    assert.equal(second.svc.isEphemeral('s-ep'), true, '重开 DB 后 ephemeral 仍应生效')
    assert.equal(second.svc.recallAuto({ sessionId: 's-ep', query: 'pnpm 管理 依赖' }), null)
    second.svc.rt('s-ep').lastUserText = '记住我喜欢茶，忘掉 pnpm'
    assert.equal(JSON.parse(await second.svc.toolRemember('s-ep', { text: '用户喜欢茶' })).ok, false)
    assert.equal(JSON.parse(second.svc.toolForget('s-ep', { id: m.id })).ok, false)
    assert.equal((await second.svc.handleRememberCommand('s-ep', '用户喜欢茶')).kind, 'error')
    assert.equal((await second.svc.handleCommand('s-ep', 'auto')).kind, 'error')
    assert.equal(JSON.parse(second.svc.toolWorkingGet('s-ep')).ok, false)
    assert.ok(second.svc.repo.getMemory(m.id), 'ephemeral 拒绝不得删除记忆')
    second.svc.markEphemeral('s-ep', false)
    assert.ok(second.svc.recallAuto({ sessionId: 's-ep', query: 'pnpm 管理 依赖' })?.ids.includes(m.id), '关闭 ephemeral 后应恢复')
    second.svc.db.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('P0-05 v1 数据库迁移到最新版本：备份、保留数据、回填 claim_key、重复打开不重复迁移', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-v2-mig-'))
  const dbPath = path.join(dir, 'memory.db')
  try {
    const schema = fs.readFileSync(SCHEMA_PATH, 'utf8')
    const oldSchema = schema
      .replace(/^  ephemeral\s+INTEGER NOT NULL DEFAULT 0,\r?\n/m, '')
      .replace(/,\r?\n  claim_key\s+TEXT,\r?\n  origin\s+TEXT NOT NULL DEFAULT 'legacy',\r?\n  last_confirmed_at\s+INTEGER\r?\n\);/m, '\n);')
      .replace(/^CREATE INDEX IF NOT EXISTS idx_memories_claim[^\n]*\r?\n/m, '')
    assert.notEqual(oldSchema, schema, '测试应使用旧 DDL')
    assert.ok(!oldSchema.includes('claim_key'), '旧 DDL 不应含 claim 列')
    const raw = new DatabaseSync(dbPath)
    raw.exec(oldSchema)
    raw.exec('PRAGMA user_version = 1')
    raw.prepare("INSERT INTO spaces(id, name, kind, description, created_at) VALUES ('profile', 'profile', 'profile', '', 1)").run()
    raw.prepare("INSERT INTO session_policy(session_id, read_mode, write_mode, read_spaces_json, write_space, source, updated_at) VALUES ('legacy', 'off', 'off', '[]', NULL, 'user', 1)").run()
    raw.prepare("INSERT INTO memories(id, kind, space_id, title, body, payload_json, importance, confidence, status, inject_policy, created_at, updated_at, use_count) VALUES ('legacy-sem', 'semantic', 'profile', '旧偏好', '旧偏好 pnpm', '{\"subject\":\"User\",\"attribute\":\"Package_Manager\",\"value\":\"pnpm\"}', 0.6, 0.8, 'active', 'on-hit', 1, 1, 0)").run()
    raw.close()

    const db = openDatabase(dbPath)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION)
    assert.ok(db.prepare('PRAGMA table_info(session_policy)').all().some((c) => c.name === 'ephemeral'))
    assert.equal(db.prepare("SELECT ephemeral FROM session_policy WHERE session_id = 'legacy'").get().ephemeral, 0)
    assert.equal(db.prepare("SELECT count(*) AS c FROM spaces WHERE id = 'profile'").get().c, 1)
    const memCols = db.prepare('PRAGMA table_info(memories)').all().map((c) => c.name)
    for (const col of ['claim_key', 'origin', 'last_confirmed_at']) assert.ok(memCols.includes(col), '缺少迁移列 ' + col)
    const legacy = db.prepare("SELECT claim_key, origin, last_confirmed_at FROM memories WHERE id = 'legacy-sem'").get()
    assert.equal(legacy.claim_key, 'user|package_manager')
    assert.equal(legacy.origin, 'legacy')
    assert.equal(legacy.last_confirmed_at, null)
    const backupTag = '.pre-v' + SCHEMA_VERSION + '-from-v1-'
    const backups = fs.readdirSync(dir).filter((name) => name.includes(backupTag) && name.endsWith('.bak'))
    assert.equal(backups.length, 1, '迁移前应留下备份')
    db.close()

    const again = openDatabase(dbPath)
    assert.equal(again.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION)
    assert.equal(fs.readdirSync(dir).filter((name) => name.includes(backupTag) && name.endsWith('.bak')).length, 1, '已迁移数据库不应重复备份/迁移')
    again.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('P0-06 写入中途失败时记忆、来源和审计一起回滚', async () => {
  const { svc, db } = createSvc(null)
  const original = svc.repo.addSource
  svc.repo.addSource = () => { throw new Error('injected source failure') }
  await assert.rejects(() => svc.rememberExplicit('s-tx', '故障时不能留下半条记忆', { space: 'profile', subject: 'user', attribute: 'robustness', value: 'atomic' }))
  svc.repo.addSource = original
  assert.equal(svc.repo.list({ kind: 'semantic' }).length, 0)
  assert.equal(Number(db.prepare("SELECT count(*) AS c FROM memory_events WHERE action = 'create'").get().c), 0)
  assert.equal(Number(db.prepare('SELECT count(*) AS c FROM memory_sources').get().c), 0)
  const ok = await remember(svc, { text: '正常写入仍应成功', subject: 'user', attribute: 'case', value: 'ok' })
  assert.ok(ok && Number(db.prepare('SELECT count(*) AS c FROM memory_sources WHERE memory_id = ?').get(ok.id).c) > 0)
})

test('P0-07 嵌套事务能回滚内层并提交外层', async () => {
  const { db } = createSvc(null)
  const result = tx(db, () => {
    let innerFailed = false
    try {
      tx(db, () => {
        db.prepare("INSERT INTO spaces(id, name, kind, description, created_at) VALUES ('nested', 'nested', 'other', '', 1)").run()
        throw new Error('rollback inner')
      })
    } catch { innerFailed = true }
    assert.equal(innerFailed, true)
    db.prepare("INSERT INTO spaces(id, name, kind, description, created_at) VALUES ('outer', 'outer', 'other', '', 1)").run()
    return 'committed'
  })
  assert.equal(result, 'committed')
  assert.equal(db.prepare("SELECT count(*) AS c FROM spaces WHERE id = 'nested'").get().c, 0)
  assert.equal(db.prepare("SELECT count(*) AS c FROM spaces WHERE id = 'outer'").get().c, 1)
})


test('P0-08 pinned 程序/反思进入自动召回，pinned semantic 计入类型限额', async () => {
  const { svc } = createSvc(null, { semanticTopK: 2, proceduralTopK: 1, reflectiveTopK: 1 })
  const proc = svc.createProcedure({ spaceId: 'profile', sessionId: 's-proc-pin', proc: { name: '发布桌面版', whenToUse: '发布桌面版流程', steps: ['构建', '发布'] }, status: 'active' })
  assert.equal(svc.pinMemory(proc.id, true).ok, true)
  const unrelatedProc = svc.createProcedure({ spaceId: 'profile', sessionId: 's-proc-unrelated', proc: { name: '清理缓存', whenToUse: '清理缓存流程', steps: ['清理'] }, status: 'active' })
  const refl = svc.repo.insertMemory({ kind: 'reflective', spaceId: 'profile', title: '结论先行', body: '用户偏好结论先行', keywords: '结论 先行', status: 'active', confidence: 0.9, injectPolicy: 'pinned' })
  for (const [i, value] of ['pnpm', 'npm', 'yarn'].entries()) {
    const m = await remember(svc, { text: `包管理器偏好候选 ${value} 管理依赖`, subject: 'user', attribute: `pkg_${i}`, value })
    svc.pinMemory(m.id, true)
  }
  await attachAuto(svc, 's-pin')
  const r = svc.recallAuto({ sessionId: 's-pin', query: '今天天气如何' })
  assert.ok(r)
  assert.ok(r.ids.includes(proc.id), 'pinned procedure 应自动带出提纲')
  assert.ok(r.ids.includes(refl.id), 'pinned reflection 应自动带出')
  assert.ok(!r.ids.includes(unrelatedProc.id), '未 pin 且未命中的程序不应出现')
  assert.equal(r.items.filter((i) => i.kind === 'semantic').length, 2, 'pinned semantic 也受 semanticTopK 限制')
  assert.equal(r.items.filter((i) => i.kind === 'procedural').length, 1)
  assert.equal(r.items.filter((i) => i.kind === 'reflective').length, 1)
})

test('P0-09 pinned 占用 semanticTopK 后，on-hit 不再超额', async () => {
  const { svc } = createSvc(null, { semanticTopK: 2 })
  const pinned = await remember(svc, { text: '固定偏好：用户偏好 pnpm 管理依赖', subject: 'user', attribute: 'pkg_rule_pinned', value: 'pnpm' })
  svc.pinMemory(pinned.id, true)
  for (let i = 1; i <= 3; i++) await remember(svc, { text: `用户偏好用 pnpm 管理依赖，补充规则 ${i}`, subject: 'user', attribute: `pkg_rule_${i}`, value: `pnpm-${i}` })
  await attachAuto(svc, 's-cap')
  const r = svc.recallAuto({ sessionId: 's-cap', query: '用户偏好 pnpm 管理依赖' })
  assert.ok(r && r.ids.includes(pinned.id))
  assert.equal(r.items.filter((i) => i.kind === 'semantic').length, 2, '总 semantic 条数不得超过 semanticTopK')
})

test('P0-10 recallDeadlineMs 阻止低优先级候选，但保留已选 pinned', async () => {
  const { svc } = createSvc(null, { recallDeadlineMs: 300 })
  const pinned = await remember(svc, { text: '固定偏好：用户偏好 pnpm 管理依赖', subject: 'user', attribute: 'dl_pinned', value: 'pnpm' })
  const other = await remember(svc, { text: '用户偏好用 pnpm 管理依赖，补充说明', subject: 'user', attribute: 'dl_other', value: 'pnpm' })
  svc.pinMemory(pinned.id, true)
  await attachAuto(svc, 's-deadline')
  let ticks = 0
  const base = svc.now() + 86400000
  svc.now = () => base + (ticks++) * 400
  const r = svc.recallAuto({ sessionId: 's-deadline', query: 'pnpm 管理依赖' })
  assert.ok(r, 'pinned 仍应在时限到达前被保留')
  assert.equal(r.deadlineHit, true)
  assert.ok(r.ids.includes(pinned.id))
  assert.ok(!r.ids.includes(other.id), '超时后不再添加 on-hit 候选')
  assert.ok(svc.memoryEvents().some((e) => e.action === 'recall-timeout' && e.sessionId === 's-deadline'), '超时应留下不含查询正文的审计事件')
})

test('P0-11 查询只取当前真实用户输入，不带旧记忆/历史', async () => {
  const memory = { role: 'user', source: { kind: 'dsh-selective-memory' }, content: [{ type: 'text', text: 'pnpm 旧记忆' }] }
  const previous = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '之前的问题' }] }
  const current = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '现在的问题' }] }
  assert.equal(latestUserPrompt([memory, previous, current], 'fallback'), '现在的问题')
  assert.equal(latestUserPrompt([memory], 'fallback'), 'fallback')
  const foreign = { role: 'user', source: { kind: 'other-plugin' }, content: [{ type: 'text', text: '其他插件的上下文' }] }
  assert.equal(latestUserPrompt([foreign], 'fallback'), 'fallback')
})


test('P0-12 完整性报告发现无来源与缺失扩展，并在启动时告警', async () => {
  const { svc, db } = createSvc(null)
  await remember(svc, { text: '完整性基线：用户偏好 pnpm 管理依赖', subject: 'user', attribute: 'integrity_base', value: 'pnpm' })
  let report = svc.integrityReport()
  assert.equal(report.ok, true, JSON.stringify(report))
  const orphan = svc.repo.insertMemory({ kind: 'semantic', spaceId: 'profile', title: '无来源记忆', body: '没有来源的孤儿记忆', status: 'active', injectPolicy: 'on-hit' })
  assert.ok(orphan)
  svc.repo.insertMemory({ kind: 'episodic', spaceId: 'profile', title: '缺扩展', body: '没有 episodes 扩展行', status: 'candidate', injectPolicy: 'search-only' })
  report = svc.integrityReport()
  assert.equal(report.ok, false)
  assert.equal(report.orphans, 2)
  assert.equal(report.missingByKind.episodic, 1)
  const warnings = []
  new SelectiveMemoryService({ db, config: {}, llm: null, logger: { warn: (...args) => warnings.push(args.join(' ')) } })
  assert.ok(warnings.some((w) => w.includes('integrity check found issues')), '启动服务时应告警')
})

test('P0-13 无有效来源的写入/导入被拒绝并回滚', async () => {
  const { svc } = createSvc(null)
  assert.throws(() => svc.createProcedure({ spaceId: 'profile', proc: { name: '无来源流程', whenToUse: '测试', steps: ['一步'] }, status: 'candidate' }), /memory source requires/)
  assert.equal(svc.repo.list({ kind: 'procedural' }).length, 0)
  assert.equal(Number(svc.db.prepare('SELECT count(*) AS c FROM procedures').get().c), 0)
  const seeded = await remember(svc, { text: '用于来源校验的记忆', subject: 'user', attribute: 'provenance_case', value: 'valid' })
  assert.throws(() => svc.repo.addSource(seeded.id, { sessionId: '', messageIds: [], quote: '只有文字没有会话或消息' }), /memory source requires/)
  const data = svc.exportData()
  data.sources = []
  const { svc: target } = createSvc(null)
  assert.throws(() => target.importData(data), /no provenance source/)
  assert.equal(target.repo.list({}).length, 0, '导入失败必须整体回滚')
})

if (process.argv[1] && process.argv[1].endsWith('v2.test.mjs')) { await run('V2-P0'); }
