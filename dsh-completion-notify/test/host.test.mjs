/**
 * Host-half wiring tests: the session subscription, the decision pipeline, the
 * single HTTP route, preference persistence, and the per-event cost.
 *
 * Hermetic: a stub context mounts the real runtime, a fake channel stands in for
 * the OS, and preferences are written under a temporary directory that is
 * removed afterwards. Nothing here touches the real `~/.dsh`.
 *
 * Run: node dsh-completion-notify/test/host.test.mjs
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createRuntime } from '../index.js'

/** A session object shaped like the ones the host bus delivers. */
function session(id, options = {}) {
  return {
    header: {
      id,
      cwd: options.cwd ?? 'D:\\work\\demo',
      origin: options.origin,
    },
  }
}

/** A fake delivery channel that records what it was asked to show. */
function fakeChannel() {
  const shown = []
  return {
    shown,
    async show(item) {
      shown.push(item)
      return { ok: true, ms: 1 }
    },
    status() {
      return { mode: 'test', os: 'enabled', lastMs: 1, lastError: undefined }
    },
    dispose() {
      this.disposed = true
    },
  }
}

/** A stub plugin context capturing every registration the runtime makes. */
function stubContext(options = {}) {
  const listeners = new Map()
  const disposers = []
  const routes = []
  const ctx = {
    logger: { warn() {}, info() {}, debug() {} },
    get(name) {
      if (name === 'sessionTitle') {
        return {
          get(entry) {
            const title = options.titles?.[entry?.header?.id]
            return title === undefined ? undefined : { title }
          },
        }
      }
      if (name === 'workingDirectory' && typeof options.workingDirectory === 'function') {
        return {
          get(entry) {
            return options.workingDirectory(entry)
          },
        }
      }
      return undefined
    },
    on(name, listener) {
      const list = listeners.get(name) ?? []
      list.push(listener)
      listeners.set(name, list)
      return () => {
        const index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
      }
    },
    effect(callback) {
      const disposer = callback()
      if (typeof disposer === 'function') disposers.push(disposer)
      return disposer
    },
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
    emit(name, ...args) {
      for (const listener of [...(listeners.get(name) ?? [])]) listener.apply(undefined, args)
    },
    listeners,
    routes,
    disposers,
  }
  return ctx
}

/** A minimal request: an EventEmitter with a socket and headers. */
function request({ method = 'GET', headers = {}, body = undefined, remoteAddress = '127.0.0.1' } = {}) {
  const req = new EventEmitter()
  req.method = method
  req.headers = { host: '127.0.0.1:12094', ...headers }
  req.socket = { remoteAddress }
  req.destroy = () => {}
  if (body !== undefined) {
    setImmediate(() => {
      req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
      req.emit('end')
    })
  } else if (method === 'POST') {
    setImmediate(() => req.emit('end'))
  }
  return req
}

/** A minimal response capturing status and payload. */
function response() {
  const res = {
    statusCode: 0,
    headers: {},
    payload: undefined,
    writeHead(status, headers) {
      res.statusCode = status
      res.headers = headers ?? {}
    },
    end(text = '') {
      try {
        res.payload = JSON.parse(text)
      } catch {
        res.payload = text
      }
    },
  }
  return res
}

