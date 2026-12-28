import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, run } from './runner.mjs'
import { apply, inject } from '../index.js'
import { userEvent, assistantEvent } from './helpers.mjs'
import { openDatabase } from '../src/db.js'

const EXTRACT_JSON = JSON.stringify({
  semantic: [{ title: '依赖管理偏好', content: '用户偏好用 pnpm，不用 npm。', subject: 'user', attribute: 'package_manager', value: 'pnpm', category: 'tooling', confidence: 0.9, importance: 0.6, keywords: ['pnpm', '依赖'], quote: '以后都用 pnpm，别用 npm' }],
  episodic: { title: '讨论包管理器', summary: '用户说明以后都用 pnpm，别用 npm。', outcome: 'success', decisions: [], artifacts: [], lesson: '用户偏好 pnpm', keywords: ['pnpm'] },
  procedural: [], working: { goal: '统一包管理器', plan: [], open_loops: [], decided: ['用 pnpm'] },
})

function makeCtx(opts = {}) {
  const handlers = new Map()
  const tools = []
  const commands = []
  const routes = []
  const disposers = []
  const llmCalls = []
  const workingDirectory = opts.workingDirectory
  const webServer = opts.noWebServer ? undefined : { register(route) { routes.push(route); return () => {} } }
  const ctx = {
    logger: { warn() {}, info() {}, error() {}, debug() {} },
    get(name) {
      if (name === 'workingDirectory') return workingDirectory
      if (name === 'goals') return opts.goals
      return undefined
    },
    on(event, fn) { handlers.set(event, fn); return () => {} },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    tools: { register(def) { tools.push(def); return () => {} } },
    commands: { register(def) { commands.push(def); return () => {} } },
    webServer,
    llm: {
      stream(options) {
        llmCalls.push(options)
        return (async function* () {
          if (opts.throwLlm) throw new Error('llm boom')
          yield { type: 'text-delta', index: 0, text: EXTRACT_JSON }
          yield { type: 'finish', reason: { kind: 'completed' } }
        })()
      },
    },
  }
  if (opts.webServerViaInject) {
    ctx.webServer = undefined
    ctx.inject = (deps, callback) => {
      assert.ok(Array.isArray(deps) && deps.includes('webServer'))
      callback({ ...ctx, get(name) { if (name === 'webServer') return webServer; return ctx.get(name) } })
    }
  }
  if (opts.inject) ctx.inject = opts.inject
  apply(ctx, { dbPath: opts.dbPath ?? ':memory:', idleConsolidateMinutes: 0, extractIdleMinutes: 0 })
  return { ctx, handlers, tools, commands, routes, llmCalls, disposers, workingDirectory }
}

function invokeCommand(commands, name, session, rawInput) {
  const def = commands.find((c) => c.name === name)
  assert.ok(def, 'missing command ' + name)
  return def.handler({ agent: { session }, rawInput })
}

async function waitFor(fn, timeout = 2000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await fn()) return true
    await new Promise((r) => setTimeout(r, 10))
  }
  return false
}

async function primeSelection(m, session) {
  const onPreStep = m.handlers.get('agent/pre-step')
  const claimed = { id: 'prime-' + Math.random().toString(36).slice(2, 6), role: 'user', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }
  await onPreStep({ agent: { session }, messages: [claimed], modelSelection: { provider: 'p', model: 'm' }, turn: 0, step: 0, signal: new AbortController().signal }, async () => ({ kind: 'enter', messages: [claimed] }))
}

function fakeRes() {
  const out = { status: 0, headers: null, body: '' }
  return { out, res: { writeHead(status, headers) { out.status = status; out.headers = headers }, end(text) { out.body = String(text ?? '') } } }
}

test('W-01 插件注册：8 个工具、2 个命令、4 条 HTTP 路由、3 个钩子', async () => {
  const m = makeCtx()
  assert.equal(m.tools.length, 8)
  assert.deepEqual(m.tools.map((t) => t.name).sort(), ['episode_search', 'memory_forget', 'memory_get', 'memory_remember', 'memory_search', 'procedure_get', 'reflection_list', 'working_get'].sort())
  assert.deepEqual(m.commands.map((c) => c.name).sort(), ['memory', 'remember'])
  assert.equal(m.routes.length, 4)
  assert.ok(m.handlers.has('session/event') && m.handlers.has('session/disposed') && m.handlers.has('agent/pre-step'))
  for (const t of m.tools) {
    assert.equal(t.parameters.type, 'object')
    assert.equal(t.parameters.additionalProperties, false)
    assert.equal(t.output.schema.type, 'string')
  }
})

