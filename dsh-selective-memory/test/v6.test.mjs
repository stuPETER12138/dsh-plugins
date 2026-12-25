import assert from 'node:assert/strict'
import { test, run } from './runner.mjs'
import { createSvc, seedMemory } from './helpers.mjs'

function addEpisode(svc, session, outcome = 'success', steps = ['pnpm build', 'pnpm smoke'], lesson = '') {
  return svc.createEpisode({
    spaceId: 'profile', sessionId: session, status: 'active',
    ep: { title: '发布桌面版', summary: '发布任务完成', outcome, decisions: [], artifacts: [], keywords: '发布 pnpm', lesson },
    steps,
  })
}

test('V6-01 程序巩固按当前成功证据计数，重复运行幂等；已拒绝候选不阻塞新候选', async () => {
  const { svc } = createSvc(null)
  addEpisode(svc, 'v6-p1', 'success', ['bash run 123456', 'pnpm smoke'])
  addEpisode(svc, 'v6-p2', 'success', ['bash run 654321', 'pnpm smoke'])
  addEpisode(svc, 'v6-p3', 'success', ['bash run 999999', 'pnpm smoke'])
  let summary = svc.consolidate(['profile'])
  assert.equal(summary.proceduresCreated, 1)
  let proc = svc.repo.list({ kind: 'procedural', status: 'candidate' })[0]
  assert.ok(proc)
  let row = svc.db.prepare('SELECT success_count, failure_count, last_verified_at FROM procedures WHERE memory_id = ?').get(proc.id)
  assert.equal(row.success_count, 3)
  assert.equal(row.failure_count, 0)
  assert.ok(Number.isFinite(row.last_verified_at))
  assert.match(proc.body, /123456/, '流程正文保留首条原始步骤')
  summary = svc.consolidate(['profile'])
  assert.equal(summary.proceduresCreated, 0)
  row = svc.db.prepare('SELECT success_count, failure_count FROM procedures WHERE memory_id = ?').get(proc.id)
  assert.equal(row.success_count, 3, '重复巩固不应累加成功证据')
  assert.equal(svc.repo.list({ kind: 'procedural', status: 'candidate' }).length, 1)
  assert.equal(svc.rejectMemory(proc.id).ok, true)
  addEpisode(svc, 'v6-p4', 'success', ['bash run 111111', 'pnpm smoke'])
  summary = svc.consolidate(['profile'])
  assert.equal(summary.proceduresCreated, 1)
  assert.equal(svc.repo.list({ kind: 'procedural', status: 'candidate' }).length, 1)
  assert.equal(svc.repo.list({ kind: 'procedural', status: 'rejected' }).length, 1)
})

test('V6-02 失败反例阻止新程序晋升，但会更新已有候选的失败计数', async () => {
  const a = createSvc(null)
  addEpisode(a.svc, 'v6-f1'); addEpisode(a.svc, 'v6-f2'); addEpisode(a.svc, 'v6-f3')
  addEpisode(a.svc, 'v6-f4', 'failure')
  const s1 = a.svc.consolidate(['profile'])
  assert.equal(s1.proceduresCreated, 0)
  assert.equal(a.svc.repo.list({ kind: 'procedural' }).length, 0)

  const b = createSvc(null)
  addEpisode(b.svc, 'v6-g1'); addEpisode(b.svc, 'v6-g2'); addEpisode(b.svc, 'v6-g3')
  assert.equal(b.svc.consolidate(['profile']).proceduresCreated, 1)
  const proc = b.svc.repo.list({ kind: 'procedural', status: 'candidate' })[0]
  addEpisode(b.svc, 'v6-g4', 'failure')
  const s2 = b.svc.consolidate(['profile'])
  assert.equal(s2.proceduresCreated, 0)
  const row = b.svc.db.prepare('SELECT success_count, failure_count FROM procedures WHERE memory_id = ?').get(proc.id)
  assert.equal(row.success_count, 3)
  assert.equal(row.failure_count, 1)
})

