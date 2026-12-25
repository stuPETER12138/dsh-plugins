import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, run } from './runner.mjs'
import { createSvc, seedMemory } from './helpers.mjs'
import { openDatabase, SCHEMA_PATH, SCHEMA_VERSION } from '../src/db.js'

async function active(svc, n, space = 'profile', extra = {}) {
  const res = await svc.rememberExplicit(`v8-seed-${n}-${Math.random().toString(36).slice(2, 8)}`, `第 ${n} 条可长期复用的偏好 ${extra.tag ?? ''}`, { space, subject: 'user', attribute: `v8_attr_${n}_${Math.random().toString(36).slice(2, 6)}`, value: 'v', ...extra })
  assert.equal(res.ok, true, res.text)
  return res.memory
}

test('V8-01 v6→v7 迁移：新增 session_selection 和 injection_log.form，并保留旧注入为 auto', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-v8-mig-'))
  const dbPath = path.join(dir, 'memory.db')
  try {
    const schema = fs.readFileSync(SCHEMA_PATH, 'utf8')
    const oldSchema = schema
      .replace(/^\s*form\s+TEXT NOT NULL DEFAULT 'auto',\r?\n/m, '')
      .replace(/CREATE TABLE IF NOT EXISTS session_selection \([\s\S]*?\);\r?\n/m, '')
    assert.notEqual(oldSchema, schema)
    assert.ok(!oldSchema.includes('session_selection'))
    assert.ok(!/form\s+TEXT NOT NULL DEFAULT/.test(oldSchema))
    const raw = new DatabaseSync(dbPath)
    raw.exec(oldSchema)
    raw.exec('PRAGMA user_version = 6')
    raw.prepare('INSERT INTO injection_log(session_id, memory_ids_json, tokens, created_at) VALUES (?, ?, ?, ?)').run('old-s', '[]', 0, 1)
    raw.close()
    const db = openDatabase(dbPath)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION)
    assert.equal(SCHEMA_VERSION, 7)
    assert.ok(db.prepare('PRAGMA table_info(injection_log)').all().some((c) => c.name === 'form'))
    assert.equal(db.prepare("SELECT form FROM injection_log WHERE session_id = 'old-s'").get().form, 'auto')
    assert.equal(db.prepare("SELECT count(*) AS c FROM sqlite_master WHERE type = 'table' AND name = 'session_selection'").get().c, 1)
    assert.ok(fs.readdirSync(dir).some((name) => name.includes('.pre-v7-from-v6-') && name.endsWith('.bak')))
    db.close()
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('V8-02 会话按钮接口：按空间列出可选记忆，只保存 active 可注入项，关闭读取即剪除选择', async () => {
  const { svc } = createSvc(null, { manualTopK: 2 })
  const s = 'v8-select'
  const initial = svc.getComposerState(s)
  assert.equal(initial.ok, true)
  assert.equal(initial.policy.readMode, 'off')
  assert.equal(initial.memories.length, 0)
  assert.equal(svc.db.prepare('SELECT count(*) AS c FROM session_policy WHERE session_id = ?').get(s).c, 0, '读取界面状态不应创建会话策略行')
  const m1 = await active(svc, 1)
  const m2 = await active(svc, 2)
  const m3 = await active(svc, 3)
  const never = svc.repo.insertMemory({ kind: 'semantic', spaceId: 'profile', title: 'never', body: '永远不注入', status: 'active', injectPolicy: 'never' })
  const candidate = svc.repo.insertMemory({ kind: 'semantic', spaceId: 'profile', title: 'candidate', body: '候选不选择', status: 'candidate', injectPolicy: 'on-hit' })
  assert.equal(svc.setSessionSelection(s, [m1.id]).code, 'READ_OFF')
  const res = svc.setSessionPolicy(s, { readMode: 'on-demand', readSpaces: ['profile'], writeMode: 'off' })
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.policy.readMode, 'on-demand')
  assert.equal(svc.db.prepare('SELECT count(*) AS c FROM session_policy WHERE session_id = ?').get(s).c, 1)
  const state = svc.getComposerState(s, m1.body.slice(0, 8))
  assert.ok(state.memories.some((m) => m.id === m1.id), '按正文搜索可找到')
  assert.ok(!state.memories.some((m) => m.id === never.id || m.id === candidate.id), 'never/candidate 不可选')
  assert.equal(svc.setSessionSelection(s, [m1.id, m2.id, m3.id]).code, 'TOO_MANY')
  assert.equal(svc.setSessionSelection(s, [never.id]).code, 'INVALID_SELECTION')
  assert.equal(svc.setSessionSelection(s, [candidate.id]).code, 'INVALID_SELECTION')
  const chosen = svc.setSessionSelection(s, [m1.id, m2.id])
  assert.equal(chosen.ok, true, JSON.stringify(chosen))
  assert.deepEqual(chosen.selection.memoryIds, [m1.id, m2.id])
  assert.equal(svc.getComposerState(s).selection.memories.length, 2)
  assert.equal((await svc.handleCommand(s, 'off')).kind, 'success')
  assert.equal(svc.getSessionSelection(s), null, '命令关闭读取也清掉待用选择')
  assert.equal((await svc.handleCommand(s, 'auto')).kind, 'success')
  assert.equal(svc.getComposerState(s).selection.memoryIds.length, 0, '重新开启读取不应复活旧选择')
  assert.ok(svc.setSessionSelection(s, [m3.id]).ok)
  const off = svc.setSessionPolicy(s, { readMode: 'off' })
  assert.equal(off.ok, true)
  assert.deepEqual(off.selection.memoryIds, [], '关闭读取后待用选择被清除')
  assert.equal(svc.getComposerState(s).selection.memoryIds.length, 0)
})

