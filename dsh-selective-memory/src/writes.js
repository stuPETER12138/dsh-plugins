import { sha256, normalizeKey, normalizeText, truncate, clamp01 } from './util.js'

// Synchronous mutations. The service controls transaction boundaries.
export class MemoryWriter {
  constructor({ repo, cfg, now }) {
    this.repo = repo
    this.db = repo.db
    this.cfg = cfg
    this.now = now
  }

  createEpisode({ spaceId, sessionId, turn = null, ep, status = 'active', actor = 'system', now = this.now(), steps = null }) {
    const payload = {
      sessionId,
      workspace: turn?.workspace ?? null,
      outcome: ep.outcome ?? 'unknown',
      decisions: ep.decisions ?? [],
      artifacts: ep.artifacts ?? [],
      lesson: ep.lesson ?? '',
      steps: Array.isArray(steps) ? steps : (Array.isArray(ep.steps) ? ep.steps : (turn?.steps ?? [])),
    }
    const mem = this.repo.insertMemory({
      kind: 'episodic', spaceId, title: ep.title || truncate(ep.summary || '', 40), body: ep.summary || ep.title || '',
      keywords: ep.keywords || '', payload, importance: 0.5, confidence: 0.7, status, injectPolicy: 'search-only',
      originSessionId: sessionId,
    }, { actor, now })
    this.db.prepare('INSERT INTO episodes(memory_id, session_id, workspace_path, started_at, ended_at, outcome, decisions_json, artifacts_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(mem.id, sessionId, turn?.workspace ?? null, now, now, payload.outcome, JSON.stringify(payload.decisions), JSON.stringify(payload.artifacts))
    this.repo.addSource(mem.id, { sessionId, turnId: turn?.turn ?? null, messageIds: turn?.messageIds ?? [], quote: truncate(ep.summary || ep.title || '', 240) }, now)
    return mem
  }

  createProcedure({ spaceId, sessionId = null, turn = null, proc, status = 'candidate', actor = 'system', now = this.now() }) {
    const steps = (proc.steps ?? []).map((s) => String(s)).filter(Boolean)
    const payload = { steps, whenToUse: proc.whenToUse ?? '', preconditions: proc.preconditions ?? '', pitfalls: proc.pitfalls ?? '', keywords: proc.keywords ?? '', signature: sha256(steps.map((s) => normalizeKey(s)).join('|')) }
    const mem = this.repo.insertMemory({
      kind: 'procedural', spaceId, title: proc.name, body: `${proc.name}${proc.whenToUse ? ' — ' + proc.whenToUse : ''}`, keywords: [proc.keywords, proc.whenToUse, proc.name].filter(Boolean).join(' '),
      payload, importance: 0.7, confidence: status === 'active' ? 0.9 : 0.55, status, injectPolicy: 'on-hit',
      originSessionId: sessionId ?? null,
    }, { actor, now })
    this.db.prepare('INSERT INTO procedures(memory_id, name, when_to_use, preconditions, steps_json, pitfalls, success_count, failure_count, last_verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)').run(mem.id, proc.name, proc.whenToUse ?? '', proc.preconditions ?? '', JSON.stringify(steps), proc.pitfalls ?? '', 1, now)
    this.repo.addSource(mem.id, { sessionId: sessionId ?? '', turnId: turn?.turn ?? null, messageIds: turn?.messageIds ?? [], quote: truncate(proc.name, 120) }, now)
    return mem
  }

  upsertSemantic({ sessionId, policy, cand, messageIds = [], turnId = null, explicit = false, actor = 'user', now = this.now() }) {
    const spaceId = policy.writeSpace
    if (!spaceId) return null
    const content = normalizeText(cand.content)
    if (!content) return null
    const hash = sha256(`semantic|${spaceId}|${normalizeKey(content)}`)
    const exact = this.repo.findByRowHash(hash)
    if (exact) {
      this.repo.addSource(exact.id, { sessionId, turnId, messageIds, quote: cand.quote ?? content }, now)
      this.repo.bumpConfidence(exact.id, 0.02, { action: 'update', actor, detail: { reason: 'merge-exact' }, now })
      return { action: 'merged', memory: exact }
    }
    const existing = cand.attribute ? this.repo.findActiveByAttribute(spaceId, cand.subject ?? null, cand.attribute) : null
    const payload = { subject: cand.subject ?? null, attribute: cand.attribute ?? null, value: cand.value ?? null, category: cand.category ?? 'other' }
    if (existing) {
      const sameValue = normalizeKey(String(existing.payload?.value ?? '')) === normalizeKey(String(cand.value ?? ''))
      if (sameValue) {
        this.repo.addSource(existing.id, { sessionId, turnId, messageIds, quote: cand.quote ?? content }, now)
        this.repo.bumpConfidence(existing.id, 0.02, { action: 'update', actor, detail: { reason: 'merge-value' }, now })
        return { action: 'merged', memory: existing }
      }
      if (explicit) {
        const mem = this.repo.insertMemory({
          kind: 'semantic', spaceId, title: cand.title || truncate(content, 30), body: content, keywords: cand.keywords ?? content,
          payload, importance: cand.importance ?? 0.6, confidence: cand.confidence ?? 0.9, status: 'active', injectPolicy: 'on-hit',
          supersedes: existing.id, originSessionId: sessionId, rowHash: hash,
        }, { actor, now })
        this.repo.setStatus(existing.id, 'superseded', { action: 'supersede', actor, detail: { by: mem.id }, now })
        this.repo.addSource(mem.id, { sessionId, turnId, messageIds, quote: cand.quote ?? content }, now)
        return { action: 'superseded', memory: mem, superseded: existing.id }
      }
      // auto-extracted conflict: freeze both as disputed; stop injection until user decides
      this.repo.setStatus(existing.id, 'disputed', { action: 'dispute', actor, detail: { against: hash }, now })
      const mem = this.repo.insertMemory({
        kind: 'semantic', spaceId, title: cand.title || truncate(content, 30), body: content, keywords: cand.keywords ?? content,
        payload, importance: cand.importance ?? 0.6, confidence: cand.confidence ?? 0.6, status: 'disputed', injectPolicy: 'on-hit',
        supersedes: existing.id, originSessionId: sessionId, rowHash: hash,
      }, { actor, now })
      this.repo.addSource(mem.id, { sessionId, turnId, messageIds, quote: cand.quote ?? content }, now)
      return { action: 'disputed', memory: mem, disputedAgainst: existing.id }
    }
    const status = explicit ? 'active' : (policy.writeMode === 'auto' && (cand.confidence ?? 0) >= this.cfg.autoApproveConfidence ? 'active' : 'candidate')
    const mem = this.repo.insertMemory({
      kind: 'semantic', spaceId, title: cand.title || truncate(content, 30), body: content, keywords: cand.keywords ?? content,
      payload, importance: cand.importance ?? 0.6, confidence: cand.confidence ?? (explicit ? 0.95 : 0.55), status, injectPolicy: 'on-hit',
      originSessionId: sessionId, rowHash: hash,
    }, { actor, now })
    this.repo.addSource(mem.id, { sessionId, turnId, messageIds, quote: cand.quote ?? content }, now)
    return { action: 'created', memory: mem }
  }

  approveMemory(id) {
    const row = this.repo.getMemory(id)
    if (!row) return { ok: false, code: 'NOT_FOUND', text: '记忆不存在' }
    if (!['candidate', 'draft', 'disputed'].includes(row.status)) return { ok: false, code: 'BAD_STATUS', text: `当前状态 ${row.status} 不能批准` }
    const now = this.now()
    const updated = this.repo.setStatus(id, 'active', { action: 'approve', actor: 'user', now })
    if (row.supersedes) {
      const old = this.repo.getMemory(row.supersedes)
      if (old && old.status !== 'superseded') this.repo.setStatus(old.id, 'superseded', { action: 'supersede', actor: 'user', detail: { by: id }, now })
    } else {
      const challengers = this.db.prepare("SELECT id FROM memories WHERE supersedes = ? AND status = 'disputed'").all(id)
      for (const ch of challengers) this.repo.setStatus(ch.id, 'superseded', { action: 'supersede', actor: 'user', detail: { by: id }, now })
    }
    return { ok: true, memory: updated, text: `已批准：${truncate(row.title || row.body, 50)}` }
  }

  rejectMemory(id) {
    const row = this.repo.getMemory(id)
    if (!row) return { ok: false, code: 'NOT_FOUND', text: '记忆不存在' }
    const updated = this.repo.setStatus(id, 'rejected', { action: 'reject', actor: 'user', now: this.now() })
    return { ok: true, memory: updated, text: `已拒绝：${truncate(row.title || row.body, 50)}` }
  }

  challengeReflection(id, note = '') {
    const row = this.repo.getMemory(id)
    if (!row || row.kind !== 'reflective') return { ok: false, code: 'NOT_FOUND', text: '反思不存在' }
    const now = this.now()
    this.repo.updateMemory(id, { confidence: clamp01(row.confidence - 0.2, row.confidence) }, { action: 'dispute', actor: 'user', detail: { note: String(note).slice(0, 200) }, now })
    this.repo.setStatus(id, 'disputed', { action: 'dispute', actor: 'user', detail: { note: String(note).slice(0, 200) }, now })
    return { ok: true, memory: this.repo.getMemory(id), text: `已标记争议：${truncate(row.body, 50)}` }
  }

  forgetMemory(id, opts = {}) {
    const row = this.repo.getMemory(id)
    if (!row) return { ok: false, code: 'NOT_FOUND', text: '记忆不存在' }
    this.repo.deleteMemory(id, { actor: opts.actor ?? 'user', sessionId: opts.sessionId ?? null, now: this.now() })
    return { ok: true, deleted: row, text: `已删除：${truncate(row.title || row.body, 50)}` }
  }

  pinMemory(id, pinned = true) {
    const row = this.repo.getMemory(id)
    if (!row) return { ok: false, code: 'NOT_FOUND', text: '记忆不存在' }
    const updated = this.repo.updateMemory(id, { injectPolicy: pinned ? 'pinned' : 'on-hit' }, { action: 'update', actor: 'user', detail: { pinned }, now: this.now() })
    return { ok: true, memory: updated, text: pinned ? `已置顶：${truncate(row.title || row.body, 40)}` : `已取消置顶：${truncate(row.title || row.body, 40)}` }
  }
}