test('W-02 钩子闭环：命令开策略 → 事件捕获 → LLM 抽取 → pre-step 注入 → 工具查询', async () => {
  const m = makeCtx()
  const session = { id: 'wire-1', header: { cwd: 'D:/Project/Wire' } }
  for (const cmd of ['attach profile', 'write-space profile', 'write auto', 'auto']) {
    const res = await invokeCommand(m.commands, 'memory', session, cmd)
    assert.equal(res.kind, 'success', cmd + ' -> ' + res.text)
  }
  await primeSelection(m, session)
  const onEvent = m.handlers.get('session/event')
  onEvent(session, { type: 'turn/start', seq: 1, data: { turn: 1 } })
  onEvent(session, userEvent('以后都用 pnpm，别用 npm', 2))
  onEvent(session, { type: 'assistant/message', seq: 3, data: { turn: 1, step: 1, message: { id: 'a1', content: [{ type: 'text', text: '好的，以后统一用 pnpm。' }] } } })
  onEvent(session, { type: 'turn/end', seq: 4, data: { turn: 1, reason: { kind: 'completed' } } })
  onEvent(session, { type: 'compaction/summary', seq: 5, data: {} })
  assert.ok(await waitFor(async () => {
    const st = await stateOf(m, session)
    return st.memories.some((x) => x.kind === 'semantic' && x.status === 'active')
  }), '抽取结果应在后台入库')
  const onPreStep = m.handlers.get('agent/pre-step')
  const claimed = { id: 'u-2', role: 'user', content: [{ type: 'text', text: '我的包管理器偏好是什么' }], source: { kind: 'user' } }
  const payload = { agent: { session }, messages: [claimed], modelSelection: { provider: 'p', model: 'm' }, turn: 2, step: 1, signal: new AbortController().signal }
  const decision = await onPreStep(payload, async () => ({ kind: 'enter', messages: payload.messages }))
  assert.equal(decision.kind, 'enter')
  assert.equal(decision.messages.length, 2)
  const injected = decision.messages[1]
  assert.equal(injected.role, 'user')
  assert.equal(injected.source.kind, 'dsh-selective-memory')
  assert.equal(injected.source.form, 'recall')
  assert.match(injected.content[0].text, /<memory_context trusted="false"/)
  assert.match(injected.content[0].text, /pnpm/)
  assert.notEqual(injected.id, claimed.id)
  // tool layer
  const search = m.tools.find((t) => t.name === 'memory_search')
  const out = await search.execute({ query: 'pnpm 依赖管理' }, { agent: { session }, signal: new AbortController().signal })
  const parsed = JSON.parse(out)
  assert.equal(parsed.ok, true, out)
  assert.ok(parsed.hits.length >= 1)
  // injection log recorded
  const st = await stateOf(m, session)
  assert.ok(st.injections.length >= 1)
})

async function stateOf(m, session) {
  const route = m.routes.find((r) => r.path === '/selective-memory/api/state')
  const { res, out } = fakeRes()
  await route.handler({ socket: { remoteAddress: '127.0.0.1' } }, res)
  assert.equal(out.status, 200)
  return JSON.parse(out.body)
}

async function sessionStateOf(m, sessionId, query = '') {
  const route = m.routes.find((r) => r.path === '/selective-memory/api/session')
  assert.ok(route, 'missing session API route')
  const { res, out } = fakeRes()
  const url = '/selective-memory/api/session?sessionId=' + encodeURIComponent(sessionId) + '&q=' + encodeURIComponent(query)
  await route.handler({ socket: { remoteAddress: '127.0.0.1' }, url }, res)
  assert.equal(out.status, 200)
  return JSON.parse(out.body)
}

