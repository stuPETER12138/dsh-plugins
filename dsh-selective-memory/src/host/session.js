import { randomUUID } from 'node:crypto'
import { latestUserPrompt, hasRealUserMessage, combineQueryWithGoal } from '../util.js'

/**
 * The Session's current working directory. DSH 0.4 keeps the original project
 * in the header and records Host-requested moves through `workingDirectory`;
 * use that service when present and fall back for reduced/test contexts.
 */
export function currentCwd(ctx, session) {
  try {
    const workingDirectory = typeof ctx?.get === 'function' ? ctx.get('workingDirectory') : undefined
    const cwd = typeof workingDirectory?.get === 'function' ? workingDirectory.get(session) : undefined
    if (typeof cwd === 'string' && cwd !== '') return cwd
  } catch {
    /* fall back to the header; a missing directory must not break a turn */
  }
  return session?.header?.cwd ?? null
}

export function createLlm(ctx) {
  return async ({ system, userText, selection, signal }) => {
    if (!selection || !selection.provider || !selection.model) return null
    const options = {
      provider: selection.provider,
      model: selection.model,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: userText }] }],
      signal,
    }
    if (selection.reasoningEffort) options.reasoningEffort = selection.reasoningEffort
    const stream = ctx.llm.stream(options)
    let out = ''
    for await (const chunk of stream) {
      if (!chunk) continue
      if (chunk.type === 'text-delta') out += chunk.text ?? ''
      else if (chunk.type === 'finish') {
        const kind = chunk.reason?.kind
        if ((kind === 'error' || kind === 'aborted') && !out) throw new Error(`llm finished with ${kind}`)
      }
    }
    return out
  }
}

export function registerSessionHooks(ctx, service, logger) {
  // ── session events: capture, working memory, turn/end processing ─────
  ctx.effect(() => ctx.on('session/event', (session, event) => {
    try {
      const cwd = event?.type === 'turn/end' ? currentCwd(ctx, session) : undefined
      service.onSessionEvent(session, event, cwd)
    } catch (error) { try { logger.warn?.(`[selective-memory] session/event handler failed: ${error?.message || error}`) } catch {} }
  }), 'dsh-selective-memory: session events')

  ctx.effect(() => ctx.on('session/disposed', (session) => {
    void service.onSessionDisposed(session)
  }), 'dsh-selective-memory: session disposed')

  // ── agent/pre-step: optional recall injection (waterfall, fail-open) ──
  ctx.effect(() => ctx.on('agent/pre-step', async (payload, next) => {
    let session = null
    let sessionId = null
    try {
      session = payload?.agent?.session
      if (session) {
        sessionId = session.id
        service.noteSelection(session.id, payload.modelSelection)
        service.noteCwd(session.id, currentCwd(ctx, session))
      }
    } catch (error) {
      try { logger.warn?.(`[selective-memory] pre-step setup failed: ${error?.message || error}`) } catch {}
      session = null
    }
    // Recall runs only after the host confirms the step will enter. A skipped
    // step must not write an injection log, consume use counts or dedupe state.
    const decision = await next()
    try {
      if (!session || !decision || decision.kind !== 'enter') return decision
      if (service.isEphemeral(sessionId)) return decision
      const userQuery = latestUserPrompt(payload.messages, service.rt(sessionId).lastUserText)
      let goal
      try {
        const goals = typeof ctx.get === 'function' ? ctx.get('goals') : undefined
        if (goals && typeof goals.get === 'function') goal = goals.get(payload.agent)
      } catch {
        // Goal lookup is an optional enrichment; it must never disable recall.
      }
      const query = combineQueryWithGoal(userQuery, goal)
      if (!query) return decision
      const manualIds = hasRealUserMessage(payload.messages) ? service.getPendingManualSelection(sessionId) : []
      const result = service.recallAuto({ sessionId, query, cwd: currentCwd(ctx, session), turn: payload.turn ?? null, step: payload.step ?? null, manualIds })
      if (!result?.text) return decision
      const manualUsed = result.manualIds ?? []
      const claimed = Array.isArray(payload?.messages) ? payload.messages : []
      const messages = Array.isArray(decision.messages) ? decision.messages : []
      const memoryMessage = {
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: result.text }],
        source: { kind: 'dsh-selective-memory', form: manualUsed.length > 0 ? 'manual' : 'recall' },
      }
      let idx = -1
      for (let i = messages.length - 1; i >= 0; i--) if (claimed.includes(messages[i])) { idx = i; break }
      const nextMessages = idx >= 0
        ? [...messages.slice(0, idx + 1), memoryMessage, ...messages.slice(idx + 1)]
        : [...messages, memoryMessage]
      if (manualUsed.length > 0) service.clearSessionSelection(sessionId)
      return { ...decision, messages: nextMessages }
    } catch (error) {
      try { logger.warn?.(`[selective-memory] inject failed (fail-open): ${error?.message || error}`) } catch {}
      return decision
    }
  }), 'dsh-selective-memory: pre-step recall')
}

export function registerMaintenance(ctx, service, logger, config) {
  // ── idle extraction windows ───────────────────────────────────────────
  if (Number(config.extractIdleMinutes) > 0) {
    ctx.effect(() => {
      let disposed = false
      let timer = null
      const tick = async () => {
        if (disposed) return
        try { await service.flushIdleWindows() } catch (error) { try { logger.warn?.(`[selective-memory] flush idle windows failed: ${error?.message || error}`) } catch {} }
        if (disposed) return
        timer = setTimeout(tick, Math.max(1, Number(config.extractIdleMinutes)) * 60000)
        timer.unref?.()
      }
      timer = setTimeout(tick, Math.max(1, Number(config.extractIdleMinutes)) * 60000)
      timer.unref?.()
      return () => { disposed = true; if (timer) clearTimeout(timer) }
    }, 'dsh-selective-memory: idle extraction')
  }

  // ── idle consolidator ──────────────────────────────────────────────────
  if (config.idleConsolidateMinutes > 0) {
    ctx.effect(() => {
      let disposed = false
      let timer = null
      const tick = () => {
        if (disposed) return
        try { service.consolidate() } catch (error) { try { logger.warn?.(`[selective-memory] consolidate failed: ${error?.message || error}`) } catch {} }
        timer = setTimeout(tick, Math.max(1, config.idleConsolidateMinutes) * 60000)
        timer.unref?.()
      }
      timer = setTimeout(tick, Math.max(1, config.idleConsolidateMinutes) * 60000)
      timer.unref?.()
      return () => { disposed = true; if (timer) clearTimeout(timer) }
    }, 'dsh-selective-memory: idle consolidator')
  }
}