test('V6-03 反思按独立 session 计算支持，重复巩固幂等；删除证据把 active 降回 draft', async () => {
  const { svc } = createSvc(null)
  const lesson = '用户偏好先给结论，再给细节'
  const e1 = addEpisode(svc, 'v6-r1', 'success', [], lesson)
  const e2 = addEpisode(svc, 'v6-r2', 'success', [], lesson)
  let summary = svc.consolidate(['profile'])
  assert.equal(summary.reflectionsCreated, 1)
  let refl = svc.repo.list({ kind: 'reflective' })[0]
  assert.equal(refl.status, 'draft')
  let ext = svc.db.prepare('SELECT support_count, evidence_json FROM reflections WHERE memory_id = ?').get(refl.id)
  assert.equal(ext.support_count, 2)
  assert.deepEqual(JSON.parse(ext.evidence_json).sort(), [e1.id, e2.id].sort())
  assert.equal(svc.approveMemory(refl.id).ok, true)
  summary = svc.consolidate(['profile'])
  assert.equal(summary.reflectionsCreated, 0)
  ext = svc.db.prepare('SELECT support_count FROM reflections WHERE memory_id = ?').get(refl.id)
  assert.equal(ext.support_count, 2, '重复巩固不应累加支持数')
  assert.equal(svc.forgetMemory(e1.id, { actor: 'user' }).ok, true)
  summary = svc.consolidate(['profile'])
  assert.equal(summary.reflectionsCreated, 0)
  assert.equal(svc.repo.getMemory(refl.id).status, 'draft', '证据减少后 active 反思应降级待复核')
  ext = svc.db.prepare('SELECT support_count, evidence_json FROM reflections WHERE memory_id = ?').get(refl.id)
  assert.equal(ext.support_count, 1)
  assert.deepEqual(JSON.parse(ext.evidence_json), [e2.id])
})

test('V6-04 同一 session 的重复 lesson 不算独立证据；被拒反思不阻塞新草稿', async () => {
  const a = createSvc(null)
  const lesson = '同一会话重复经验不应算独立证据'
  addEpisode(a.svc, 'v6-same', 'success', [], lesson)
  addEpisode(a.svc, 'v6-same', 'success', [], lesson)
  assert.equal(a.svc.consolidate(['profile']).reflectionsCreated, 0)
  assert.equal(a.svc.repo.list({ kind: 'reflective' }).length, 0)

  const b = createSvc(null)
  const lesson2 = '跨会话重复教训应起草反思'
  addEpisode(b.svc, 'v6-d1', 'success', [], lesson2)
  addEpisode(b.svc, 'v6-d2', 'success', [], lesson2)
  assert.equal(b.svc.consolidate(['profile']).reflectionsCreated, 1)
  const first = b.svc.repo.list({ kind: 'reflective' })[0]
  assert.equal(b.svc.rejectMemory(first.id).ok, true)
  const again = b.svc.consolidate(['profile'])
  assert.equal(again.reflectionsCreated, 1, '已拒绝的旧版本不应阻塞新草稿')
  assert.equal(b.svc.repo.list({ kind: 'reflective', status: 'draft' }).length, 1)
  assert.equal(b.svc.repo.list({ kind: 'reflective', status: 'rejected' }).length, 1)
})


test('V6-05 与教训完全一致的用户确认 semantic 可作为独立反思证据；模型推断 semantic 不计入', async () => {
  const { svc } = createSvc(null)
  const lesson = '用户偏好先给结论，再给细节'
  const ep = addEpisode(svc, 'v6-sem-ep', 'success', [], lesson)
  const sem = await seedMemory(svc, { text: lesson, subject: 'user', attribute: 'reflection_rule', value: 'conclusion_first' })
  assert.equal(sem.origin, 'user_explicit')
  const summary = svc.consolidate(['profile'])
  assert.equal(summary.reflectionsCreated, 1)
  const refl = svc.repo.list({ kind: 'reflective' })[0]
  const ext = svc.db.prepare('SELECT support_count, evidence_json FROM reflections WHERE memory_id = ?').get(refl.id)
  assert.equal(ext.support_count, 2)
  const evidence = JSON.parse(ext.evidence_json).sort()
  assert.deepEqual(evidence, [ep.id, sem.id].sort())

  const b = createSvc(null)
  addEpisode(b.svc, 'v6-sem-model-ep', 'success', [], lesson)
  const inferred = b.svc.repo.insertMemory({ kind: 'semantic', spaceId: 'profile', title: lesson, body: lesson, importance: 0.5, confidence: 0.9, status: 'active', injectPolicy: 'on-hit', origin: 'model_inferred' })
  b.svc.repo.addSource(inferred.id, { sessionId: 'v6-sem-model-ep', quote: lesson }, b.svc.now())
  assert.equal(b.svc.consolidate(['profile']).reflectionsCreated, 0, '模型推断 semantic 不能作为独立已核实证据')
})

if (process.argv[1] && process.argv[1].endsWith('v6.test.mjs')) { await run('V6'); }