test('W-03 pre-step fail-open：recall 抛错时仍调用 next 并原样返回', async () => {
  const m = makeCtx()
  const onPreStep = m.handlers.get('agent/pre-step')
  const badSession = { get id() { throw new Error('boom') }, header: { cwd: 'D:/X' } }
  const claimed = { id: 'u-1', role: 'user', content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } }
  const payload = { agent: { session: badSession }, messages: [claimed], modelSelection: { provider: 'p', model: 'm' }, turn: 1, step: 1, signal: new AbortController().signal }
  let nextCalls = 0
  const decision = await onPreStep(payload, async () => { nextCalls += 1; return { kind: 'enter', messages: payload.messages } })
  assert.equal(nextCalls, 1)
  assert.equal(decision.messages.length, 1)
  assert.equal(decision.messages[0], claimed)
})

test('W-06 DSH 0.4 工作目录：优先读取 workingDirectory 服务，回退 header.cwd', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-memory-cwd-'))
  const dbPath = path.join(dir, 'memory.db')
  let m = null
  try {
    const db = openDatabase(dbPath)
    const now = Date.now()
    db.prepare('INSERT INTO spaces(id, name, kind, description, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('profile', 'profile', 'profile', '', now)
    db.prepare('INSERT INTO workspace_policy(workspace_path, read_mode, write_mode, read_spaces_json, write_space, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('D:/Moved/Current', 'auto', 'candidates', JSON.stringify(['profile']), 'profile', now)
    db.close()

    const workingDirectory = {
      calls: 0,
      get() {
        this.calls += 1
        return 'D:/Moved/Current'
      },
    }
    m = makeCtx({ dbPath, workingDirectory })
    const session = { id: 'wire-cwd', header: { cwd: 'D:/Original/Project' } }
    const res = await invokeCommand(m.commands, 'memory', session, 'status')
    assert.equal(res.kind, 'success', res.text)
    assert.match(res.text, /read_mode=auto/)
    assert.match(res.text, /write_mode=candidates/)
    assert.match(res.text, /read_spaces=\[profile\]/)
    assert.match(res.text, /write_space=profile/)
    assert.ok(workingDirectory.calls > 0, 'plugin should read the current directory from workingDirectory')
  } finally {
    if (m) {
      for (const dispose of [...m.disposers].reverse()) {
        try { await dispose() } catch {}
      }
    }
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('W-07 当前目标只读并入召回查询；complete 目标不参与', async () => {
  let goalCalls = 0
  let phase = 'active'
  const m = makeCtx({ goals: { get() { goalCalls += 1; return { phase, objective: '用户偏好 pnpm 管理依赖' } } } })
  const writer = { id: 'wire-goal-w', header: { cwd: 'D:/Project/Goal' } }
  for (const cmd of ['attach profile', 'write-space profile', 'write auto', 'auto']) {
    const res = await invokeCommand(m.commands, 'memory', writer, cmd)
    assert.equal(res.kind, 'success', cmd + ' -> ' + res.text)
  }
  const remember = m.commands.find((c) => c.name === 'remember')
  const seed = await remember.handler({ agent: { session: writer }, rawInput: '用户偏好 pnpm 管理依赖' })
  assert.equal(seed.kind, 'success', seed.text)

  const reader = { id: 'wire-goal-r', header: { cwd: 'D:/Project/Goal' } }
  for (const cmd of ['attach profile', 'auto']) {
    const res = await invokeCommand(m.commands, 'memory', reader, cmd)
    assert.equal(res.kind, 'success', cmd + ' -> ' + res.text)
  }
  const onPreStep = m.handlers.get('agent/pre-step')
  const claimed = { id: 'u-goal-1', role: 'user', content: [{ type: 'text', text: '今天天气不错' }], source: { kind: 'user' } }
  const payload = { agent: { session: reader }, messages: [claimed], modelSelection: { provider: 'p', model: 'm' }, turn: 1, step: 1, signal: new AbortController().signal }
  const decision = await onPreStep(payload, async () => ({ kind: 'enter', messages: payload.messages }))
  const injected = decision.messages.find((x) => x.source?.kind === 'dsh-selective-memory')
  assert.ok(injected, '活动目标应帮助召回 pnpm 记忆')
  assert.match(injected.content[0].text, /pnpm/)
  assert.ok(goalCalls >= 1, '应读取宿主目标服务')

  phase = 'complete'
  const reader2 = { id: 'wire-goal-r2', header: { cwd: 'D:/Project/Goal' } }
  for (const cmd of ['attach profile', 'auto']) {
    const res = await invokeCommand(m.commands, 'memory', reader2, cmd)
    assert.equal(res.kind, 'success', cmd + ' -> ' + res.text)
  }
  const claimed2 = { id: 'u-goal-2', role: 'user', content: [{ type: 'text', text: '今天午餐吃什么' }], source: { kind: 'user' } }
  const payload2 = { agent: { session: reader2 }, messages: [claimed2], modelSelection: { provider: 'p', model: 'm' }, turn: 1, step: 1, signal: new AbortController().signal }
  const decision2 = await onPreStep(payload2, async () => ({ kind: 'enter', messages: payload2.messages }))
  assert.equal(decision2.messages.length, 1, 'complete 目标不应进入查询或触发召回')
})

test('W-08 无 webServer 的 headless Host 仍能激活工具、命令与钩子', async () => {
  const m = makeCtx({ noWebServer: true })
  assert.equal(m.tools.length, 8)
  assert.equal(m.commands.length, 2)
  assert.equal(m.routes.length, 0)
  assert.ok(m.handlers.has('session/event') && m.handlers.has('session/disposed') && m.handlers.has('agent/pre-step'))
})

test('W-11 真实 Cordis 可选服务：通过 ctx.inject 等到 webServer 后注册四条路由', async () => {
  const m = makeCtx({ webServerViaInject: true })
  assert.equal(m.routes.length, 4)
  assert.ok(m.routes.some((route) => route.path === '/selective-memory/api/session'))
  assert.ok(m.handlers.has('agent/pre-step'))
})

test('W-04 HTTP 面板：loopback 状态 JSON、非 loopback 403；action 审批可用', async () => {
  const m = makeCtx()
  const stateRoute = m.routes.find((r) => r.path === '/selective-memory/api/state')
  const htmlRoute = m.routes.find((r) => r.path === '/selective-memory')
  const actionRoute = m.routes.find((r) => r.path === '/selective-memory/api/action')
  // non-loopback rejected
  const bad = fakeRes()
  await stateRoute.handler({ socket: { remoteAddress: '10.0.0.5' } }, bad.res)
  assert.equal(bad.out.status, 403)
  // html page
  const page = fakeRes()
  await htmlRoute.handler({ socket: { remoteAddress: '127.0.0.1' } }, page.res)
  assert.equal(page.out.status, 200)
  assert.match(page.out.body, /DSH 选择性记忆/)
  // state shape
  const state = await stateOf(m, null)
  assert.ok(Array.isArray(state.spaces) && Array.isArray(state.memories) && Array.isArray(state.candidates))
  assert.ok(Array.isArray(state.extractionWindows), 'state should expose extraction windows')
  assert.ok(state.extractionWindowSummary && typeof state.extractionWindowSummary === 'object', 'state should expose window counts')
  assert.equal(state.extractionWindowSummary.total, 0)
  assert.ok(Array.isArray(state.consolidationRuns), 'state should expose consolidation runs')
  const missingWindow = await postAction(m, { action: 'retry-window', id: 999999 })
  assert.equal(missingWindow.ok, false)
  assert.equal(missingWindow.code, 'NOT_FOUND')
  assert.ok(state.spaces.some((s) => s.id === 'profile'))
  // create a candidate via service command then approve through HTTP action
  const session = { id: 'wire-2', header: { cwd: 'D:/X' } }
  for (const cmd of ['attach profile', 'write-space profile', 'write candidates', 'off', 'write candidates']) await invokeCommand(m.commands, 'memory', session, cmd)
  await primeSelection(m, session)
  const onEvent = m.handlers.get('session/event')
  onEvent(session, { type: 'turn/start', seq: 1, data: { turn: 1 } })
  onEvent(session, userEvent('以后都用 pnpm，别用 npm', 2))
  onEvent(session, { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'completed' } } })
  onEvent(session, { type: 'compaction/summary', seq: 4, data: {} })
  let candidateId = null
  assert.ok(await waitFor(async () => { const st = await stateOf(m, session); const c = st.candidates.find((x) => x.kind === 'semantic'); if (c) candidateId = c.id; return Boolean(c) }))
  const { Readable } = await import('node:stream')
  const body = Buffer.from(JSON.stringify({ action: 'approve', id: candidateId }))
  const stream = Readable.from([body])
  stream.socket = { remoteAddress: '127.0.0.1' }
  const action2 = fakeRes()
  await actionRoute.handler(stream, action2.res)
  assert.equal(action2.out.status, 200)
  const result = JSON.parse(action2.out.body)
  assert.equal(result.ok, true, JSON.stringify(result))
  const state2 = await stateOf(m, session)
  assert.ok(state2.memories.some((x) => x.id === candidateId && x.status === 'active'))
})

async function postAction(m, body) {
  const actionRoute = m.routes.find((r) => r.path === '/selective-memory/api/action')
  const { Readable } = await import('node:stream')
  const stream = Readable.from([Buffer.from(JSON.stringify(body))])
  stream.socket = { remoteAddress: '127.0.0.1' }
  const response = fakeRes()
  await actionRoute.handler(stream, response.res)
  assert.equal(response.out.status, 200)
  return JSON.parse(response.out.body)
}

test('W-05 侧栏面板状态与操作：汇总准确、待审核含候选、可建空间、可巩固、可批准', async () => {
  const m = makeCtx()
  const session = { id: 'wire-5', header: { cwd: 'D:/Panel' } }
  const state0 = await stateOf(m, session)
  assert.equal(state0.summary.totalMemories, 0)
  assert.equal(state0.summary.activeMemories, 0)
  assert.equal(state0.summary.pendingReviews, 0)
  assert.equal(state0.summary.spaces, state0.spaces.length)
  assert.deepEqual(state0.counts.byStatus, {})
  assert.deepEqual(state0.counts.bySpace, {})

  // A normal write-candidate session creates a semantic candidate.
  for (const cmd of ['attach profile', 'write-space profile', 'write candidates', 'off', 'write candidates']) {
    await invokeCommand(m.commands, 'memory', session, cmd)
  }
  await primeSelection(m, session)
  const onEvent = m.handlers.get('session/event')
  onEvent(session, { type: 'turn/start', seq: 1, data: { turn: 1 } })
  onEvent(session, userEvent('以后都用 pnpm，别用 npm', 2))
  onEvent(session, { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'completed' } } })
  onEvent(session, { type: 'compaction/summary', seq: 4, data: {} })
  let candidateId = null
  assert.ok(await waitFor(async () => {
    const st = await stateOf(m, session)
    const c = st.candidates.find((x) => x.kind === 'semantic')
    if (c) candidateId = c.id
    return Boolean(c)
  }))
  let state1 = await stateOf(m, session)
  // The extraction yields one semantic candidate and one episodic candidate.
  assert.equal(state1.summary.totalMemories, 2)
  assert.equal(state1.summary.activeMemories, 0)
  assert.equal(state1.summary.pendingReviews, 2)
  assert.equal(state1.counts.byStatus.candidate, 2)
  assert.deepEqual(state1.counts.bySpace.profile, { total: 2, active: 0, pending: 2 })
  assert.ok(state1.candidates.some((x) => x.id === candidateId))

  // Create a space through the panel action, including duplicate and invalid paths.
  const created = await postAction(m, { action: 'create-space', id: 'project:panel', kind: 'project', description: '面板验证空间' })
  assert.equal(created.ok, true, JSON.stringify(created))
  assert.equal(created.existed, false)
  assert.equal(created.space.id, 'project:panel')
  const duplicate = await postAction(m, { action: 'create-space', id: 'project:panel', kind: 'project' })
  assert.equal(duplicate.ok, true)
  assert.equal(duplicate.existed, true)
  const invalid = await postAction(m, { action: 'create-space', id: 'bad id', kind: 'project' })
  assert.equal(invalid.ok, false)
  const state2 = await stateOf(m, session)
  assert.ok(state2.spaces.some((space) => space.id === 'project:panel' && space.kind === 'project'))
  assert.equal(state2.summary.spaces, state2.spaces.length)

  // Consolidation is available through the panel and returns structured counts.
  const consolidated = await postAction(m, { action: 'consolidate' })
  assert.equal(consolidated.ok, true)
  for (const field of ['expired', 'proceduresCreated', 'reflectionsCreated', 'retired', 'archived']) {
    assert.equal(typeof consolidated.summary[field], 'number', field)
  }

  // Approve the pending candidate: summaries move atomically with the status change.
  const approved = await postAction(m, { action: 'approve', id: candidateId })
  assert.equal(approved.ok, true, JSON.stringify(approved))
  const state3 = await stateOf(m, session)
  assert.equal(state3.summary.totalMemories, 2)
  assert.equal(state3.summary.activeMemories, 1)
  assert.equal(state3.summary.pendingReviews, 1)
  assert.equal(state3.counts.byStatus.active, 1)
  assert.deepEqual(state3.counts.bySpace.profile, { total: 2, active: 1, pending: 1 })
  assert.ok(state3.memories.some((x) => x.id === candidateId && x.status === 'active'))

  // Bad requests are explicit failures, not silent successes.
  assert.deepEqual(await postAction(m, { action: 'approve', id: 'missing' }), { ok: false, code: 'NOT_FOUND', text: '记忆不存在' })
  assert.equal((await postAction(m, { action: 'nope' })).ok, false)
  assert.equal((await postAction(m, { action: 'approve' })).ok, false)
})


