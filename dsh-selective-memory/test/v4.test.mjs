import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, run } from './runner.mjs'
import { createSvc, S, sendTurn } from './helpers.mjs'

const QUOTE = '以后统一用 pnpm 管理依赖'
const EXTRACTION = JSON.stringify({
  semantic: [{ title: '依赖管理偏好', content: '用户以后统一用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm', category: 'tooling', confidence: 0.9, importance: 0.6, keywords: ['pnpm', '依赖'], quote: QUOTE }],
  episodic: { title: '确认包管理器', summary: '讨论后确认使用 pnpm 管理依赖', outcome: 'success', decisions: ['用 pnpm'], artifacts: [], lesson: '', keywords: ['pnpm'] },
  procedural: [], working: null,
})

async function prepare(svc, sessionId) {
  for (const cmd of ['attach profile', 'write-space profile', 'write candidates']) {
    const res = await svc.handleCommand(sessionId, cmd)
    assert.equal(res.kind, 'success', cmd + ' -> ' + res.text)
  }
  svc.noteSelection(sessionId, { provider: 'p', model: 'm' })
}

async function twoTurnsWithBoundary(svc, sessionId) {
  await sendTurn(svc, S(sessionId), 1, '先了解依赖管理', '可选的包管理器有 npm 和 pnpm', { flush: false })
  await sendTurn(svc, S(sessionId), 2, '第二问：' + QUOTE, '好的，会记住', { flush: false })
}

test('V4-01 多轮只触发一次 LLM，窗口完成后再 flush 不重复', async () => {
  const prompts = []
  const { svc, calls } = createSvc(async ({ userText }) => { prompts.push(userText); return EXTRACTION })
  await prepare(svc, 's-window')
  await twoTurnsWithBoundary(svc, 's-window')
  assert.equal(calls(), 0, 'turn/end 不应逐轮调用 LLM')
  await svc.flushWindow('s-window', 'test')
  assert.equal(calls(), 1, '两轮应合并成一次抽取')
  assert.match(prompts[0], /先了解依赖管理/)
  assert.match(prompts[0], /第二问/)
  let windows = svc.db.prepare('SELECT * FROM extraction_windows WHERE session_id = ?').all('s-window')
  assert.equal(windows.length, 1)
  assert.equal(windows[0].status, 'done')
  assert.equal(windows[0].attempts, 1)
  assert.equal(windows[0].turns_json, '[]')
  assert.equal(svc.repo.list({ kind: 'semantic', status: 'candidate' }).length, 1)
  assert.equal(svc.repo.list({ kind: 'episodic', status: 'candidate' }).length, 1)
  const memoriesBefore = svc.repo.list({}).length
  await svc.flushWindow('s-window', 'test')
  assert.equal(calls(), 1, 'done 窗口不应重复抽取')
  assert.equal(svc.repo.list({}).length, memoriesBefore)
})

test('V4-02 compaction/summary 触发一个窗口抽取', async () => {
  const { svc, calls } = createSvc(async () => EXTRACTION)
  const s = S('s-compact')
  await prepare(svc, 's-compact')
  await twoTurnsWithBoundary(svc, 's-compact')
  assert.equal(calls(), 0)
  svc.onSessionEvent(s, { type: 'compaction/summary', seq: 99, data: {} })
  await svc.flush()
  assert.equal(calls(), 1)
  assert.equal(svc.repo.list({ kind: 'semantic', status: 'candidate' }).length, 1)
  assert.equal(svc.db.prepare('SELECT status FROM extraction_windows WHERE session_id = ?').get('s-compact').status, 'done')
})

test('V4-03 session/disposed 前抽取最后窗口并清理 working', async () => {
  const { svc, calls } = createSvc(async () => EXTRACTION)
  const s = S('s-disposed')
  await prepare(svc, 's-disposed')
  await twoTurnsWithBoundary(svc, 's-disposed')
  assert.equal(calls(), 0)
  await svc.onSessionDisposed(s)
  assert.equal(calls(), 1, '关闭会话前应完成最后窗口')
  assert.equal(svc.repo.list({ kind: 'semantic', status: 'candidate' }).length, 1)
  assert.equal(svc.working.get('s-disposed'), null)
})

