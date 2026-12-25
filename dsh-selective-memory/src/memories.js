import { parseJson, uuid, clamp01, semanticClaimKey } from './util.js'

export function rowToMemory(row) {
  if (!row) return null
  return {
    id: row.id,
    kind: row.kind,
    spaceId: row.space_id,
    title: row.title,
    body: row.body,
    keywords: row.keywords,
    payload: parseJson(row.payload_json, {}),
    importance: row.importance,
    confidence: row.confidence,
    status: row.status,
    injectPolicy: row.inject_policy,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    supersedes: row.supersedes,
    originSessionId: row.origin_session_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
    useCount: row.use_count,
    rowHash: row.row_hash,
    claimKey: row.claim_key ?? null,
    origin: row.origin ?? 'legacy',
    lastConfirmedAt: row.last_confirmed_at ?? null,
  }
}

export class MemoryRepository {
  constructor(db) {
    this.db = db
  }

  recordEvent({ memoryId = null, sessionId = null, action, actor = 'system', detail = null, now = Date.now() }) {
    this.db.prepare('INSERT INTO memory_events(memory_id, session_id, action, actor, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(memoryId, sessionId, action, actor, JSON.stringify(detail ?? {}), now)
    // Any event carrying a space makes that space eligible for the next consolidation.
    let spaceId = detail && typeof detail === 'object' && typeof detail.space === 'string' ? detail.space : null
    if (!spaceId && memoryId) {
      const row = this.db.prepare('SELECT space_id FROM memories WHERE id = ?').get(String(memoryId))
      if (row?.space_id) spaceId = row.space_id
    }
    if (spaceId) this.db.prepare('INSERT INTO space_activity(space_id, changed_at) VALUES (?, ?) ON CONFLICT(space_id) DO UPDATE SET changed_at = excluded.changed_at').run(String(spaceId), now)
  }

  clearSpaceDirty(spaceId) {
    this.db.prepare('DELETE FROM space_activity WHERE space_id = ?').run(String(spaceId))
  }

  insertMemory(m, options = {}) {
    const now = options.now ?? Date.now()
    const id = m.id ?? uuid()
    this.db.prepare('INSERT INTO memories(id, kind, space_id, title, body, keywords, payload_json, importance, confidence, status, inject_policy, valid_from, valid_until, supersedes, origin_session_id, created_at, updated_at, use_count, row_hash, claim_key, origin, last_confirmed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)').run(
      id, m.kind, m.spaceId, m.title ?? '', m.body ?? '', m.keywords ?? '', JSON.stringify(m.payload ?? {}),
      clamp01(m.importance, 0.5), clamp01(m.confidence, 0.5), m.status, m.injectPolicy ?? 'on-hit',
      m.validFrom ?? null, m.validUntil ?? null, m.supersedes ?? null, m.originSessionId ?? null,
      now, now, m.rowHash ?? null, m.claimKey ?? null, m.origin ?? 'legacy', m.lastConfirmedAt ?? null,
    )
    this.recordEvent({ memoryId: id, sessionId: m.originSessionId ?? null, action: 'create', actor: options.actor ?? 'system', detail: { kind: m.kind, status: m.status, space: m.spaceId }, now })
    return this.getMemory(id)
  }

  getMemory(id) {
    return rowToMemory(this.db.prepare('SELECT * FROM memories WHERE id = ?').get(String(id)))
  }

  addSource(memoryId, { sessionId, turnId = null, messageIds = [], quote = '' }, now = Date.now()) {
    const sid = String(sessionId ?? '').trim()
    const ids = Array.isArray(messageIds) ? messageIds : []
    const q = String(quote ?? '').trim()
    if (!sid && ids.length === 0) throw new Error('memory source requires a sessionId or messageIds')
    if (!q && ids.length === 0) throw new Error('memory source requires a quote or messageIds')
    this.db.prepare('INSERT INTO memory_sources(memory_id, session_id, turn_id, message_ids, quote, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(String(memoryId), sid, turnId === null ? null : String(turnId), JSON.stringify(ids), q, now)
  }

  addSourceIfNew(memoryId, source, now = Date.now()) {
    const sid = String(source?.sessionId ?? '').trim()
    const quote = String(source?.quote ?? '').trim()
    if (sid && quote) {
      const exists = this.db.prepare('SELECT 1 FROM memory_sources WHERE memory_id = ? AND session_id = ? AND quote = ? LIMIT 1').get(String(memoryId), sid, quote)
      if (exists) return false
    }
    this.addSource(memoryId, source, now)
    return true
  }

  getSources(memoryId) {
    return this.db.prepare('SELECT * FROM memory_sources WHERE memory_id = ? ORDER BY id').all(String(memoryId)).map((row) => ({ id: row.id, memoryId: row.memory_id, sessionId: row.session_id, turnId: row.turn_id, messageIds: parseJson(row.message_ids, []), quote: row.quote, createdAt: row.created_at }))
  }

  list(filter = {}) {
    const where = []
    const params = []
    if (filter.kind) { where.push('kind = ?'); params.push(filter.kind) }
    if (filter.spaceId) { where.push('space_id = ?'); params.push(filter.spaceId) }
    if (filter.status) { where.push('status = ?'); params.push(filter.status) }
    if (Array.isArray(filter.statuses) && filter.statuses.length) { where.push(`status IN (${filter.statuses.map(() => '?').join(', ')})`); params.push(...filter.statuses) }
    const limit = Number.isFinite(filter.limit) ? Math.max(1, Math.min(500, filter.limit)) : 200
    const sql = `SELECT * FROM memories ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY updated_at DESC LIMIT ${limit}`
    return this.db.prepare(sql).all(...params).map(rowToMemory)
  }

  findByRowHash(hash) {
    if (!hash) return null
    return rowToMemory(this.db.prepare('SELECT * FROM memories WHERE row_hash = ?').get(String(hash)))
  }

  findActiveByAttribute(spaceId, subject, attribute) {
    if (!attribute) return null
    const key = semanticClaimKey(subject, attribute)
    if (key) {
      const row = this.db.prepare("SELECT * FROM memories WHERE kind = 'semantic' AND space_id = ? AND claim_key = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1").get(String(spaceId), key)
      if (row) return rowToMemory(row)
    }
    const rows = this.db.prepare("SELECT * FROM memories WHERE kind = 'semantic' AND space_id = ? AND status = 'active'").all(String(spaceId))
    for (const row of rows) {
      const m = rowToMemory(row)
      if ((m.payload?.subject ?? null) === (subject ?? null) && m.payload?.attribute === attribute) return m
    }
    return null
  }

  updateMemory(id, patch, options = {}) {
    const now = options.now ?? Date.now()
    const fields = []
    const params = []
    if (patch.status !== undefined) { fields.push('status = ?'); params.push(String(patch.status)) }
    if (patch.title !== undefined) { fields.push('title = ?'); params.push(String(patch.title)) }
    if (patch.body !== undefined) { fields.push('body = ?'); params.push(String(patch.body)) }
    if (patch.keywords !== undefined) { fields.push('keywords = ?'); params.push(Array.isArray(patch.keywords) ? patch.keywords.join(' ') : String(patch.keywords)) }
    if (patch.payload !== undefined) { fields.push('payload_json = ?'); params.push(JSON.stringify(patch.payload ?? {})) }
    if (patch.importance !== undefined) { fields.push('importance = ?'); params.push(clamp01(patch.importance, 0.5)) }
    if (patch.confidence !== undefined) { fields.push('confidence = ?'); params.push(clamp01(patch.confidence, 0.5)) }
    if (patch.injectPolicy !== undefined) { fields.push('inject_policy = ?'); params.push(patch.injectPolicy) }
    if (patch.validFrom !== undefined) { fields.push('valid_from = ?'); params.push(patch.validFrom ?? null) }
    if (patch.validUntil !== undefined) { fields.push('valid_until = ?'); params.push(patch.validUntil ?? null) }
    if (patch.rowHash !== undefined) { fields.push('row_hash = ?'); params.push(patch.rowHash ?? null) }
    if (patch.claimKey !== undefined) { fields.push('claim_key = ?'); params.push(patch.claimKey ?? null) }
    if (patch.origin !== undefined) { fields.push('origin = ?'); params.push(patch.origin) }
    if (patch.lastConfirmedAt !== undefined) { fields.push('last_confirmed_at = ?'); params.push(patch.lastConfirmedAt ?? null) }
    if (fields.length === 0) return this.getMemory(id)
    fields.push('updated_at = ?'); params.push(now)
    params.push(String(id))
    this.db.prepare(`UPDATE memories SET ${fields.join(', ')} WHERE id = ?`).run(...params)
    if (options.action) {
      this.recordEvent({ memoryId: id, sessionId: options.sessionId ?? null, action: options.action, actor: options.actor ?? 'system', detail: options.detail ?? null, now })
    }
    return this.getMemory(id)
  }

  setStatus(id, status, options = {}) {
    return this.updateMemory(id, { status }, { ...options, action: options.action ?? 'update' })
  }

  bumpConfidence(id, delta, options = {}) {
    const row = this.getMemory(id)
    if (!row) return null
    return this.updateMemory(id, { confidence: clamp01(row.confidence + delta, row.confidence) }, options)
  }

  touch(ids, now = Date.now()) {
    const stmt = this.db.prepare('UPDATE memories SET last_used_at = ?, use_count = use_count + 1 WHERE id = ?')
    for (const id of ids) stmt.run(now, String(id))
  }

  deleteMemory(id, options = {}) {
    const row = this.getMemory(id)
    if (!row) return null
    this.db.prepare('DELETE FROM memories WHERE id = ?').run(String(id))
    this.recordEvent({ memoryId: row.id, sessionId: options.sessionId ?? null, action: 'delete', actor: options.actor ?? 'user', detail: { kind: row.kind, space: row.spaceId, status: row.status }, now: options.now ?? Date.now() })
    return row
  }

  countCreatedBySession(sessionId) {
    const row = this.db.prepare("SELECT count(*) AS c FROM memory_events WHERE session_id = ? AND action = 'create'").get(String(sessionId))
    return Number(row?.c ?? 0)
  }

  recordInjection({ sessionId, turnId = null, memoryIds = [], tokens = 0, latencyMs = null, form = 'auto', now = Date.now() }) {
    this.db.prepare('INSERT INTO injection_log(session_id, turn_id, memory_ids_json, tokens, latency_ms, form, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(String(sessionId), turnId === null ? null : String(turnId), JSON.stringify(memoryIds), tokens, latencyMs, String(form || 'auto'), now)
  }

  listInjections(limit = 50) {
    return this.db.prepare(`SELECT * FROM injection_log ORDER BY id DESC LIMIT ${Math.max(1, Math.min(200, limit))}`).all().map((r) => ({ id: r.id, sessionId: r.session_id, turnId: r.turn_id, memoryIds: parseJson(r.memory_ids_json, []), tokens: r.tokens, latencyMs: r.latency_ms, form: r.form || 'auto', createdAt: r.created_at }))
  }

  listEvents(limit = 200) {
    return this.db.prepare(`SELECT * FROM memory_events ORDER BY id DESC LIMIT ${Math.max(1, Math.min(500, limit))}`).all().map((r) => ({ id: r.id, memoryId: r.memory_id, sessionId: r.session_id, action: r.action, actor: r.actor, detail: parseJson(r.detail_json, {}), createdAt: r.created_at }))
  }
}