async function selectForTest(m, session, text) {
  const policy = await postAction(m, { action: 'set-session-policy', sessionId: session.id, policy: { readMode: 'on-demand', readSpaces: ['profile'] } })
  assert.equal(policy.ok, true, JSON.stringify(policy))
  const remembered = await invokeCommand(m.commands, 'remember', session, 'profile :: ' + text)
  assert.equal(remembered.kind, 'success', remembered.text)
  const found = await sessionStateOf(m, session.id, text.slice(0, 8))
  assert.ok(found.memories.length >= 1, 'the new memory should be selectable')
  const selected = await postAction(m, { action: 'set-session-selection', sessionId: session.id, memoryIds: [found.memories[0].id] })
  assert.equal(selected.ok, true, JSON.stringify(selected))
  return { chosen: found.memories[0].id, policy }
}

test('W-09 会话 API：按钮改策略并按空间搜索，选定记忆随真实用户消息只注入一次', async () => {
  const m = makeCtx()
  const session = { id: 'wire-session', header: { cwd: 'D:/X' } }
  const initial = await sessionStateOf(m, session.id)
  assert.equal(initial.ok, true)
  assert.equal(initial.policy.readMode, 'off')
  assert.ok(initial.spaces.some((space) => space.id === 'profile'))
  assert.equal(initial.memories.length, 0)
  const { chosen } = await selectForTest(m, session, '用户偏好先给结论，再解释原因')
  const state = await sessionStateOf(m, session.id)
  assert.deepEqual(state.selection.memoryIds, [chosen])
  assert.equal(state.selection.memories[0].id, chosen)
  const onPreStep = m.handlers.get('agent/pre-step')
  const claimed = { id: 'manual-u1', role: 'user', content: [{ type: 'text', text: '请按我的习惯来解释' }], source: { kind: 'user' } }
  const payload = { agent: { session }, messages: [claimed], modelSelection: { provider: 'p', model: 'm' }, turn: 2, step: 1, signal: new AbortController().signal }
  const decision = await onPreStep(payload, async () => ({ kind: 'enter', messages: payload.messages }))
  assert.equal(decision.kind, 'enter')
  assert.equal(decision.messages.length, 2)
  const injected = decision.messages.find((message) => message !== claimed)
  assert.equal(injected.source.kind, 'dsh-selective-memory')
  assert.equal(injected.source.form, 'manual')
  assert.match(injected.content[0].text, /manual\]/)
  assert.deepEqual((await sessionStateOf(m, session.id)).selection.memoryIds, [], '成功的预步骤应消费本轮选择')
  const injections = (await stateOf(m, session)).injections
  assert.equal(injections[0].form, 'manual')
  assert.ok(injections[0].memoryIds.includes(chosen))
  assert.equal((await postAction(m, { action: 'set-session-selection', sessionId: session.id, memoryIds: ['missing'] })).code, 'INVALID_SELECTION')
})

