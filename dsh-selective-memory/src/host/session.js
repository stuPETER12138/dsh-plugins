import { randomUUID } from 'node:crypto'
import { extractText } from '../util.js'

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
    try { service.onSessionEvent(session, event) } catch (error) { try { logger.warn?.(`[selective-memory] session/event handler failed: ${error?.message || error}`) } catch {} }
  }), 'dsh-selective-memory: session events')

  ctx.effect(() => ctx.on('session/disposed', (session) => {
    void service.onSessionDisposed(session)
  }), 'dsh-selective-memory: session disposed')

  // ── agent/pre-step: optional recall injection (waterfall, fail-open) ──
  ctx.effect(() => ctx.on('agent/pre-step', async (payload, next) => {
    let session
    try {
      session = payload?.agent?.session
      if (session) service.noteSelection(session.id, payload.modelSelection)
    } catch (error) {
      try { logger.warn?.(`[selective-memory] model selection failed: ${error?.message || error}`) } catch {}
      return next()
    }
    // A skipped step must not consume deduplication state or create an injection log.
    const decision = await next()
    if (!session || decision?.kind !== 'enter') return decision
    try {
      const rt = service.rt(session.id)
      if (rt.ephemeral) return decision
      const claimed = Array.isArray(payload?.messages) ? payload.messages : []
      const fromMessages = claimed.map((m) => extractText(m?.content)).filter(Boolean).join('\n')
      const query = (fromMessages || rt.lastUserText || '').slice(-2000)
      if (!query) return decision
      const result = service.recallAuto({ sessionId: session.id, query, cwd: session.header?.cwd ?? null, turn: payload.turn ?? null, step: payload.step ?? null })
      if (!result?.text) return decision
      const messages = Array.isArray(decision.messages) ? decision.messages : []
      const memoryMessage = {
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: result.text }],
        source: { kind: 'dsh-selective-memory', form: 'recall' },
      }
      let idx = -1
      for (let i = messages.length - 1; i >= 0; i--) if (claimed.includes(messages[i])) { idx = i; break }
      const nextMessages = idx >= 0
        ? [...messages.slice(0, idx + 1), memoryMessage, ...messages.slice(idx + 1)]
        : [...messages, memoryMessage]
      return { ...decision, messages: nextMessages }
    } catch (error) {
      try { logger.warn?.(`[selective-memory] inject failed (fail-open): ${error?.message || error}`) } catch {}
      return decision
    }
  }), 'dsh-selective-memory: pre-step recall')
}

export function registerMaintenance(ctx, service, logger, config) {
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