test('V8-03 按需模式可手动注入；绕过相关度与同会话去重；与自动置顶重复时只出现一次', async () => {
  const { svc } = createSvc(null, { manualTopK: 5 })
  const s = 'v8-recall'
  await svc.setSessionPolicy(s, { readMode: 'on-demand', readSpaces: ['profile'] })
  const unrelated = await seedMemory(svc, { text: '用户偏好先结论后细节，回答保持直接。', subject: 'user', attribute: 'answer_style', value: 'conclusion-first' })
  let r = svc.recallAuto({ sessionId: s, query: '数据库迁移方案', turn: 1, manualIds: [unrelated.id] })
  assert.ok(r, '按需模式下手动选择也触发注入')
  assert.deepEqual(r.ids, [unrelated.id])
  assert.deepEqual(r.manualIds, [unrelated.id])
  assert.equal(r.form, 'manual')
  assert.match(r.text, /manual\]/)
  const log1 = svc.injectionLogs(1)[0]
  assert.equal(log1.form, 'manual')
  assert.equal(svc.recallAuto({ sessionId: s, query: '数据库迁移方案', manualIds: [] }), null, '按需模式不会自动召回')
  const again = svc.recallAuto({ sessionId: s, query: '数据库迁移方案', manualIds: [unrelated.id] })
  assert.ok(again, '手动再选同一条不应被已注入去重拦住')
  assert.deepEqual(again.ids, [unrelated.id])
  await svc.pinMemory(unrelated.id, true)
  await svc.setSessionPolicy(s, { readMode: 'auto' })
  const mixed = svc.recallAuto({ sessionId: s, query: '无关问题', manualIds: [unrelated.id] })
  assert.ok(mixed)
  assert.equal(mixed.ids.filter((id) => id === unrelated.id).length, 1, '手动与 pinned 重复只能出现一次')
  assert.equal(mixed.form, 'manual')
  const autoOnly = svc.recallAuto({ sessionId: s, query: '无关问题' })
  assert.ok(autoOnly, '开启自动后 pinned 仍会自动召回')
  assert.equal(autoOnly.form, 'auto')
  assert.equal(svc.injectionLogs(1)[0].form, 'auto')
})

test('V8-04 手动选择的预算/持久化/临时会话闸门', async () => {
  const s = 'v8-budget'
  const { svc } = createSvc(null, { budgetTokens: 80, manualTopK: 5 })
  await svc.setSessionPolicy(s, { readMode: 'on-demand', readSpaces: ['profile'] })
  const long = await seedMemory(svc, { text: '较长的记忆内容会占据预算。'.repeat(30), subject: 'user', attribute: 'long_budget', value: 'long' })
  const tooLarge = svc.setSessionSelection(s, [long.id])
  assert.equal(tooLarge.ok, false)
  assert.equal(tooLarge.code, 'OVER_BUDGET')
  assert.equal(svc.getComposerState(s).selection.memoryIds.length, 0)
  const small = await active(svc, 99)
  assert.ok(svc.setSessionSelection(s, [small.id]).ok)
  assert.ok(svc.getComposerState(s).selection.memoryIds.includes(small.id), '选择保存在 Host 数据库而非浏览器内存')
  svc.markEphemeral(s, true)
  assert.equal(svc.getComposerState(s).memories.length, 0)
  assert.equal(svc.setSessionSelection(s, [small.id]).code, 'EPHEMERAL')
  assert.equal(svc.getPendingManualSelection(s).length, 0)
  svc.markEphemeral(s, false)
  assert.equal(svc.clearSessionSelection(s).ok, true)
  assert.equal(svc.getPendingManualSelection(s).length, 0)
})

if (process.argv[1] && process.argv[1].endsWith('v8.test.mjs')) { await run('V8'); }