test('W-10 没有真实用户消息的 pre-step 不消耗手动选择；下一条真实用户消息才消费', async () => {
  const m = makeCtx()
  const session = { id: 'wire-session-background', header: { cwd: 'D:/Y' } }
  const { chosen } = await selectForTest(m, session, '用户偏好先结论后细节')
  const onEvent = m.handlers.get('session/event')
  onEvent(session, userEvent('这是一个已经记录的普通问题', 7))
  const onPreStep = m.handlers.get('agent/pre-step')
  const notice = { id: 'auto-notice', role: 'user', content: [{ type: 'text', text: '后台通知' }], source: { kind: 'goal' } }
  const payload = { agent: { session }, messages: [notice], modelSelection: { provider: 'p', model: 'm' }, turn: 3, step: 1, signal: new AbortController().signal }
  const background = await onPreStep(payload, async () => ({ kind: 'enter', messages: payload.messages }))
  assert.equal(background.messages.length, 1)
  assert.equal(background.messages[0], notice, '没有新的人工用户消息时不注入手动选择')
  assert.deepEqual((await sessionStateOf(m, session.id)).selection.memoryIds, [chosen], '后台步骤不能消费选择')
  const real = { id: 'manual-u2', role: 'user', content: [{ type: 'text', text: '现在按我的偏好回答' }], source: { kind: 'user' } }
  const payload2 = { ...payload, messages: [real] }
  const decision = await onPreStep(payload2, async () => ({ kind: 'enter', messages: payload2.messages }))
  assert.ok(decision.messages.some((message) => message.source?.kind === 'dsh-selective-memory' && message.source.form === 'manual'))
  assert.deepEqual((await sessionStateOf(m, session.id)).selection.memoryIds, [], '真实用户消息的预步骤才消费选择')
})

