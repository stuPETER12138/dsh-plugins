import { tx } from './db.js'
import { PolicyStore } from './policy.js'
import { MemoryRepository } from './memories.js'
import { RecallEngine } from './recall.js'
import { MemoryWriter } from './writes.js'
import { Consolidator } from './consolidation.js'
import { MemoryTransfer } from './transfer.js'
import * as tools from './tools.js'
import * as commands from './commands.js'
import { WorkingStore } from './working.js'
import { resolveConfig } from './config.js'
import { EXTRACTION_SYSTEM_PROMPT, buildExtractionUserText, parseExtraction, validateExtraction } from './extraction.js'
import { normalizeText, clamp01, truncate, relevanceTerms, redactSecrets, extractText } from './util.js'

export class SelectiveMemoryService {
  constructor(options = {}) {
    if (!options.db) throw new Error('SelectiveMemoryService requires a db')
    this.db = options.db
    this.cfg = resolveConfig(options.config ?? {})
    this.llm = options.llm ?? null
    this.logger = options.logger ?? console
    this.now = options.now ?? (() => Date.now())
    this.policy = new PolicyStore(this.db, { defaultReadMode: this.cfg.defaultReadMode, defaultWriteMode: this.cfg.defaultWriteMode })
    this.repo = new MemoryRepository(this.db)
    this.working = new WorkingStore(this.db)
    this.runtimes = new Map()
    const stores = { repo: this.repo, policy: this.policy, working: this.working, cfg: this.cfg, now: this.now }
    this.writer = new MemoryWriter(stores)
    this.recall = new RecallEngine(stores)
    this.consolidator = new Consolidator({ ...stores, writer: this.writer })
    this.transfer = new MemoryTransfer(stores)
    this.ensureBuiltins()
  }

  ensureBuiltins() {
    this.policy.ensureBuiltins(this.now())
  }

  // ── runtime bookkeeping ────────────────────────────────────────────────
  rt(sessionId) {
    const id = String(sessionId)
    let r = this.runtimes.get(id)
    if (!r) {
      r = {
        buffer: { turn: null, items: [], steps: [], messageIds: [] },
        selection: null,
        injected: new Map(),
        lastUserText: '',
        lastAssistantText: '',
        ephemeral: false,
        pending: new Set(),
      }
      this.runtimes.set(id, r)
    }
    return r
  }

  markEphemeral(sessionId, on = true) {
    const r = this.rt(sessionId)
    r.ephemeral = Boolean(on)
  }

  noteSelection(sessionId, selection) {
    if (!selection || !selection.provider || !selection.model) return
    const r = this.rt(sessionId)
    r.selection = { provider: selection.provider, model: selection.model, reasoningEffort: selection.reasoningEffort }
  }

  enqueue(rt, fn) {
    const p = Promise.resolve().then(fn).catch((error) => {
      try { this.logger?.warn?.(`[selective-memory] background task failed: ${error?.stack || error}`) } catch {}
    }).finally(() => rt.pending.delete(p))
    rt.pending.add(p)
    return p
  }

  async flush() {
    for (let guard = 0; guard < 20; guard++) {
      const all = []
      for (const r of this.runtimes.values()) for (const p of r.pending) all.push(p)
      if (all.length === 0) return
      await Promise.allSettled(all)
    }
  }

  memoryEvents(limit = 200) { return this.repo.listEvents(limit) }
  injectionLogs(limit = 50) { return this.repo.listInjections(limit) }

