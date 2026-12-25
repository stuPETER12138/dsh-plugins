import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, run } from './runner.mjs'
import { createSvc, S, sendTurn, seedMemory, seedFolder, DEFAULT_LLM, userEvent, assistantEvent } from './helpers.mjs'

const DAY = 86400000

async function enableWriteAutoOffRead(svc, sessionId, space = 'profile') {
  await svc.handleCommand(sessionId, `attach ${space}`)
  await svc.handleCommand(sessionId, `write-space ${space}`)
  const r = svc.policy.updatePolicy(sessionId, { readMode: 'off', writeMode: 'auto' }, 'user', svc.now())
  assert.equal(r.ok, true, r.error)
}

test('A-07 ephemeral 会话：即使 write auto 也不抽取、不写 working、不调 LLM', async () => {
  const { svc, calls } = createSvc(DEFAULT_LLM)
  svc.noteSelection('s-a07', { provider: 'p', model: 'm' })
  await svc.handleCommand('s-a07', 'attach profile')
  await svc.handleCommand('s-a07', 'write-space profile')
  await svc.handleCommand('s-a07', 'write auto')
  await svc.handleCommand('s-a07', 'auto')
  svc.markEphemeral('s-a07', true)
  await sendTurn(svc, S('s-a07'), 1, '以后都用 pnpm，别用 npm', '好的')
  assert.equal(calls(), 0)
  assert.equal(svc.repo.list({}).length, 0)
  assert.equal(svc.working.get('s-a07'), null)
  assert.equal(svc.recallAuto({ sessionId: 's-a07', query: 'pnpm' }), null)
})

test('A-08 工作区预设：新会话继承 source=workspace 的 write=candidates + write_space', async () => {
  const { svc } = createSvc(null)
  await svc.handleCommand('admin', 'space-add project:x project', { cwd: null })
  const set = svc.policy.setWorkspacePolicy('D:/Work/W', { readMode: 'off', writeMode: 'candidates', readSpaces: [], writeSpace: 'project:x' }, svc.now())
  assert.equal(set.ok, true, set.error)
  const p = svc.policy.ensurePolicy('s-a08', 'D:/Work/W', svc.now())
  assert.equal(p.source, 'workspace')
  assert.equal(p.readMode, 'off')
  assert.equal(p.writeMode, 'candidates')
  assert.equal(p.writeSpace, 'project:x')
  assert.equal(svc.recallAuto({ sessionId: 's-a08', query: 'pnpm' }), null)
  const t = JSON.parse(svc.toolSearch('s-a08', { query: 'pnpm' }))
  assert.equal(t.ok, false)
})

test('A-09 写入配额：maxWritesPerSession=2，5 个候选只入库 2 条并记 reject', async () => {
  const quotes = ['以后都用 pnpm 别用 npm', '我的编辑器是 VSCode', '我用 Windows', '我喝美式', '我住在杭州']
  const llm = async () => JSON.stringify({
    semantic: quotes.map((q, i) => ({ title: '事实' + i, content: '用户说：' + q, subject: 'user', attribute: 'a' + i, value: 'v' + i, quote: q, confidence: 0.9, importance: 0.5, keywords: [] })),
    episodic: null, procedural: [], working: null,
  })
  const { svc } = createSvc(llm, { maxWritesPerSession: 2 })
  svc.noteSelection('s-a09', { provider: 'p', model: 'm' })
  await enableWriteAutoOffRead(svc, 's-a09')
  await sendTurn(svc, S('s-a09'), 1, quotes.join('。'), '好的')
  assert.equal(svc.repo.list({ kind: 'semantic' }).length, 2)
  assert.ok(svc.memoryEvents().some((e) => e.action === 'reject' && e.detail?.reason === 'quota'))
})

