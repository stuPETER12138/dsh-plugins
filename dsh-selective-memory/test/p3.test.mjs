import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, run } from './runner.mjs'
import { createSvc, S } from './helpers.mjs'

function addLessons(svc, n, lesson = '用户偏好先给结论，再给细节') {
  const ids = []
  for (let i = 0; i < n; i++) {
    const ep = svc.createEpisode({ spaceId: 'profile', sessionId: 'refl-s' + i, ep: { title: '一次技术讨论', summary: '讨论方案时用户总是先问结论', outcome: 'success', decisions: [], artifacts: [], keywords: '结论 细节 偏好', lesson }, steps: [], status: 'active' })
    ids.push(ep.id)
  }
  return ids
}

async function setupReflection(n = 2) {
  const { svc } = createSvc(null)
  const epIds = addLessons(svc, n)
  const summary = svc.consolidate(['profile'])
  return { svc, epIds, summary }
}

test('E-04 Reflective 起草门槛：2 个不同 episode 支持 → 1 条 draft（不注入）；1 个 → 0', async () => {
  const a = await setupReflection(2)
  assert.equal(a.summary.reflectionsCreated, 1)
  const refls = a.svc.repo.list({ kind: 'reflective' })
  assert.equal(refls.length, 1)
  assert.equal(refls[0].status, 'draft')
  assert.equal(refls[0].body, '用户偏好先给结论,再给细节')
  const row = a.svc.db.prepare('SELECT * FROM reflections WHERE memory_id = ?').get(refls[0].id)
  assert.equal(row.support_count, 2)
  assert.deepEqual(JSON.parse(row.evidence_json).sort(), a.epIds.slice().sort())
  await a.svc.handleCommand('s-e04', 'attach profile')
  await a.svc.handleCommand('s-e04', 'auto')
  const r = a.svc.recallAuto({ sessionId: 's-e04', query: '用户偏好 结论 细节' })
  assert.ok(!(r?.ids ?? []).includes(refls[0].id), 'draft 不应注入')
  const b = await setupReflection(1)
  assert.equal(b.summary.reflectionsCreated, 0)
  assert.equal(b.svc.repo.list({ kind: 'reflective' }).length, 0)
})

test('E-05 Reflective 批准后注入：approve → active 才可注入（1–2 条，conf≥0.7）', async () => {
  const { svc } = await setupReflection(2)
  const refl = svc.repo.list({ kind: 'reflective' })[0]
  await svc.handleCommand('s-e05', 'attach profile')
  await svc.handleCommand('s-e05', 'auto')
  const before = svc.recallAuto({ sessionId: 's-e05', query: '用户偏好 结论 细节' })
  assert.ok(!(before?.ids ?? []).includes(refl.id))
  const ap = svc.approveMemory(refl.id)
  assert.equal(ap.ok, true, ap.text)
  assert.equal(svc.repo.getMemory(refl.id).status, 'active')
  const r = svc.recallAuto({ sessionId: 's-e05', query: '用户偏好 结论 细节' })
  assert.ok(r && r.ids.includes(refl.id), JSON.stringify(r && r.text))
  assert.match(r.text, /\[reflection id=/)
  assert.ok(r.items.filter((i) => i.kind === 'reflective').length <= svc.cfg.reflectiveTopK)
})

test('E-06 Reflective 反证：challenge → disputed / confidence 降，不再注入', async () => {
  const { svc } = await setupReflection(2)
  const refl = svc.repo.list({ kind: 'reflective' })[0]
  svc.approveMemory(refl.id)
  await svc.handleCommand('s-e06', 'attach profile')
  await svc.handleCommand('s-e06', 'auto')
  const before = svc.repo.getMemory(refl.id)
  const res = svc.challengeReflection(refl.id, '最近一次用户要先看细节')
  assert.equal(res.ok, true, res.text)
  const after = svc.repo.getMemory(refl.id)
  assert.equal(after.status, 'disputed')
  assert.ok(after.confidence < before.confidence, `conf ${before.confidence} -> ${after.confidence}`)
  await svc.handleCommand('s-e06', 'status') // clears per-session injection dedupe
  const r = svc.recallAuto({ sessionId: 's-e06', query: '用户偏好 结论 细节' })
  assert.ok(!(r?.ids ?? []).includes(refl.id), 'disputed 不应注入')
})

test('E-09 反思不套娃：evidence 全指向 episodic；重复 consolidate 幂等', async () => {
  const { svc, epIds } = await setupReflection(2)
  const refl = svc.repo.list({ kind: 'reflective' })[0]
  const row = svc.db.prepare('SELECT evidence_json FROM reflections WHERE memory_id = ?').get(refl.id)
  const evidence = JSON.parse(row.evidence_json)
  for (const id of evidence) {
    const m = svc.repo.getMemory(id)
    assert.ok(m && m.kind === 'episodic', `evidence ${id} must be episodic`)
  }
  assert.deepEqual(evidence.slice().sort(), epIds.slice().sort())
  const again = svc.consolidate(['profile'])
  assert.equal(again.reflectionsCreated, 0)
  assert.equal(svc.repo.list({ kind: 'reflective' }).length, 1)
})

test('P3-SKILL Procedural → SKILL.md 候选导出（不自动生效）', async () => {
  const { svc } = createSvc(null)
  const proc = svc.createProcedure({ spaceId: 'profile', sessionId: 's-p3-skill', proc: { name: '发布 desktop 版', whenToUse: '发布 release 前', preconditions: '工作区干净', steps: ['pnpm build', 'pnpm smoke', 'git tag'], pitfalls: '不要先 push', keywords: '发布 release' }, status: 'active', actor: 'user' })
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-skill-'))
  try {
    const res = svc.exportProcedureSkill(proc.id, { write: true, dataDir: tmp })
    assert.equal(res.ok, true, res.text)
    assert.ok(res.path && fs.existsSync(res.path), '应写出候选文件')
    const md = fs.readFileSync(res.path, 'utf8')
    assert.match(md, /^---/)
    assert.match(md, /## Steps/)
    assert.match(md, /pnpm build/)
    assert.match(md, /Candidate generated from selective-memory/)
    assert.ok(svc.memoryEvents().some((e) => e.action === 'export-skill' && e.memoryId === proc.id))
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
  }
})

if (process.argv[1] && process.argv[1].endsWith('p3.test.mjs')) { await run('P3'); }