  // ── LLM adapter ────────────────────────────────────────────────────────
  async callLlm({ system, userText, purpose, selection, timeoutMs = 60000, signal }) {
    if (!this.llm) return null
    const sel = selection ?? null
    const budget = Math.max(1000, Math.min(timeoutMs, 120000))
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('timeout')), budget)
    const composed = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
    try {
      return await this.llm({ system, userText, purpose, selection: sel, signal: composed, timeoutMs: budget })
    } finally {
      clearTimeout(timer)
    }
  }

  // ── events ──────────────────────────────────────────────────────────────
  onSessionEvent(session, event) {
    try {
      const id = String(session.id)
      const rt = this.rt(id)
      if (rt.ephemeral) return
      const data = event?.data ?? {}
      switch (event?.type) {
        case 'turn/start':
          rt.buffer = { turn: data.turn ?? null, items: [], steps: [], messageIds: [] }
          break
        case 'user/message': {
          if (data?.source?.kind !== 'user') break
          const text = extractText(data.content)
          if (!text) break
          rt.lastUserText = text
          rt.buffer.items.push({ role: 'user', text, id: data.id ?? null, seq: event.seq ?? null })
          if (data.id) rt.buffer.messageIds.push(data.id)
          break
        }
        case 'assistant/message': {
          const msg = data?.message
          const text = extractText(msg?.content)
          if (text) {
            rt.lastAssistantText = text
            rt.buffer.items.push({ role: 'assistant', text, id: msg?.id ?? null, seq: event.seq ?? null })
          }
          break
        }
        case 'tool/call': {
          if (data?.name) {
            const args = typeof data.arguments === 'string' ? normalizeText(data.arguments).slice(0, 80) : ''
            rt.buffer.steps.push(args ? `${data.name} ${args}` : String(data.name))
          }
          break
        }
        case 'compaction/start':
        case 'compaction/summary':
          rt.injected.clear()
          break
        case 'turn/end': {
          const snap = {
            turn: data.turn ?? null,
            reason: data.reason ?? null,
            items: rt.buffer.items.slice(),
            steps: rt.buffer.steps.slice(),
            messageIds: rt.buffer.messageIds.slice(),
          }
          rt.buffer = { turn: null, items: [], steps: [], messageIds: [] }
          const cwd = session?.header?.cwd ?? null
          this.enqueue(rt, () => this.processTurn(id, cwd, snap))
          break
        }
        default:
          break
      }
    } catch (error) {
      try { this.logger?.warn?.(`[selective-memory] onSessionEvent failed: ${error?.stack || error}`) } catch {}
    }
  }

  async onSessionDisposed(session) {
    try {
      const id = String(session?.id ?? '')
      if (!id) return
      const rt = this.runtimes.get(id)
      if (rt) await Promise.allSettled([...rt.pending])
      this.working.clear(id)
      rt?.injected.clear()
      this.runtimes.delete(id)
    } catch (error) {
      try { this.logger?.warn?.(`[selective-memory] onSessionDisposed failed: ${error?.stack || error}`) } catch {}
    }
  }

  // ── turn processing ────────────────────────────────────────────────────
  async processTurn(sessionId, cwd, snap) {
    const now = this.now()
    const policy = this.policy.ensurePolicy(sessionId, cwd, now)
    if (policy.readMode === 'off' && policy.writeMode === 'off') return
    const rt = this.rt(sessionId)
    const items = snap.items ?? []
    const lastUser = [...items].reverse().find((i) => i.role === 'user')?.text ?? ''
    const lastAssistant = [...items].reverse().find((i) => i.role === 'assistant')?.text ?? ''
    // working memory (session-scoped; only maintained when the session is enabled)
    this.working.upsert(sessionId, {
      goal: truncate(redactSecrets(lastUser || rt.lastUserText || '').text, 200),
      recentSummary: truncate(redactSecrets(lastAssistant || rt.lastAssistantText || '').text, 400),
    }, { now, ttlHours: this.cfg.workingTtlHours })
    if (policy.writeMode === 'off') return
    const spaceId = policy.writeSpace
    if (!spaceId) return
    const turn = { sessionId, workspace: cwd, space: spaceId, items, steps: snap.steps ?? [], messageIds: snap.messageIds ?? [], turn: snap.turn ?? null }
    let extraction = null
    if (this.llm && rt.selection && items.length > 0) {
      try {
        const raw = await this.callLlm({
          system: EXTRACTION_SYSTEM_PROMPT,
          userText: buildExtractionUserText(turn),
          purpose: 'selective-memory/extract',
          selection: rt.selection,
          timeoutMs: 60000,
        })
        if (raw) {
          const parsed = parseExtraction(raw)
          if (parsed.ok) {
            extraction = validateExtraction(parsed.value, turn)
            for (const rej of extraction.rejected) {
              this.repo.recordEvent({ memoryId: null, sessionId, action: 'reject', actor: 'system', detail: rej, now })
            }
          } else {
            this.repo.recordEvent({ memoryId: null, sessionId, action: 'reject', actor: 'system', detail: { reason: parsed.reason }, now })
          }
        }
      } catch (error) {
        this.repo.recordEvent({ memoryId: null, sessionId, action: 'reject', actor: 'system', detail: { reason: 'llm-failed', message: String(error?.message || error).slice(0, 200) }, now })
      }
    }
    // Recheck after the model call. Never hold a database lock while waiting for it.
    const current = this.policy.getPolicy(sessionId)
    if (rt.ephemeral || !current || current.writeMode === 'off' || current.writeSpace !== spaceId) return
    tx(this.db, () => this.persistTurn(turn, snap, extraction, current, lastUser, now))
  }

  persistTurn(turn, snap, extraction, policy, lastUser, now) {
    const { sessionId, space: spaceId } = turn
    if (extraction?.working) {
      this.working.upsert(sessionId, {
        goal: extraction.working.goal || truncate(lastUser, 200),
        plan: extraction.working.plan,
        openLoops: extraction.working.openLoops,
        decided: extraction.working.decided,
      }, { now, ttlHours: this.cfg.workingTtlHours })
    }
    let remaining = Math.max(0, this.cfg.maxWritesPerSession - this.repo.countCreatedBySession(sessionId))
    const consume = () => {
      if (remaining > 0) { remaining -= 1; return true }
      this.repo.recordEvent({ memoryId: null, sessionId, action: 'reject', actor: 'system', detail: { reason: 'quota', maxWritesPerSession: this.cfg.maxWritesPerSession }, now })
      return false
    }
    for (const cand of extraction?.semantic ?? []) {
      if (!consume()) break
      this.writer.upsertSemantic({ sessionId, policy, cand, messageIds: turn.messageIds, turnId: turn.turn, explicit: false, actor: 'system', now })
    }
    const ep = extraction?.episodic ?? this.fallbackEpisode(turn, snap)
    if (ep && consume()) {
      const status = policy.writeMode === 'auto' ? 'active' : 'candidate'
      this.writer.createEpisode({ spaceId, sessionId, turn, ep, status, actor: 'system', now })
    }
    for (const p of extraction?.procedural ?? []) {
      if (!consume()) break
      this.writer.createProcedure({ spaceId, sessionId, turn, proc: p, status: 'candidate', actor: 'system', now })
    }
  }

  fallbackEpisode(turn, snap) {
    const items = turn.items ?? []
    const lastUserRaw = [...items].reverse().find((i) => i.role === 'user')?.text ?? ''
    const lastAssistantRaw = [...items].reverse().find((i) => i.role === 'assistant')?.text ?? ''
    const lastUser = redactSecrets(lastUserRaw).text
    const lastAssistant = redactSecrets(lastAssistantRaw).text
    if (!lastUser && !lastAssistant) return null
    const reasonKind = snap?.reason?.kind ?? 'unknown'
    const outcome = reasonKind === 'completed' ? 'success' : reasonKind === 'error' ? 'failure' : reasonKind === 'aborted' ? 'partial' : 'unknown'
    const summary = `${truncate(lastUser || lastAssistant, 220)}${lastAssistant ? ' → ' + truncate(lastAssistant, 320) : ''}`
    return {
      title: truncate(lastUser || lastAssistant, 40),
      summary,
      outcome,
      decisions: [],
      artifacts: [],
      keywords: relevanceTerms(`${lastUser} ${lastAssistant}`).slice(0, 40).join(' '),
      lesson: '',
    }
  }

  async rememberExplicit(sessionId, rawText, opts = {}) {
    const now = this.now()
    const policy = this.policy.ensurePolicy(sessionId, opts.cwd ?? null, now)
    const text = normalizeText(rawText)
    if (!text) return { ok: false, code: 'EMPTY', text: '内容为空' }
    let spaceId = policy.writeSpace
    if (opts.space) {
      const sp = this.policy.getSpace(opts.space)
      if (!sp) return { ok: false, code: 'NO_SUCH_SPACE', text: `空间不存在：${opts.space}` }
      if (!spaceId) {
        const upd = this.policy.updatePolicy(sessionId, { writeSpace: opts.space }, 'user', now)
        if (!upd.ok) return { ok: false, code: 'POLICY', text: upd.error }
        spaceId = opts.space
      } else if (spaceId !== opts.space) {
        return { ok: false, code: 'SPACE_MISMATCH', text: `当前 write_space 是 ${spaceId}；如需切换先 /memory write-space ${opts.space}` }
      }
    }
    if (!spaceId) {
      const names = this.policy.listSpaces().map((s) => s.id).join(', ')
      return { ok: false, code: 'NO_WRITE_SPACE', text: `未绑定可写空间（write_space）。请先 /memory write-space <space>，或 /remember <space> :: <text>。可用空间：${names}` }
    }
    // derive structured fields (optional LLM extraction); always fall back to raw text
    let cand = { title: truncate(text, 30), content: text, subject: 'user', attribute: null, value: null, category: 'other', confidence: 1, importance: 0.7, keywords: '', quote: text }
    if (opts.subject !== undefined || opts.attribute !== undefined) {
      cand = { ...cand, subject: opts.subject ?? 'user', attribute: opts.attribute ?? null, value: opts.value ?? null, category: opts.category ?? 'other' }
    } else {
      const rt = this.rt(sessionId)
      if (this.llm && rt.selection) {
        try {
          const raw = await this.callLlm({
            system: EXTRACTION_SYSTEM_PROMPT,
            userText: `【用户明确要求记住】\n${text}\n请输出 JSON。`,
            purpose: 'selective-memory/extract-explicit',
            selection: rt.selection,
            timeoutMs: 30000,
          })
          if (raw) {
            const parsed = parseExtraction(raw)
            const first = parsed.ok && Array.isArray(parsed.value.semantic) ? parsed.value.semantic[0] : null
            if (first) {
              const r = redactSecrets(normalizeText(first.content ?? text))
              cand = { title: truncate(String(first.title ?? r.text), 40), content: r.text, subject: first.subject ?? 'user', attribute: first.attribute ?? null, value: first.value ?? null, category: first.category ?? 'other', confidence: clamp01(first.confidence, 1), importance: clamp01(first.importance, 0.7), keywords: Array.isArray(first.keywords) ? first.keywords.join(' ') : String(first.keywords ?? ''), quote: r.text }
            }
          }
        } catch (error) {
          try { this.logger?.warn?.(`[selective-memory] explicit extraction failed: ${error?.message || error}`) } catch {}
        }
      }
    }
    const r = redactSecrets(cand.content)
    cand.content = r.text
    if (cand.quote) cand.quote = redactSecrets(cand.quote).text
    const policyNow = this.policy.getPolicy(sessionId) ?? policy
    if (policyNow.writeSpace !== spaceId) return { ok: false, code: 'SPACE_MISMATCH', text: '写入空间已变更，请重新确认' }
    const res = this.upsertSemantic({ sessionId, policy: policyNow, cand, messageIds: [], turnId: null, explicit: true, actor: 'user', now })
    return { ok: true, memory: res?.memory ?? null, action: res?.action ?? 'created', text: res?.action === 'superseded' ? `已记住（并替代旧值）：${truncate(cand.content, 60)}` : `已记住：${truncate(cand.content, 60)}` }
  }

  // Keep callers on the service API. Only synchronous operations belong in tx().
  createEpisode(options) { return tx(this.db, () => this.writer.createEpisode(options)) }
  createProcedure(options) { return tx(this.db, () => this.writer.createProcedure(options)) }
  upsertSemantic(options) { return tx(this.db, () => this.writer.upsertSemantic(options)) }
  approveMemory(id) { return tx(this.db, () => this.writer.approveMemory(id)) }
  rejectMemory(id) { return tx(this.db, () => this.writer.rejectMemory(id)) }
  challengeReflection(id, note) { return tx(this.db, () => this.writer.challengeReflection(id, note)) }
  forgetMemory(id, opts) { return tx(this.db, () => this.writer.forgetMemory(id, opts)) }
  pinMemory(id, pinned) { return tx(this.db, () => this.writer.pinMemory(id, pinned)) }

  recallAuto(options) { return this.recall.recallAuto(this.rt(options.sessionId), options) }
  retrieveMemories(options) { return this.recall.retrieveMemories(options) }
  matchProcedures(spaceIds, query, now) { return this.recall.matchProcedures(spaceIds, query, now) }
  procedureOutline(mem, proc) { return this.recall.procedureOutline(mem, proc) }

  consolidate(spaceIds) { return tx(this.db, () => this.consolidator.consolidate(spaceIds)) }
  expireCandidates(spaceId, now) { return tx(this.db, () => this.consolidator.expireCandidates(spaceId, now)) }
  inferProcedures(spaceId, now) { return tx(this.db, () => this.consolidator.inferProcedures(spaceId, now)) }
  inferReflections(spaceId, now) { return tx(this.db, () => this.consolidator.inferReflections(spaceId, now)) }
  decayAndRetire(spaceId, now) { return tx(this.db, () => this.consolidator.decayAndRetire(spaceId, now)) }

  integrityReport() { return this.transfer.integrityReport() }
  exportData() { return this.transfer.exportData() }
  exportProcedureSkill(id, options) { return this.transfer.exportProcedureSkill(id, options) }
  importData(data) { return tx(this.db, () => this.transfer.importData(data)) }

  toolSearch(sessionId, args, cwd) { return tools.toolSearch(this, sessionId, args, cwd) }
  toolGet(sessionId, args, cwd) { return tools.toolGet(this, sessionId, args, cwd) }
  toolRemember(sessionId, args, cwd) { return tools.toolRemember(this, sessionId, args, cwd) }
  toolForget(sessionId, args, cwd) { return tools.toolForget(this, sessionId, args, cwd) }
  toolEpisodeSearch(sessionId, args, cwd) { return tools.toolEpisodeSearch(this, sessionId, args, cwd) }
  toolProcedureGet(sessionId, args, cwd) { return tools.toolProcedureGet(this, sessionId, args, cwd) }
  toolReflectionList(sessionId, args, cwd) { return tools.toolReflectionList(this, sessionId, args, cwd) }
  toolWorkingGet(sessionId, args, cwd) { return tools.toolWorkingGet(this, sessionId, args, cwd) }

  handleCommand(sessionId, input, opts) { return commands.handleCommand(this, sessionId, input, opts) }
  handleRememberCommand(sessionId, input, opts) { return commands.handleRememberCommand(this, sessionId, input, opts) }
}