/** Mount one runtime and return its handles plus a temp prefs path. */
async function mount(options = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-completion-notify-'))
  const ctx = stubContext(options)
  const channel = fakeChannel()
  const runtime = createRuntime(ctx, { channel, prefsPath: path.join(dir, 'prefs.json') })
  const route = ctx.routes[0]
  return {
    ctx,
    channel,
    runtime,
    route,
    dir,
    async call(req) {
      const res = response()
      let done
      const finished = new Promise((resolve) => {
        done = resolve
      })
      const end = res.end
      res.end = (text = '') => {
        end(text)
        done()
      }
      const timer = setTimeout(done, 2_000)
      const pending = route.handler(req, res)
      if (pending !== undefined && typeof pending.then === 'function') await pending
      await finished
      clearTimeout(timer)
      return res
    },
    async cleanup() {
      runtime.dispose()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

/** Wait for the fire-and-forget delivery chain to reach the fake channel. */
function settle() {
  return new Promise((resolve) => setImmediate(resolve))
}

test('a finished turn becomes one toast titled with the session', async () => {
  const mounted = await mount({ titles: { 'session-a': '优化安装文档' } })
  try {
    mounted.ctx.emit('session/event', session('session-a'), { type: 'turn/start', time: Date.now(), data: { turn: 1 } })
    mounted.ctx.emit('session/event', session('session-a'), {
      type: 'turn/end',
      time: Date.now() + 1000,
      data: { turn: 1, reason: { kind: 'completed' } },
    })
    await settle()

    assert.equal(mounted.channel.shown.length, 1)
    const toast = mounted.channel.shown[0]
    assert.equal(toast.title, '「优化安装文档」任务完成')
    assert.match(toast.body, /回到 DSH/u)
    assert.equal(toast.tag, 'done')
    assert.equal(toast.group, 'digest')
  } finally {
    await mounted.cleanup()
  }
})

test('an unknown session still gets a usable label', async () => {
  const mounted = await mount()
  try {
    mounted.ctx.emit('session/event', session('session-xyz'), {
      type: 'turn/end',
      time: Date.now(),
      data: { turn: 1, reason: { kind: 'error', error: { message: 'connection reset' } } },
    })
    await settle()
    const toast = mounted.channel.shown[0]
    assert.equal(toast.title, '「demo」任务出错')
    assert.equal(toast.body, 'connection reset')
  } finally {
    await mounted.cleanup()
  }
})

test('a moved Session uses workingDirectory for its fallback label', async () => {
  const mounted = await mount({
    workingDirectory(entry) {
      return entry?.header?.id === 'session-a' ? 'D:\\after-move\\renamed-project' : undefined
    },
  })
  try {
    mounted.ctx.emit('session/event', session('session-a'), {
      type: 'turn/end',
      time: Date.now(),
      data: { turn: 1, reason: { kind: 'completed' } },
    })
    await settle()
    assert.equal(mounted.channel.shown[0].title, '「renamed-project」任务完成')
  } finally {
    await mounted.cleanup()
  }
})

test('a session in front of the user suppresses completions but not approvals', async () => {
  const mounted = await mount({ titles: { 'session-a': '演示' } })
  try {
    await mounted.call(
      request({ method: 'POST', body: { op: 'client.state', clientId: 'c1', visible: true, focused: true, sessionId: 'session-a' } }),
    )

    mounted.ctx.emit('session/event', session('session-a'), {
      type: 'turn/end',
      time: Date.now(),
      data: { turn: 1, reason: { kind: 'completed' } },
    })
    await settle()
    assert.equal(mounted.channel.shown.length, 0)
    assert.equal(mounted.runtime.snapshot().recent[0].reason, 'watching')

    mounted.ctx.emit('session/event', session('session-a'), {
      type: 'approval/asked',
      time: Date.now() + 1,
      data: { id: 'approval-1', toolName: 'pwsh', reason: 'runs a command' },
    })
    await settle()
    assert.equal(mounted.channel.shown.length, 1)
    assert.equal(mounted.channel.shown[0].title, '「演示」等你授权')

    // A hidden page (or a second tab in the background) must not count as watching.
    await mounted.call(
      request({ method: 'POST', body: { op: 'client.state', clientId: 'c1', visible: false, focused: true, sessionId: 'session-a' } }),
    )
    mounted.ctx.emit('session/event', session('session-a'), {
      type: 'turn/end',
      time: Date.now() + 20_000,
      data: { turn: 2, reason: { kind: 'completed' } },
    })
    await settle()
    assert.equal(mounted.channel.shown.length, 2)
  } finally {
    await mounted.cleanup()
  }
})

test('the same (session, category) twice in the window is delivered once', async () => {
  const mounted = await mount()
  try {
    const at = Date.now()
    for (const offset of [0, 2_000]) {
      mounted.ctx.emit('session/event', session('session-a'), {
        type: 'turn/end',
        time: at + offset,
        data: { turn: 1 + offset, reason: { kind: 'completed' } },
      })
    }
    await settle()
    assert.equal(mounted.channel.shown.length, 1)
    assert.equal(mounted.runtime.snapshot().recent[0].reason, 'duplicate')
  } finally {
    await mounted.cleanup()
  }
})

test('two completions inside the window collapse into one digest toast', async () => {
  const mounted = await mount({ titles: { 'session-a': '修复登录', 'session-b': '整理文档' } })
  try {
    const at = Date.now()
    mounted.ctx.emit('session/event', session('session-a'), { type: 'turn/end', time: at, data: { turn: 1, reason: { kind: 'completed' } } })
    await settle()
    mounted.ctx.emit('session/event', session('session-b'), { type: 'turn/end', time: at + 500, data: { turn: 1, reason: { kind: 'completed' } } })
    await settle()

    assert.equal(mounted.channel.shown.length, 2)
    assert.equal(mounted.channel.shown[1].title, '2 个会话已完成')
    assert.match(mounted.channel.shown[1].body, /修复登录、整理文档/u)
    assert.deepEqual(mounted.channel.shown[1].group, 'digest')
  } finally {
    await mounted.cleanup()
  }
})

test('an approval reminder is cancelled by its decision', async () => {
  const mounted = await mount()
  try {
    mounted.ctx.emit('session/event', session('session-a'), {
      type: 'approval/asked',
      time: Date.now(),
      data: { id: 'approval-1', toolName: 'pwsh' },
    })
    await settle()
    assert.equal(mounted.runtime.snapshot().pendingApprovals, 1)

    mounted.ctx.emit('session/event', session('session-a'), {
      type: 'approval/decided',
      time: Date.now() + 1,
      data: { id: 'approval-1', outcome: 'allowed-once' },
    })
    await settle()
    assert.equal(mounted.runtime.snapshot().pendingApprovals, 0)
  } finally {
    await mounted.cleanup()
  }
})

test('DSH 0.4 scoped carrier carries no agent; a user question still resolves its Session from the payload', async () => {
  const mounted = await mount({ titles: { 'session-a': '演示' } })
  try {
    const agent = { session: session('session-a') }
    let delegated = 0
    for (const listener of mounted.ctx.listeners.get('user-questions/request') ?? []) {
      // DSH 0.4's Scoped<Agent> carrier is routing-only and exposes no
      // properties. The request payload is the authoritative Agent source.
      const request = { agent, questions: [{ id: 'q1', question: '用哪个分支？' }] }
      const answer = await listener.call({}, request, async () => {
        delegated += 1
        return { answers: [] }
      })
      assert.deepEqual(answer, { answers: [] })
    }
    await settle()
    assert.equal(delegated, 1)
    assert.equal(mounted.channel.shown.length, 1)
    assert.equal(mounted.channel.shown[0].title, '「演示」等你回答')
    assert.equal(mounted.channel.shown[0].body, '用哪个分支？')
  } finally {
    await mounted.cleanup()
  }
})

test('the route reports a snapshot and refuses non-loopback callers', async () => {
  const mounted = await mount()
  try {
    const ok = await mounted.call(request({ method: 'GET' }))
    assert.equal(ok.statusCode, 200)
    assert.equal(ok.headers['cache-control'], 'no-store')
    assert.equal(ok.payload.prefs.enabled, true)
    assert.equal(ok.payload.prefsExists, false)
    assert.equal(ok.payload.health.mode, 'test')

    const rebinding = await mounted.call(request({ method: 'GET', headers: { origin: 'http://evil.example' } }))
    assert.equal(rebinding.statusCode, 403)

    const remote = await mounted.call(request({ method: 'GET', remoteAddress: '10.0.0.2' }))
    assert.equal(remote.statusCode, 403)

    const wrongMethod = await mounted.call(request({ method: 'PUT' }))
    assert.equal(wrongMethod.statusCode, 405)
  } finally {
    await mounted.cleanup()
  }
})

test('preferences round-trip through the route and land on disk', async () => {
  const mounted = await mount()
  try {
    const saved = await mounted.call(
      request({
        method: 'POST',
        body: { op: 'prefs.set', prefs: { enabled: false, categories: { subagent: true }, quietHours: { enabled: true, from: '23:00', to: '07:00' } } },
      }),
    )
    assert.equal(saved.statusCode, 200)
    assert.equal(saved.payload.prefs.enabled, false)
    assert.equal(saved.payload.prefs.categories.subagent, true)
    assert.equal(saved.payload.prefs.revision, 1)

    mounted.runtime.flush()
    const onDisk = JSON.parse(await readFile(path.join(mounted.dir, 'prefs.json'), 'utf8'))
    assert.equal(onDisk.enabled, false)
    assert.equal(onDisk.categories.subagent, true)

    const snapshot = await mounted.call(request({ method: 'GET' }))
    assert.equal(snapshot.payload.prefsExists, true)
    assert.equal(snapshot.payload.persisted, true)
  } finally {
    await mounted.cleanup()
  }
})

test('the 1.0 browser preference migrates exactly once', async () => {
  const mounted = await mount()
  try {
    const first = await mounted.call(request({ method: 'POST', body: { op: 'migrate', prefs: { enabled: false } } }))
    assert.equal(first.payload.applied, true)
    assert.equal(first.payload.prefs.enabled, false)

    const second = await mounted.call(request({ method: 'POST', body: { op: 'migrate', prefs: { enabled: true } } }))
    assert.equal(second.payload.applied, false)
    assert.equal(second.payload.prefs.enabled, false)
  } finally {
    await mounted.cleanup()
  }
})

test('the route validates its input', async () => {
  const mounted = await mount()
  try {
    const badJson = await mounted.call(request({ method: 'POST', body: '{not json' }))
    assert.equal(badJson.statusCode, 400)

    const huge = await mounted.call(request({ method: 'POST', body: { op: 'prefs.set', pad: 'x'.repeat(16 * 1024) } }))
    assert.equal(huge.statusCode, 413)

    const unknown = await mounted.call(request({ method: 'POST', body: { op: 'nope' } }))
    assert.equal(unknown.statusCode, 400)
    assert.equal(unknown.payload.error.code, 'unknown-op')

    const noClient = await mounted.call(request({ method: 'POST', body: { op: 'client.state' } }))
    assert.equal(noClient.statusCode, 400)
  } finally {
    await mounted.cleanup()
  }
})

test('the sample button reports the real delivery result', async () => {
  const mounted = await mount()
  try {
    const result = await mounted.call(request({ method: 'POST', body: { op: 'test' } }))
    assert.equal(result.statusCode, 200)
    assert.equal(result.payload.ok, true)
    assert.equal(result.payload.health.mode, 'test')
    assert.equal(mounted.channel.shown.at(-1).tag, 'sample')
    assert.equal(mounted.runtime.snapshot().recent[0].category, 'test')
  } finally {
    await mounted.cleanup()
  }
})

test('an English page gets English toasts', async () => {
  const mounted = await mount({ titles: { 'session-a': 'demo' } })
  try {
    await mounted.call(
      request({ method: 'POST', body: { op: 'client.state', clientId: 'c1', visible: false, focused: false, sessionId: 'session-b', lang: 'en' } }),
    )
    mounted.ctx.emit('session/event', session('session-a'), {
      type: 'turn/end',
      time: Date.now(),
      data: { turn: 1, reason: { kind: 'completed' } },
    })
    await settle()
    assert.equal(mounted.channel.shown[0].title, '“demo” finished')
  } finally {
    await mounted.cleanup()
  }
})

test('disposal releases subscriptions, timers and the channel', async () => {
  const mounted = await mount()
  try {
    assert.equal(mounted.ctx.listeners.get('session/event').length, 1)
    mounted.runtime.dispose()
    assert.equal(mounted.channel.disposed, true)
    assert.equal(mounted.runtime.snapshot().pendingApprovals, 0)
  } finally {
    await mounted.cleanup()
  }
})

test('an approval inside the turn does not eat the duration', async () => {
  const mounted = await mount({ titles: { 'session-a': '演示' } })
  try {
    const at = Date.now()
    mounted.ctx.emit('session/event', session('session-a'), { type: 'turn/start', time: at, data: { turn: 1 } })
    mounted.ctx.emit('session/event', session('session-a'), {
      type: 'approval/asked',
      time: at + 1_000,
      data: { id: 'approval-1', toolName: 'pwsh' },
    })
    await settle()
    mounted.ctx.emit('session/event', session('session-a'), {
      type: 'turn/end',
      time: at + 2_000,
      data: { turn: 1, reason: { kind: 'completed' } },
    })
    await settle()
    const toast = mounted.channel.shown.at(-1)
    assert.equal(toast.title, '「演示」任务完成')
    assert.equal(toast.body, '用时 2 秒，回到 DSH 查看。')
  } finally {
    await mounted.cleanup()
  }
})

test('5000 irrelevant events cost almost nothing', async () => {
  const mounted = await mount()
  try {
    const listener = mounted.ctx.listeners.get('session/event')[0]
    const sample = session('session-a')
    const events = []
    for (let index = 0; index < 5000; index += 1) {
      events.push({ type: 'assistant/message', time: index, data: { turn: 1, step: 1, message: {}, stream: [] } })
    }
    const started = process.hrtime.bigint()
    for (const event of events) listener(sample, event)
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6
    assert.equal(mounted.channel.shown.length, 0)
    assert.ok(elapsedMs < 100, `5000 events took ${elapsedMs.toFixed(2)} ms`)
  } finally {
    await mounted.cleanup()
  }
})
