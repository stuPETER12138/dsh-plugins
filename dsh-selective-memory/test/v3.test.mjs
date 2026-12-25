import assert from 'node:assert/strict'
import { test, run } from './runner.mjs'
import { createSvc, S, seedMemory, sendTurn, DEFAULT_LLM } from './helpers.mjs'

async function attachAuto(svc, sessionId) {
  const a = await svc.handleCommand(sessionId, 'attach profile')
  assert.equal(a.kind, 'success', a.text)
  const b = await svc.handleCommand(sessionId, 'auto')
  assert.equal(b.kind, 'success', b.text)
}

test('V3-01 显式语义写入带 claimKey / origin / 确认时间；同键归一化并替代', async () => {
  const { svc } = createSvc(null)
  const m = await seedMemory(svc, { text: '我偏好 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
  assert.equal(m.claimKey, 'user|package_manager')
  assert.equal(m.origin, 'user_explicit')
  assert.ok(Number.isFinite(m.lastConfirmedAt))
  const merged = await seedMemory(svc, { text: '我偏好用 pnpm 管理依赖', subject: 'USER', attribute: 'Package_Manager', value: 'pnpm' })
  assert.equal(merged.id, m.id, '归一化 claim_key 应命中同一 active 声明')
  const replaced = await seedMemory(svc, { text: '我改用 yarn 管理依赖', subject: 'user', attribute: 'package_manager', value: 'yarn' })
  assert.notEqual(replaced.id, m.id)
  assert.equal(svc.repo.getMemory(m.id).status, 'superseded')
})

test('V3-02 自动抽取为 model_inferred，批准后成为 user_confirmed', async () => {
  const { svc } = createSvc(DEFAULT_LLM)
  svc.noteSelection('s-v3-auto', { provider: 'p', model: 'm' })
  for (const cmd of ['attach profile', 'write-space profile', 'write candidates']) {
    const res = await svc.handleCommand('s-v3-auto', cmd)
    assert.equal(res.kind, 'success', res.text)
  }
  await sendTurn(svc, S('s-v3-auto'), 1, '以后都用 pnpm，别用 npm', '好的')
  const cand = svc.repo.list({ kind: 'semantic', status: 'candidate' })[0]
  assert.ok(cand)
  assert.equal(cand.claimKey, 'user|package_manager')
  assert.equal(cand.origin, 'model_inferred')
  assert.equal(cand.lastConfirmedAt, null)
  assert.equal(svc.approveMemory(cand.id).ok, true)
  const approved = svc.repo.getMemory(cand.id)
  assert.equal(approved.origin, 'user_confirmed')
  assert.ok(Number.isFinite(approved.lastConfirmedAt))
})

test('V3-03 valid_from 未来值时既不召回也不出现在 active 视图', async () => {
  const { svc } = createSvc(null)
  const m = await seedMemory(svc, { text: '用户偏好 pnpm 管理依赖', subject: 'user', attribute: 'valid_window', value: 'pnpm' })
  await attachAuto(svc, 's-v3-vf')
  svc.repo.updateMemory(m.id, { validFrom: svc.now() + 86400000 }, { now: svc.now() })
  assert.equal(svc.recallAuto({ sessionId: 's-v3-vf', query: '用户偏好 pnpm 管理依赖' }), null)
  assert.equal(Number(svc.db.prepare('SELECT count(*) AS c FROM v_active_memories WHERE id = ?').get(m.id).c), 0)
  svc.repo.updateMemory(m.id, { validFrom: null }, { now: svc.now() })
  const r = svc.recallAuto({ sessionId: 's-v3-vf', query: '用户偏好 pnpm 管理依赖' })
  assert.ok(r && r.ids.includes(m.id))
  assert.equal(Number(svc.db.prepare('SELECT count(*) AS c FROM v_active_memories WHERE id = ?').get(m.id).c), 1)
})

test('V3-04 导出/导入保留 claim 元数据', async () => {
  const { svc } = createSvc(null)
  const m = await seedMemory(svc, { text: '项目使用 pnpm 管理依赖', space: 'profile', subject: 'project', attribute: 'package_manager', value: 'pnpm' })
  const { svc: target } = createSvc(null)
  target.importData(svc.exportData())
  const got = target.repo.getMemory(m.id)
  assert.ok(got)
  assert.equal(got.claimKey, m.claimKey)
  assert.equal(got.origin, m.origin)
  assert.equal(got.lastConfirmedAt, m.lastConfirmedAt)
  assert.equal(got.validFrom, m.validFrom)
  assert.equal(got.validUntil, m.validUntil)
})

if (process.argv[1] && process.argv[1].endsWith('v3.test.mjs')) { await run('V3'); }
