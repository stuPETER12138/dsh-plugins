import assert from 'node:assert/strict'
import { test, run } from './runner.mjs'
import { createSvc, S, seedMemory, sendTurn } from './helpers.mjs'
import { EXTRACTION_SYSTEM_PROMPT, validateExtraction } from '../src/extraction.js'

function conflictLlm() {
  return async () => JSON.stringify({
    semantic: [{ title: '包管理偏好', content: '用户偏好用 npm。', subject: 'user', attribute: 'package_manager', value: 'npm', quote: '以后用 npm 吧', confidence: 0.8, importance: 0.6, keywords: ['npm'] }],
    episodic: null, procedural: [], working: null,
  })
}

async function prepare(svc, sessionId) {
  for (const cmd of ['attach profile', 'write-space profile', 'write candidates']) {
    const res = await svc.handleCommand(sessionId, cmd)
    assert.equal(res.kind, 'success', cmd + ' -> ' + res.text)
  }
  svc.noteSelection(sessionId, { provider: 'p', model: 'm' })
}

async function conflict(svc, sessionId) {
  const old = await seedMemory(svc, { text: '我偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
  await prepare(svc, sessionId)
  await sendTurn(svc, S(sessionId), 1, '以后用 npm 吧', '好的')
  const rows = svc.repo.list({ kind: 'semantic' })
  const npm = rows.find((m) => m.payload?.value === 'npm')
  const pnpm = rows.find((m) => m.id === old.id)
  assert.equal(rows.length, 2)
  assert.equal(npm.status, 'disputed')
  assert.equal(pnpm.status, 'disputed')
  return { old: pnpm, npm }
}

test('V5-01 semantic 只认用户原文；助手内容不能成为唯一证据', async () => {
  assert.match(EXTRACTION_SYSTEM_PROMPT, /助手消息不能作为 semantic 的唯一证据/)
  const turn = { items: [
    { role: 'user', text: '帮我推荐工具' },
    { role: 'assistant', text: '我平时用 pnpm' },
  ] }
  const bad = validateExtraction({ semantic: [{ title: '包管理偏好', content: '用户偏好 pnpm', subject: 'user', attribute: 'pkg', value: 'pnpm', quote: '我平时用 pnpm', confidence: 0.9, importance: 0.5, keywords: [] }] }, turn)
  assert.equal(bad.semantic.length, 0)
  assert.ok(bad.rejected.some((r) => r.reason === 'quote-not-found'))
  const confirmed = { items: [
    { role: 'user', text: '推荐工具' },
    { role: 'assistant', text: '你可以用 pnpm 管理依赖' },
    { role: 'user', text: '对，就用 pnpm 管理依赖' },
  ] }
  const ok = validateExtraction({ semantic: [{ title: '包管理偏好', content: '用户确认使用 pnpm', subject: 'user', attribute: 'pkg', value: 'pnpm', quote: '就用 pnpm 管理依赖', confidence: 0.9, importance: 0.5, keywords: [] }] }, confirmed)
  assert.equal(ok.semantic.length, 1)
})

test('V5-02 自动冲突：拒绝挑战者恢复旧 active；批准旧值关闭挑战者', async () => {
  const a = createSvc(conflictLlm())
  const first = await conflict(a.svc, 's-v5-reject-new')
  assert.equal(a.svc.rejectMemory(first.npm.id).ok, true)
  assert.equal(a.svc.repo.getMemory(first.npm.id).status, 'rejected')
  assert.equal(a.svc.repo.getMemory(first.old.id).status, 'active', '拒绝挑战者后旧值应恢复')
  assert.ok(a.svc.memoryEvents().some((e) => e.action === 'restore' && e.memoryId === first.old.id))

  const b = createSvc(conflictLlm())
  const second = await conflict(b.svc, 's-v5-approve-old')
  assert.equal(b.svc.approveMemory(second.old.id).ok, true)
  assert.equal(b.svc.repo.getMemory(second.old.id).status, 'active')
  assert.equal(b.svc.repo.getMemory(second.npm.id).status, 'superseded')
})

test('V5-03 拒绝旧值后挑战者回到候选，可再批准且旧值不被改写', async () => {
  const { svc } = createSvc(conflictLlm())
  const { old, npm } = await conflict(svc, 's-v5-reject-old')
  assert.equal(svc.rejectMemory(old.id).ok, true)
  assert.equal(svc.repo.getMemory(old.id).status, 'rejected')
  assert.equal(svc.repo.getMemory(npm.id).status, 'candidate', '拒绝旧值后挑战者回到候选而非自动生效')
  assert.equal(svc.approveMemory(npm.id).ok, true)
  assert.equal(svc.repo.getMemory(npm.id).status, 'active')
  assert.equal(svc.repo.getMemory(old.id).status, 'rejected')
})

if (process.argv[1] && process.argv[1].endsWith('v5.test.mjs')) { await run('V5'); }