test('V4-04 窗口跨重启保留；空闲阈值到达后按记录的 selection 恢复抽取', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-v4-window-'))
  const dbPath = path.join(dir, 'memory.db')
  try {
    let calls = 0
    const llm = async () => { calls += 1; return EXTRACTION }
    const first = createSvc({ dbPath, llm })
    await prepare(first.svc, 's-restart')
    await twoTurnsWithBoundary(first.svc, 's-restart')
    assert.equal(calls, 0)
    first.db.close()

    const second = createSvc({ dbPath, llm })
    const before = second.svc.db.prepare('SELECT status, turns_count FROM extraction_windows WHERE session_id = ?').get('s-restart')
    assert.equal(before.status, 'open')
    assert.equal(before.turns_count, 2)
    await second.svc.flushIdleWindows(second.svc.now() + 5 * 60000)
    assert.equal(calls, 0, '未到 extractIdleMinutes 不应处理')
    await second.svc.flushIdleWindows(second.svc.now() + 11 * 60000)
    assert.equal(calls, 1, '重启后应能按窗口记录的 selection 恢复抽取')
    assert.equal(second.svc.repo.list({ kind: 'semantic', status: 'candidate' }).length, 1)
    assert.equal(second.svc.db.prepare('SELECT status FROM extraction_windows WHERE session_id = ?').get('s-restart').status, 'done')
    second.db.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('V4-05 抽取失败保留 ready 并重试，成功后幂等', async () => {
  let calls = 0
  const { svc, calls: countCalls } = createSvc(async () => { calls += 1; if (calls === 1) throw new Error('temporary failure'); return EXTRACTION })
  await prepare(svc, 's-retry')
  await twoTurnsWithBoundary(svc, 's-retry')
  await svc.flushWindow('s-retry', 'test')
  assert.equal(countCalls(), 1)
  let row = svc.db.prepare('SELECT status, attempts, last_error, turns_count FROM extraction_windows WHERE session_id = ?').get('s-retry')
  assert.equal(row.status, 'ready')
  assert.equal(row.attempts, 1)
  assert.equal(row.turns_count, 2)
  assert.match(row.last_error, /temporary failure/)
  assert.equal(svc.repo.list({ kind: 'semantic' }).length, 0)
  assert.ok(svc.memoryEvents().some((e) => e.action === 'extract-failed' && e.sessionId === 's-retry'))
  await svc.flushWindow('s-retry', 'test')
  assert.equal(countCalls(), 2)
  row = svc.db.prepare('SELECT status, attempts FROM extraction_windows WHERE session_id = ?').get('s-retry')
  assert.equal(row.status, 'done')
  assert.equal(row.attempts, 2)
  assert.equal(svc.repo.list({ kind: 'semantic', status: 'candidate' }).length, 1)
  await svc.flushWindow('s-retry', 'test')
  assert.equal(countCalls(), 2, '完成后再次 flush 不应再调用 LLM')
})


test('V4-06 达到 maxWindowTurns 时自动触发边界，窗口保持有界', async () => {
  const { svc, calls } = createSvc(async () => EXTRACTION, { maxWindowTurns: 2 })
  await prepare(svc, 's-bounded')
  await sendTurn(svc, S('s-bounded'), 1, '第一轮问题', '第一轮回答', { flush: false })
  await sendTurn(svc, S('s-bounded'), 2, '第二问：' + QUOTE, '好的，会记住', { flush: false })
  assert.equal(calls(), 1, '达到 maxWindowTurns 应自动形成一个边界')
  assert.equal(svc.repo.list({ kind: 'semantic', status: 'candidate' }).length, 1)
  const row = svc.db.prepare('SELECT status FROM extraction_windows WHERE session_id = ? ORDER BY window_no').get('s-bounded')
  assert.equal(row.status, 'done')
})


test('V4-07 窗口状态可列出，失败窗口可重试，未完成窗口可丢弃', async () => {
  let calls = 0
  const { svc, calls: countCalls } = createSvc(async () => { calls += 1; if (calls === 1) throw new Error('first failure'); return EXTRACTION })
  await prepare(svc, 's-window-ui')
  await twoTurnsWithBoundary(svc, 's-window-ui')
  await svc.flushWindow('s-window-ui', 'test')
  assert.equal(countCalls(), 1)
  let windows = svc.listExtractionWindows(20)
  assert.equal(windows.length, 1)
  assert.equal(windows[0].status, 'ready')
  assert.equal(windows[0].turnsCount, 2)
  assert.match(windows[0].lastError, /first failure/)
  assert.equal(svc.extractionWindowSummary().ready, 1)
  const retry = svc.retryWindow(windows[0].id)
  assert.equal(retry.ok, true, retry.error)
  await svc.flush()
  assert.equal(countCalls(), 2)
  windows = svc.listExtractionWindows(20)
  assert.equal(windows[0].status, 'done')
  assert.equal(svc.extractionWindowSummary().done, 1)
  assert.equal(svc.discardWindow(windows[0].id).ok, false, '已完成窗口不能丢弃')

  await prepare(svc, 's-window-discard')
  await sendTurn(svc, S('s-window-discard'), 1, '需要丢弃的窗口', '好的', { flush: false })
  const pending = svc.listExtractionWindows(20).find((win) => win.sessionId === 's-window-discard' && win.status === 'open')
  assert.ok(pending, '应有一个待丢弃窗口')
  assert.equal(svc.discardWindow(pending.id).ok, true)
  assert.ok(!svc.listExtractionWindows(20).some((win) => win.id === pending.id))
  assert.ok(svc.memoryEvents().some((event) => event.action === 'window-discarded' && event.sessionId === 's-window-discard'))
})

if (process.argv[1] && process.argv[1].endsWith('v4.test.mjs')) { await run('V4-P1'); }
