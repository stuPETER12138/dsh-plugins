/**
 * Host half of the Completion Notify bundle.
 *
 * The host is the only half that can be trusted to notice a finished turn: the
 * page may be hidden, occluded, or closed, which is exactly when a notification
 * matters. So detection, the decision, and OS delivery all live here; the
 * browser half only draws the settings row and reports which Session the user
 * is looking at.
 *
 * This module is the wiring layer and deliberately holds no rules of its own:
 *  - `./core.js`        — pure classification, preferences, decisions, copy;
 *  - `./deliver.js`     — the platform channel (Windows keeps a warm helper);
 *  - `./client.js`      — the settings row and the focus reporter.
 *
 * One subscription (`session/event`), one waterfall observer
 * (`user-questions/request`), one route (`/completion-notify`), one preference
 * file. Anything that would need a second source of truth belongs in `core.js`
 * as a pure function instead.
 *
 * @module @local/dsh-completion-notify
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'

import {
  COALESCE_MS,
  classify,
  compose,
  composeDigest,
  defaultPrefs,
  dedupeKey,
  inQuietHours,
  isCompletionCategory,
  migrateLegacy,
  normalizePrefs,
  plan,
  resolveLabel,
  toastIdentity,
} from './core.js'
import { createChannel } from './deliver.js'

/** The single HTTP endpoint this plugin owns. */
const ROUTE = '/completion-notify'

/** A preference document is a few hundred bytes; anything larger is a mistake. */
const MAX_BODY_BYTES = 8 * 1024

/** A client that has not reported for this long no longer counts as "watching". */
const CLIENT_TTL_MS = 150_000

/** Bounded state: every map here has a cap so a long-lived host cannot grow. */
const MAX_CLIENTS = 8
const MAX_LABELS = 64
const MAX_TURNS = 64
const MAX_DEDUPE = 64
const MAX_PENDING = 32
const HISTORY_LIMIT = 20

/** A turn that started longer ago than this cannot explain a duration. */
const MAX_TURN_MS = 2 * 60 * 60 * 1000

/** Coalesced preference writes into one file replacement. */
const PERSIST_DEBOUNCE_MS = 300

/** The sample a user triggers from the settings row. */
const SAMPLE = Object.freeze({
  zh: { title: '「示例会话」任务完成', body: '通知已开启：任务完成时会这样提醒你。' },
  en: { title: '“Example session” finished', body: 'Notifications are on: this is what a finished turn looks like.' },
})

// ── HTTP plumbing ─────────────────────────────────────────────────────────

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } })
}

/** True for a host name that is this machine's loopback interface. */
function isLoopbackHost(value) {
  if (typeof value !== 'string' || value === '') return false
  const raw = value.startsWith('[') ? value.slice(1, value.indexOf(']')) : value.split(':')[0]
  const host = raw.toLowerCase()
  if (host === 'localhost' || host === '::1') return true
  // A literal IPv4 in 127/8 only: `127.0.0.1.attacker.com` also starts with "127.".
  const parts = host.split('.')
  return parts.length === 4 && parts[0] === '127' && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

/**
 * Answer only loopback callers. A loopback peer is not enough on its own: a page
 * on a rebinding domain also connects to 127.0.0.1, so the `Host` header and a
 * present `Origin` must be loopback too.
 */
function isLoopback(req) {
  const address = req.socket?.remoteAddress
  if (typeof address !== 'string') return false
  const peer = (address.startsWith('::ffff:') ? address.slice(7) : address).split('%')[0]
  if (!(peer === '::1' || peer.startsWith('127.'))) return false
  if (!isLoopbackHost(req.headers.host)) return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  try {
    return isLoopbackHost(new URL(origin).host)
  } catch {
    return false
  }
}

/** A bounded JSON request body; anything larger or malformed rejects. */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        const error = new Error(`request body is larger than ${MAX_BODY_BYTES} bytes`)
        error.status = 413
        reject(error)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        const error = new Error('request body is not valid JSON')
        error.status = 400
        reject(error)
      }
    })
    req.on('error', (error) => reject(error))
  })
}