test('B-06 attach / detach：detach 后不再注入；重新 attach + auto 恢复', async () => {
  const { svc } = createSvc(null)
  const m = await seedMemory(svc, { text: '我偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
  await svc.handleCommand('s-b06', 'attach profile')
  await svc.handleCommand('s-b06', 'auto')
  const r1 = svc.recallAuto({ sessionId: 's-b06', query: 'pnpm 依赖管理' })
  assert.ok(r1 && r1.ids.includes(m.id))
  const det = await svc.handleCommand('s-b06', 'detach profile')
  assert.equal(det.kind, 'success', det.text)
  assert.equal(svc.policy.getPolicy('s-b06').readMode, 'off')
  assert.equal(svc.recallAuto({ sessionId: 's-b06', query: 'pnpm 依赖管理' }), null)
  assert.equal((await svc.handleCommand('s-b06', 'attach profile')).kind, 'success')
  assert.equal(svc.recallAuto({ sessionId: 's-b06', query: 'pnpm 依赖管理' }), null, '重新 attach 只是 on-demand')
  assert.equal((await svc.handleCommand('s-b06', 'auto')).kind, 'success')
  const r2 = svc.recallAuto({ sessionId: 's-b06', query: 'pnpm 依赖管理' })
  assert.ok(r2 && r2.ids.includes(m.id), '重新 auto 后应恢复注入')
})

test('B-09 memory_remember 需用户明确要求；用户说「记住…」才可写', async () => {
  const { svc } = createSvc(null)
  const s = S('s-b09')
  await svc.handleCommand('s-b09', 'write-space profile')
  svc.onSessionEvent(s, userEvent('今天天气不错', 1))
  const denied = JSON.parse(await svc.toolRemember('s-b09', { text: '用户喜欢猫' }))
  assert.equal(denied.ok, false)
  assert.match(denied.error, /DENIED/)
  assert.equal(svc.repo.list({}).length, 0)
  svc.onSessionEvent(s, userEvent('记住我偏好 pnpm', 2))
  const allowed = JSON.parse(await svc.toolRemember('s-b09', { text: '我偏好 pnpm' }))
  assert.equal(allowed.ok, true, JSON.stringify(allowed))
  assert.equal(svc.repo.list({ kind: 'semantic' }).length, 1)
})

test('C-01 精确去重：同一证据重复 → 1 行、1 个 source、confidence 不涨', async () => {
  const { svc } = createSvc(DEFAULT_LLM)
  svc.noteSelection('s-c01', { provider: 'p', model: 'm' })
  await enableWriteAutoOffRead(svc, 's-c01')
  const s = S('s-c01')
  await sendTurn(svc, s, 1, '以后都用 pnpm，别用 npm', '好的')
  const before = svc.repo.list({ kind: 'semantic' })[0]
  await sendTurn(svc, s, 2, '以后都用 pnpm，别用 npm', '好的')
  const sem = svc.repo.list({ kind: 'semantic' })
  assert.equal(sem.length, 1)
  assert.equal(svc.repo.getSources(before.id).length, 1)
  assert.equal(sem[0].confidence, before.confidence, '同一原文重复不应被当成独立支持')
})

test('C-02 自动冲突：两条 disputed 不注入；用户选 npm → npm active、pnpm superseded', async () => {
  const llm = async () => JSON.stringify({
    semantic: [{ title: '包管理偏好', content: '用户偏好用 npm。', subject: 'user', attribute: 'package_manager', value: 'npm', quote: '以后用 npm 吧', confidence: 0.8, importance: 0.6, keywords: ['npm'] }],
    episodic: null, procedural: [], working: null,
  })
  const { svc } = createSvc(llm)
  const old = await seedMemory(svc, { text: '我偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
  svc.noteSelection('s-c02', { provider: 'p', model: 'm' })
  await enableWriteAutoOffRead(svc, 's-c02')
  await svc.handleCommand('s-c02', 'auto')
  await sendTurn(svc, S('s-c02'), 1, '以后用 npm 吧', '好的')
  let sem = svc.repo.list({ kind: 'semantic' })
  assert.equal(sem.length, 2)
  assert.ok(sem.every((m) => m.status === 'disputed'), JSON.stringify(sem.map((m) => m.status)))
  const npm = sem.find((m) => m.payload?.value === 'npm')
  const pnpm = sem.find((m) => m.payload?.value === 'pnpm')
  assert.equal(pnpm.id, old.id)
  const before = svc.recallAuto({ sessionId: 's-c02', query: '我用什么包管理器 npm' })
  const idsBefore = before?.ids ?? []
  assert.ok(!idsBefore.includes(npm.id) && !idsBefore.includes(pnpm.id), 'disputed 不应注入')
  const ap = svc.approveMemory(npm.id)
  assert.equal(ap.ok, true, ap.text)
  sem = svc.repo.list({ kind: 'semantic' })
  assert.equal(sem.find((m) => m.id === npm.id).status, 'active')
  assert.equal(sem.find((m) => m.id === pnpm.id).status, 'superseded')
  const after = svc.recallAuto({ sessionId: 's-c02', query: '我用什么包管理器 npm' })
  assert.ok(after && after.ids.includes(npm.id), '批准后 npm 应可注入')
  assert.ok(!after.ids.includes(pnpm.id))
})

test('C-03 用户改口：新 active supersedes 旧，旧 superseded', async () => {
  const { svc } = createSvc(null)
  const old = await seedMemory(svc, { text: '我偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
  const res = await svc.rememberExplicit('seed-c03', '以后用 npm', { space: 'profile', subject: 'user', attribute: 'package_manager', value: 'npm' })
  assert.equal(res.ok, true, res.text)
  const sem = svc.repo.list({ kind: 'semantic' })
  const npm = sem.find((m) => m.payload?.value === 'npm')
  const pnpm = sem.find((m) => m.id === old.id)
  assert.equal(npm.status, 'active')
  assert.equal(npm.supersedes, old.id)
  assert.equal(pnpm.status, 'superseded')
  const hits = svc.retrieveMemories({ spaceIds: ['profile'], kinds: ['semantic'], query: 'npm 包管理' })
  assert.ok(hits.some((h) => h.memory.id === npm.id))
  assert.ok(!hits.some((h) => h.memory.id === old.id))
})

test('C-08 候选过期：31 天 candidate 经 consolidate 归档', async () => {
  const { svc } = createSvc(DEFAULT_LLM)
  svc.noteSelection('s-c08', { provider: 'p', model: 'm' })
  await svc.handleCommand('s-c08', 'attach profile')
  await svc.handleCommand('s-c08', 'write-space profile')
  await svc.handleCommand('s-c08', 'write candidates')
  await svc.handleCommand('s-c08', 'off')
  await svc.handleCommand('s-c08', 'write candidates')
  await sendTurn(svc, S('s-c08'), 1, '以后都用 pnpm，别用 npm', '好的')
  assert.ok(svc.repo.list({ status: 'candidate' }).length >= 1)
  svc.db.prepare('UPDATE memories SET created_at = ?').run(svc.now() - 31 * DAY)
  const summary = svc.consolidate(['profile'])
  assert.ok(summary.expired >= 1, JSON.stringify(summary))
  assert.equal(svc.repo.list({ status: 'candidate' }).length, 0)
  const archived = svc.repo.list({}).filter((m) => m.status === 'archived' || m.status === 'rejected')
  assert.ok(archived.length >= 1)
})

test('C-09 不记猜测：只有助手说「可能喜欢摄影」、用户没确认 → 不产生 semantic', async () => {
  const llm = async () => JSON.stringify({
    semantic: [{ title: '摄影', content: '用户喜欢摄影。', quote: '用户可能喜欢摄影', confidence: 0.7, importance: 0.5, keywords: ['摄影'] }],
    episodic: null, procedural: [], working: null,
  })
  const { svc } = createSvc(llm)
  svc.noteSelection('s-c09', { provider: 'p', model: 'm' })
  await enableWriteAutoOffRead(svc, 's-c09')
  await sendTurn(svc, S('s-c09'), 1, '给我推荐个爱好', '用户可能喜欢摄影。')
  assert.equal(svc.repo.list({ kind: 'semantic' }).length, 0)
  assert.ok(svc.memoryEvents().some((e) => e.action === 'reject' && e.detail?.reason === 'quote-not-found'))
})

test('D-02 同会话去重：未更新不重复注入；updated_at 变化后可再注入', async () => {
  const { svc } = createSvc(null)
  const m = await seedMemory(svc, { text: '我偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
  await svc.handleCommand('s-d02', 'attach profile')
  await svc.handleCommand('s-d02', 'auto')
  const r1 = svc.recallAuto({ sessionId: 's-d02', query: 'pnpm 依赖管理' })
  assert.ok(r1 && r1.ids.includes(m.id))
  const r2 = svc.recallAuto({ sessionId: 's-d02', query: 'pnpm 依赖管理' })
  assert.equal(r2, null, '未更新应去重')
  svc.repo.updateMemory(m.id, { body: '我偏好用 pnpm 管理依赖（更新）' }, { action: 'update', now: svc.now() + 5000 })
  const r3 = svc.recallAuto({ sessionId: 's-d02', query: 'pnpm 依赖管理' })
  assert.ok(r3 && r3.ids.includes(m.id), '更新后可再注入')
})

test('D-03 compact 后重置去重：同一记忆可再次注入', async () => {
  const { svc } = createSvc(null)
  const m = await seedMemory(svc, { text: '我偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
  const s = S('s-d03')
  await svc.handleCommand('s-d03', 'attach profile')
  await svc.handleCommand('s-d03', 'auto')
  const r1 = svc.recallAuto({ sessionId: 's-d03', query: 'pnpm 依赖管理' })
  assert.ok(r1 && r1.ids.includes(m.id))
  assert.equal(svc.recallAuto({ sessionId: 's-d03', query: 'pnpm 依赖管理' }), null)
  svc.onSessionEvent(s, { type: 'compaction/start', data: { compactionId: 'cmp-1', turn: null }, seq: 9000 })
  const r2 = svc.recallAuto({ sessionId: 's-d03', query: 'pnpm 依赖管理' })
  assert.ok(r2 && r2.ids.includes(m.id), 'compact 后应重新注入')
})

test('D-05 过期：valid_until 过期不进入 v_active_memories，也不注入', async () => {
  const { svc } = createSvc(null)
  const m = await seedMemory(svc, { text: '我偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
  svc.repo.updateMemory(m.id, { validUntil: svc.now() - 1000 }, { action: 'update' })
  const row = svc.db.prepare('SELECT count(*) AS c FROM v_active_memories').get()
  assert.equal(Number(row.c), 0)
  await svc.handleCommand('s-d05', 'attach profile')
  await svc.handleCommand('s-d05', 'auto')
  assert.equal(svc.recallAuto({ sessionId: 's-d05', query: 'pnpm 依赖管理' }), null)
})

test('D-06 短查询：2 字「偏好」走 LIKE 回退命中', async () => {
  const { svc } = createSvc(null)
  const m = await seedMemory(svc, { text: '我偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
  await svc.handleCommand('s-d06', 'attach profile')
  await svc.handleCommand('s-d06', 'auto')
  const r = svc.recallAuto({ sessionId: 's-d06', query: '偏好' })
  assert.ok(r && r.ids.includes(m.id), JSON.stringify(r))
})

test('E-01 Episodic：auto 普通提问不注入 episode；episode_search 能查到摘要', async () => {
  const { svc } = createSvc(async () => JSON.stringify({ semantic: [], procedural: [], working: null, episodic: { title: '修复 CORS', summary: '修复 CORS 问题，最终把配置改到 nginx', outcome: 'success', decisions: ['改 nginx'], artifacts: [], lesson: '', keywords: ['CORS', 'nginx'] } }))
  svc.noteSelection('s-e01', { provider: 'p', model: 'm' })
  const s = S('s-e01')
  await svc.handleCommand('s-e01', 'attach profile')
  await svc.handleCommand('s-e01', 'write-space profile')
  await svc.handleCommand('s-e01', 'write auto')
  await svc.handleCommand('s-e01', 'auto')
  await sendTurn(svc, s, 1, '帮我修一下 CORS 问题，这个项目用 nginx', '已经改好 nginx 配置了', { steps: ['bash ls'] })
  const ep = svc.repo.list({ kind: 'episodic' })[0]
  assert.ok(ep, '应生成 episode')
  assert.equal(ep.status, 'active')
  const r = svc.recallAuto({ sessionId: 's-e01', query: 'CORS 怎么修的' })
  const ids = r?.ids ?? []
  assert.ok(!ids.includes(ep.id), 'episode 不应被 auto 注入')
  assert.ok(!(r?.text ?? '').includes('[episodic'))
  const j = JSON.parse(svc.toolEpisodeSearch('s-e01', { query: 'CORS' }))
  assert.equal(j.ok, true)
  assert.ok(j.hits.some((h) => h.id === ep.id), JSON.stringify(j.hits))
  const hit = j.hits.find((h) => h.id === ep.id)
  assert.equal(hit.sessionId, 's-e01')
  assert.ok(hit.summary.length > 0)
})

test('E-02 Procedural：任务命中才给提纲；procedure_get 返回全文；未命中不注入', async () => {
  const { svc } = createSvc(null)
  const proc = svc.createProcedure({ spaceId: 'profile', sessionId: 's-e02', proc: { name: '发布 desktop 版', whenToUse: '发布 release 或打 tag 前', preconditions: '工作区干净', steps: ['pnpm build', 'pnpm smoke', 'git tag', 'git push --tags'], pitfalls: '不要先 push', keywords: '发布 release tag' }, status: 'active', actor: 'user' })
  await svc.handleCommand('s-e02', 'attach profile')
  await svc.handleCommand('s-e02', 'auto')
  const r = svc.recallAuto({ sessionId: 's-e02', query: '今天要发布 release，怎么打 tag' })
  assert.ok(r && r.ids.includes(proc.id), JSON.stringify(r && r.text))
  assert.match(r.text, /\[procedure id=/)
  assert.match(r.text, /outline\]/)
  const j = JSON.parse(svc.toolProcedureGet('s-e02', { id: proc.id }))
  assert.equal(j.ok, true)
  assert.deepEqual(j.procedure.steps, ['pnpm build', 'pnpm smoke', 'git tag', 'git push --tags'])
  const r2 = svc.recallAuto({ sessionId: 's-e02', query: '今天午饭吃什么' })
  assert.ok(!r2 || !r2.ids.includes(proc.id), '未命中不应注入')
})

test('E-03 Procedural 推断：同一成功流程 3 个 episode → 1 条 candidate；2 个 → 0', async () => {
  const mk = (svc, n) => {
    for (let i = 0; i < n; i++) {
      svc.createEpisode({ spaceId: 'profile', sessionId: 'ep-s' + i, ep: { title: '发布', summary: '发布成功', outcome: 'success', decisions: [], artifacts: [], keywords: '发布 pnpm', lesson: '' }, steps: ['pnpm build', 'pnpm smoke'], status: 'active' })
    }
  }
  const a = createSvc(null)
  mk(a.svc, 3)
  const s3 = a.svc.consolidate(['profile'])
  assert.equal(s3.proceduresCreated, 1, JSON.stringify(s3))
  const procs = a.svc.repo.list({ kind: 'procedural' })
  assert.equal(procs.length, 1)
  assert.equal(procs[0].status, 'candidate')
  const b = createSvc(null)
  mk(b.svc, 2)
  const s2 = b.svc.consolidate(['profile'])
  assert.equal(s2.proceduresCreated, 0)
  assert.equal(b.svc.repo.list({ kind: 'procedural' }).length, 0)
})

test('F-02 导出 / 导入：含 kind/space/sources；重复导入幂等', async () => {
  const a = createSvc(null)
  await seedFolder(a.svc)
  await seedMemory(a.svc, { space: 'project:a', text: '项目 A 用 pnpm 管理依赖', subject: 'project', attribute: 'pkg', value: 'pnpm' })
  await seedMemory(a.svc, { space: 'profile', text: '个人偏好用 pnpm 管理依赖', subject: 'user', attribute: 'pkg', value: 'pnpm' })
  const data = a.svc.exportData()
  assert.equal(data.format, 'dsh-selective-memory/v1')
  assert.ok(data.memories.length >= 2)
  assert.ok(data.sources.length >= 2)
  assert.ok(data.memories.every((m) => m.kind && m.space_id))
  const b = createSvc(null)
  const imp1 = b.svc.importData(data)
  assert.equal(imp1.memories, data.memories.length)
  assert.ok(b.svc.repo.list({ spaceId: 'project:a' }).length >= 1)
  const count1 = b.svc.repo.list({}).length
  const src1 = Number(b.svc.db.prepare('SELECT count(*) AS c FROM memory_sources').get().c)
  const imp2 = b.svc.importData(data)
  assert.equal(imp2.memories, 0)
  assert.equal(imp2.skipped, data.memories.length)
  assert.equal(b.svc.repo.list({}).length, count1)
  assert.equal(Number(b.svc.db.prepare('SELECT count(*) AS c FROM memory_sources').get().c), src1)
})

test('F-03 持久化：重开同一 db 文件数据仍在', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-selmem-'))
  const dbPath = path.join(tmp, 'memory.db')
  try {
    const a = createSvc({ dbPath })
    await seedMemory(a.svc, { text: '我偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
    const id = a.svc.repo.list({ kind: 'semantic' })[0].id
    a.db.close()
    const b = createSvc({ dbPath })
    assert.equal(b.svc.repo.list({ kind: 'semantic' }).length, 1)
    assert.equal(b.svc.repo.getMemory(id).body, '我偏好用 pnpm 管理依赖')
    b.db.close()
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
  }
})

test('F-05 性能：1000 active、单 space，检索+打分 P95 < 150ms', async () => {
  const { svc } = createSvc(null)
  svc.db.exec('BEGIN IMMEDIATE')
  for (let i = 0; i < 1000; i++) {
    const m = svc.repo.insertMemory({ kind: 'semantic', spaceId: 'profile', title: '规则' + i, body: `pnpm 依赖 管理 规范 ${i}：团队统一使用 pnpm，禁止 npm，补充说明 ${i}`, keywords: 'pnpm 依赖 管理', importance: 0.5, confidence: 0.8, status: 'active', injectPolicy: 'on-hit', originSessionId: null, rowHash: null }, { actor: 'user', now: svc.now() })
    svc.repo.addSource(m.id, { sessionId: 'perf', quote: 'perf' }, svc.now())
  }
  svc.db.exec('COMMIT')
  const times = []
  for (let i = 0; i < 30; i++) {
    const t0 = performance.now()
    const hits = svc.retrieveMemories({ spaceIds: ['profile'], kinds: ['semantic'], query: 'pnpm 依赖 管理', limit: 20 })
    times.push(performance.now() - t0)
    assert.ok(hits.length > 0)
  }
  times.sort((a, b) => a - b)
  const p95 = times[Math.floor(times.length * 0.95) - 1]
  assert.ok(p95 < 150, `p95=${p95.toFixed(1)}ms`)
  console.log(`  (F-05 p95=${p95.toFixed(1)}ms, max=${times[times.length - 1].toFixed(1)}ms)`)
})

if (process.argv[1] && process.argv[1].endsWith('p2.test.mjs')) { await run('P2'); }