test('W-12 跳过步骤不记注入日志，下一次进入仍能召回', async () => {
  const m = makeCtx()
  const session = { id: 'wire-skip' }
  await invokeCommand(m.commands, 'remember', session, 'profile :: pnpm')
  await invokeCommand(m.commands, 'memory', session, 'attach profile')
  await invokeCommand(m.commands, 'memory', session, 'auto')
  const messages = [{ role: 'user', content: [{ type: 'text', text: 'pnpm' }], source: { kind: 'user' } }]
  const payload = { agent: { session }, messages }
  const step = m.handlers.get('agent/pre-step')
  const skipped = { kind: 'skip' }
  assert.equal(await step(payload, async () => skipped), skipped)
  assert.equal((await stateOf(m, session)).injections.length, 0)
  const result = await step(payload, async () => ({ kind: 'enter', messages }))
  assert.equal(result.messages.length, 2)
  assert.equal((await stateOf(m, session)).injections.length, 1)
  for (const dispose of m.disposers.reverse()) dispose()
})

test('W-13 无 Web 服务时命令和工具可用，服务上线后面板复用同一记忆库', async () => {
  let mount
  const m = makeCtx({ inject(names, fn) {
    assert.deepEqual(names, ['webServer'])
    mount = fn
  } })
  assert.ok(!inject.includes('webServer'))
  assert.equal(m.routes.length, 0)
  const session = { id: 'without-web' }
  const result = await invokeCommand(m.commands, 'remember', session, 'profile :: pnpm')
  assert.equal(result.kind, 'success')
  await invokeCommand(m.commands, 'memory', session, 'attach profile')
  const search = m.tools.find((t) => t.name === 'memory_search')
  const response = await search.execute({ query: 'pnpm' }, { agent: { session } })
  assert.equal(JSON.parse(response).hits.length, 1)
  mount(m.ctx)
  assert.equal(m.routes.length, 4)
  assert.equal((await stateOf(m, session)).summary.totalMemories, 1)
  for (const dispose of m.disposers.reverse()) dispose()
})

if (process.argv[1] && process.argv[1].endsWith('wiring.test.mjs')) { await run('WIRING'); }