// ── storage ───────────────────────────────────────────────────────────────

/** The Harness home: `DSH_HOME`, else the profile directory's grandparent. */
function dshHome() {
  const profileDir = process.env.DSH_PROFILE_DIR
  const home =
    process.env.DSH_HOME ||
    (profileDir ? dirname(dirname(profileDir)) : '') ||
    join(process.env.USERPROFILE ?? process.env.HOME ?? '', '.dsh')
  return isAbsolute(home) ? home : undefined
}

/** Where the preferences live; `undefined` when no home can be resolved. */
function prefsPath() {
  const home = dshHome()
  return home === undefined ? undefined : join(home, 'cache', 'dsh-completion-notify', 'prefs.json')
}

function sessionIdOf(session) {
  const id = session?.header?.id ?? session?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

/** The durable title, without folding a log when the service is absent. */
function readSessionTitle(ctx, session) {
  try {
    const titles = typeof ctx?.get === 'function' ? ctx.get('sessionTitle') : undefined
    const snapshot = typeof titles?.get === 'function' ? titles.get(session) : undefined
    if (typeof snapshot?.title === 'string') return snapshot.title
  } catch {
    /* a title is a nicety, never a requirement */
  }
  return ''
}

/**
 * The Session's current working directory. Since DSH 0.4 the header names the
 * original project while `workingDirectory` owns later Host-requested moves;
 * keep the header as a fallback for isolated tests and reduced profiles.
 */
function readSessionCwd(ctx, session) {
  try {
    const workingDirectory = typeof ctx?.get === 'function' ? ctx.get('workingDirectory') : undefined
    const cwd = typeof workingDirectory?.get === 'function' ? workingDirectory.get(session) : undefined
    if (typeof cwd === 'string' && cwd !== '') return cwd
  } catch {
    /* a label fallback must never prevent a notification */
  }
  return session?.header?.cwd
}

// ── runtime ───────────────────────────────────────────────────────────────

/**
 * One host lifecycle: state, subscriptions, route, delivery.
 *
 * Exported (not just constructed inside {@link apply}) so the wiring tests can
 * inject a fake channel and drive real session events through it.
 */
export class Runtime {
  #ctx
  #logger
  #channel
  #file
  #turnStarts = new Map()
  #labels = new Map()
  #labelOwners = new Map()
  #dedupe = new Map()
  #clients = new Map()
  #pending = new Map()
  #history = []
  #digest = { openAt: undefined, count: 0, labels: [] }
  #writeTimer = null
  #disposed = false
  #prefs = defaultPrefs()
  #prefsExists = false
  #persisted = true

  /**
   * @param ctx - the host plugin context.
   * @param options - `{ channel }`, injected by the tests.
   */
  constructor(ctx, options = {}) {
    this.#ctx = ctx
    this.#logger = ctx?.logger ?? console
    this.#channel = options.channel ?? createChannel({ logger: this.#logger })
    this.#file = options.prefsPath === undefined ? prefsPath() : options.prefsPath
    this.#load()
  }

  // ── state the tests and the route read ─────────────────────────────────

  /** The normalized preferences (a live object; callers must not mutate it). */
  get prefs() {
    return this.#prefs
  }

  /** The host logger this runtime writes to. */
  get logger() {
    return this.#logger
  }

  /** The channel health the settings row shows. */
  health() {
    return this.#channel.status()
  }

  /** Everything `GET /completion-notify` answers. */
  snapshot() {
    return {
      prefs: this.#prefs,
      prefsExists: this.#prefsExists,
      persisted: this.#persisted,
      health: this.#channel.status(),
      clients: this.#clients.size,
      pendingApprovals: this.#pending.size,
      digest: { count: this.#digest.count, openAt: this.#digest.openAt ?? null },
      // Deliveries resolve asynchronously, so the ring is not stored in clock
      // order; the row reads it newest-first.
      recent: [...this.#history].sort((left, right) => right.at - left.at).slice(0, 10),
    }
  }

  // ── preferences ────────────────────────────────────────────────────────

  #load() {
    if (this.#file === undefined) {
      this.#persisted = false
      return
    }
    try {
      this.#prefs = normalizePrefs(JSON.parse(readFileSync(this.#file, 'utf8')))
      this.#prefsExists = true
    } catch (error) {
      if (error?.code === 'ENOENT') {
        // No file yet is the normal first run, not a failure.
        this.#prefsExists = false
      } else {
        this.#persisted = false
        this.#warn(`could not read preferences: ${String(error)}`)
      }
    }
  }

  /** Merge one untrusted preference document and persist it. */
  applyPrefs(raw) {
    const next = normalizePrefs(raw)
    next.revision = this.#prefs.revision + 1
    this.#prefs = next
    this.#prefsExists = true
    this.#scheduleSave()
    return next
  }

  /** Adopt a 1.0 browser preference once, only while no file exists. */
  migrate(raw) {
    if (this.#prefsExists) return false
    const candidate = migrateLegacy(raw)
    if (candidate === undefined) return false
    this.applyPrefs(candidate)
    this.flush()
    return true
  }

  #scheduleSave() {
    if (this.#writeTimer !== null) return
    this.#writeTimer = setTimeout(() => {
      this.#writeTimer = null
      this.flush()
    }, PERSIST_DEBOUNCE_MS)
    this.#writeTimer.unref?.()
  }

  /** Write the preference file atomically (temporary file + rename). */
  flush() {
    if (this.#file === undefined) {
      this.#persisted = false
      return
    }
    try {
      mkdirSync(dirname(this.#file), { recursive: true })
      const temporary = `${this.#file}.tmp`
      writeFileSync(temporary, `${JSON.stringify(this.#prefs, null, 2)}\n`, 'utf8')
      renameSync(temporary, this.#file)
      this.#persisted = true
    } catch (error) {
      this.#persisted = false
      this.#warn(`could not write preferences: ${String(error)}`)
    }
  }

  // ── clients (the browser half's focus reports) ──────────────────────────

  /** Record what one page says about itself, replacing its previous report. */
  reportClient(payload) {
    const clientId = typeof payload?.clientId === 'string' ? payload.clientId.slice(0, 64) : ''
    if (clientId === '') return false
    if (this.#clients.size >= MAX_CLIENTS && !this.#clients.has(clientId)) {
      const oldest = [...this.#clients.entries()].sort((a, b) => a[1].at - b[1].at)[0]
      if (oldest !== undefined) this.#clients.delete(oldest[0])
    }
    this.#clients.set(clientId, {
      visible: payload.visible === true,
      focused: payload.focused === true,
      sessionId: typeof payload.sessionId === 'string' && payload.sessionId !== '' ? payload.sessionId : undefined,
      lang: payload.lang === 'en' ? 'en' : 'zh',
      at: Date.now(),
    })
    return true
  }

  /** Forget one page (it sent `pagehide`). */
  forgetClient(clientId) {
    return typeof clientId === 'string' ? this.#clients.delete(clientId) : false
  }

  /** True while a live page shows exactly this Session in front of the user. */
  #watching(sessionId) {
    const now = Date.now()
    let watching = false
    for (const [id, client] of this.#clients) {
      if (now - client.at > CLIENT_TTL_MS) {
        this.#clients.delete(id)
        continue
      }
      if (client.visible && client.focused && client.sessionId === sessionId) watching = true
    }
    return watching
  }

  /** The language the last reporting page uses; `zh` until one speaks. */
  #lang() {
    for (const client of this.#clients.values()) {
      if (client.lang === 'en') return 'en'
    }
    return 'zh'
  }

  // ── session facts ──────────────────────────────────────────────────────

  /**
   * Fold one session event into a notification decision.
   *
   * Called for every event of every session, so the first thing it does is let
   * {@link classify} reject the 60-plus event types that cannot notify.
   */
  onSessionEvent(session, event) {
    const fact = classify(event, session?.header)
    if (fact === undefined) return
    const sessionId = sessionIdOf(session)
    if (fact.turnStart === true) {
      if (sessionId !== undefined) this.#rememberTurn(sessionId, fact)
      return
    }
    if (fact.clearApproval !== undefined) {
      this.#clearPending(fact.clearApproval)
      return
    }
    if (sessionId === undefined) return
    // An approval cannot outlive the turn that asked for it.
    if (isCompletionCategory(fact.category)) this.#clearPendingFor(sessionId)
    const label = this.#labelFor(session, sessionId)
    this.#decide(fact, sessionId, label, fact.at ?? Date.now())
  }

  /** A user question blocks the turn exactly like an approval does. */
  onQuestion(request) {
    // DSH 0.4 scoped dispatch uses a routing-only carrier: the payload carries
    // the real Agent and its Session, not `this.agent`.
    const session = request?.agent?.session
    const sessionId = sessionIdOf(session)
    if (sessionId === undefined) return
    const first = Array.isArray(request?.questions) ? request.questions[0] : undefined
    const label = this.#labelFor(session, sessionId)
    this.#decide(
      {
        category: 'question',
        at: Date.now(),
        questionId: typeof first?.id === 'string' ? first.id : sessionId,
        detail: typeof first?.question === 'string' ? first.question : '',
      },
      sessionId,
      label,
      Date.now(),
    )
  }

  #rememberTurn(sessionId, fact) {
    if (this.#turnStarts.size >= MAX_TURNS && !this.#turnStarts.has(sessionId)) this.#turnStarts.clear()
    this.#turnStarts.set(sessionId, { at: fact.at, turn: fact.turn })
  }

  /** How long the turn that just ended took, when the start is still known. */
  #durationOf(sessionId, fact) {
    if (!isCompletionCategory(fact.category)) return undefined
    const start = this.#turnStarts.get(sessionId)
    if (start === undefined) return undefined
    if (fact.turn === undefined || start.turn === undefined || fact.turn !== start.turn) return undefined
    this.#turnStarts.delete(sessionId)
    const elapsed = fact.at - start.at
    return elapsed > 0 && elapsed < MAX_TURN_MS ? elapsed : undefined
  }

  /** Resolve (and cache) the label a session's notifications carry. */
  #labelFor(session, sessionId) {
    const cached = this.#labels.get(sessionId)
    if (cached !== undefined) return cached
    if (this.#labels.size >= MAX_LABELS) {
      this.#labels.clear()
      this.#labelOwners.clear()
    }
    const taken = new Set(this.#labelOwners.keys())
    const label = resolveLabel(
      { title: readSessionTitle(this.#ctx, session), cwd: readSessionCwd(this.#ctx, session), id: sessionId },
      taken,
    )
    this.#labels.set(sessionId, label)
    this.#labelOwners.set(label, sessionId)
    return label
  }

  // ── the decision path ──────────────────────────────────────────────────

  #decide(fact, sessionId, label, at) {
    fact.sessionId = sessionId
    const now = new Date(at)
    const quiet = inQuietHours(this.#prefs, now.getHours(), now.getMinutes())
    const key = dedupeKey(sessionId, fact.category)
    const decision = plan(fact, {
      prefs: this.#prefs,
      at,
      quiet,
      watching: this.#watching(sessionId),
      lastShownAt: this.#dedupe.get(key),
      digestOpenAt: this.#digest.openAt,
    })

    if (decision.deliver === 'skip') {
      this.#record({ at, category: fact.category, label, reason: decision.reason, delivered: false })
      return
    }

    if (fact.category === 'approval' && fact.approvalId !== undefined) {
      this.#trackApproval(fact, sessionId, label, at)
    }

    const lang = this.#lang()
    if (decision.deliver === 'digest') {
      this.#digest.count += 1
      // The body lists a few names; keep the window's label list bounded.
      this.#digest.labels = [...this.#digest.labels, label].slice(-6)
      const text = composeDigest(this.#digest.count, this.#digest.labels, lang)
      void this.#deliver({ ...text, tag: 'done', group: 'digest' }, { at, category: 'completed', label, reason: 'coalesced' })
      this.#dedupe.set(key, at)
      return
    }

    if (fact.category === 'completed') {
      this.#digest = { openAt: at, count: 1, labels: [label] }
    } else if (now.getTime() - (this.#digest.openAt ?? 0) > COALESCE_MS) {
      this.#digest = { openAt: undefined, count: 0, labels: [] }
    }

    const text = compose(fact, label, { lang, durationMs: this.#durationOf(sessionId, fact) })
    void this.#deliver(
      { ...text, ...toastIdentity(fact), silent: decision.silent },
      { at, category: fact.category, label, reason: decision.reason },
    )
    this.#dedupe.set(key, at)
    if (this.#dedupe.size > MAX_DEDUPE) this.#dedupe.clear()
  }

  // ── approvals ──────────────────────────────────────────────────────────

  #trackApproval(fact, sessionId, label, at) {
    const minutes = this.#prefs.approvalReminder.minutes
    if (this.#prefs.approvalReminder.enabled !== true) return
    if (this.#pending.size >= MAX_PENDING) {
      const oldest = [...this.#pending.entries()].sort((a, b) => a[1].at - b[1].at)[0]
      if (oldest !== undefined) this.#clearPending(oldest[0])
    }
    const timer = setTimeout(() => this.#remind(fact.approvalId), Math.max(1, minutes) * 60_000)
    timer.unref?.()
    this.#pending.set(fact.approvalId, { sessionId, label, at, timer, fact })
  }

  /** One repeat for an approval nobody answered; it replaces the first toast. */
  #remind(approvalId) {
    const entry = this.#pending.get(approvalId)
    if (entry === undefined || this.#disposed) return
    this.#pending.delete(approvalId)
    if (this.#prefs.enabled !== true || this.#prefs.categories.approval !== true) return
    if (this.#watching(entry.sessionId)) {
      // The user has that session in front of them; the request is visible.
      return
    }
    const lang = this.#lang()
    const text = compose(entry.fact, entry.label, { lang, reminder: true })
    void this.#deliver(
      { ...text, ...toastIdentity(entry.fact), silent: inQuietHours(this.#prefs, new Date().getHours(), new Date().getMinutes()) },
      { at: Date.now(), category: 'approval', label: entry.label, reason: 'reminder' },
    )
  }

  #clearPending(approvalId) {
    const entry = this.#pending.get(approvalId)
    if (entry === undefined) return
    clearTimeout(entry.timer)
    this.#pending.delete(approvalId)
  }

  /** Drop every approval reminder that belongs to one session. */
  #clearPendingFor(sessionId) {
    for (const [approvalId, entry] of this.#pending) {
      if (entry.sessionId !== sessionId) continue
      clearTimeout(entry.timer)
      this.#pending.delete(approvalId)
    }
  }

  // ── delivery and history ───────────────────────────────────────────────

  async #deliver(item, meta) {
    if (this.#disposed) return
    let result
    try {
      result = await this.#channel.show(item)
    } catch (error) {
      result = { ok: false, reason: 'exception', error: String(error) }
    }
    this.#record({
      at: meta.at,
      category: meta.category,
      label: meta.label,
      reason: result.ok === true ? meta.reason : (result.reason ?? 'delivery-failed'),
      delivered: result.ok === true,
      ms: result.ms,
    })
  }

  #record(entry) {
    this.#history.unshift(entry)
    if (this.#history.length > HISTORY_LIMIT) this.#history.length = HISTORY_LIMIT
  }

  /** One sample toast for the settings row, reporting the real delivery result. */
  async sendSample() {
    const lang = this.#lang()
    const sample = SAMPLE[lang]
    const started = Date.now()
    const result = await this.#channel.show({ ...sample, tag: 'sample', group: 'sample' })
    const ms = result.ms ?? Date.now() - started
    this.#record({
      at: started,
      category: 'test',
      label: lang === 'en' ? 'Example session' : '示例会话',
      reason: result.ok === true ? 'ok' : (result.reason ?? 'delivery-failed'),
      delivered: result.ok === true,
      ms,
    })
    return { ok: result.ok === true, ms, reason: result.reason, health: this.#channel.status() }
  }

  // ── the route ──────────────────────────────────────────────────────────

  /** `GET` returns the snapshot; `POST` takes one operation per request. */
  async handleRoute(req, res) {
    if (!isLoopback(req)) {
      sendError(res, 403, 'forbidden', 'this route answers loopback callers only')
      return
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      sendJson(res, 200, this.snapshot())
      return
    }
    if (req.method !== 'POST') {
      sendError(res, 405, 'method-not-allowed', 'use GET or POST')
      return
    }
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      sendError(res, error?.status ?? 400, 'bad-request', String(error?.message ?? error))
      return
    }
    const op = body?.op
    switch (op) {
      case 'client.state': {
        const ok = this.reportClient(body)
        sendJson(res, ok ? 200 : 400, ok ? { ok: true } : { error: { code: 'bad-client', message: 'clientId is required' } })
        return
      }
      case 'client.bye': {
        this.forgetClient(body?.clientId)
        sendJson(res, 200, { ok: true })
        return
      }
      case 'prefs.set': {
        const prefs = this.applyPrefs(body?.prefs)
        sendJson(res, 200, { ok: true, prefs, persisted: this.#persisted })
        return
      }
      case 'migrate': {
        const applied = this.migrate(body?.prefs)
        sendJson(res, 200, { ok: true, applied, prefs: this.#prefs })
        return
      }
      case 'test': {
        sendJson(res, 200, await this.sendSample())
        return
      }
      default:
        sendError(res, 400, 'unknown-op', `unknown op ${JSON.stringify(op)}`)
    }
  }

  // ── lifecycle ──────────────────────────────────────────────────────────

  #warn(message) {
    try {
      this.#logger?.warn?.(`[completion-notify] ${message}`)
    } catch {
      /* logging must never break a notification */
    }
  }

  /** Release every timer, the notifier helper, and any pending preference write. */
  dispose() {
    if (this.#disposed) return
    this.#disposed = true
    if (this.#writeTimer !== null) {
      clearTimeout(this.#writeTimer)
      this.#writeTimer = null
      this.flush()
    }
    for (const entry of this.#pending.values()) clearTimeout(entry.timer)
    this.#pending.clear()
    this.#clients.clear()
    try {
      this.#channel.dispose()
    } catch (error) {
      this.#warn(`channel dispose failed: ${String(error)}`)
    }
  }
}

// ── plugin ────────────────────────────────────────────────────────────────

/** Services this host plugin needs before it activates. */
export const inject = ['webServer']

/**
 * Wire one runtime into the host: the route, the session subscription, and the
 * user-question waterfall observer.
 *
 * @param ctx - the host plugin context.
 * @param options - `{ channel, prefsPath }`, used by the tests.
 */
export function createRuntime(ctx, options = {}) {
  const runtime = new Runtime(ctx, options)

  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: ROUTE, handler: (req, res) => void runtime.handleRoute(req, res) }),
    'completion-notify: route',
  )

  ctx.effect(
    () =>
      ctx.on('session/event', (session, event) => {
        try {
          runtime.onSessionEvent(session, event)
        } catch (error) {
          runtimeLogger(runtime).warn?.(`[completion-notify] event handler failed: ${String(error)}`)
        }
      }),
    'completion-notify: session events',
  )

  // A waterfall observer: it must always hand the question on to the next
  // answerer, whatever happens on the way. DSH 0.4 passes a routing-only
  // scoped carrier as `this`; the Agent is read from the request payload.
  ctx.effect(
    () =>
      ctx.on('user-questions/request', (request, next) => {
        try {
          runtime.onQuestion(request)
        } catch (error) {
          runtimeLogger(runtime).warn?.(`[completion-notify] question observer failed: ${String(error)}`)
        }
        return next()
      }),
    'completion-notify: user questions',
  )

  ctx.effect(() => () => runtime.dispose(), 'completion-notify: dispose')
  return runtime
}

/** The runtime's logger, without widening its public surface. */
function runtimeLogger(runtime) {
  return runtime.logger
}

/**
 * Plugin entry.
 *
 * @param ctx - the host plugin context.
 */
export function apply(ctx) {
  createRuntime(ctx)
}
