import { normalizeText, parseJson, uuid, clamp01, semanticClaimKey } from './util.js'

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
    if (Array.isArray(filter.spaceIds)) {
      if (!filter.spaceIds.length) return []
      where.push(`space_id IN (${this._placeholders(filter.spaceIds.length)})`)
      params.push(...filter.spaceIds)
    }
    if (filter.status) { where.push('status = ?'); params.push(filter.status) }
    if (Array.isArray(filter.statuses) && filter.statuses.length) { where.push(`status IN (${filter.statuses.map(() => '?').join(', ')})`); params.push(...filter.statuses) }
    const limit = Number.isFinite(filter.limit) ? Math.max(1, Math.min(500, filter.limit)) : 200
    const sql = `SELECT * FROM memories ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY updated_at DESC LIMIT ${limit}`
    return this.db.prepare(sql).all(...params).map(rowToMemory)
  }

  _placeholders(n) { return new Array(n).fill('?').join(', ') }

  // Read paths shared by recall, tools and the session picker. Every path applies
  // the same hard filters (status, kind, space, validity window, injectability)
  // so a lexical fallback can never bypass a policy.
  activeRows(spaceIds, kinds, now = Date.now(), options = {}) {
    if (!spaceIds.length || !kinds.length) return []
    const policy = options.injectable === true ? " AND inject_policy IN ('pinned','on-hit')" : ''
    const sql = `SELECT * FROM memories WHERE status = 'active' AND kind IN (${this._placeholders(kinds.length)}) AND space_id IN (${this._placeholders(spaceIds.length)}) AND (valid_until IS NULL OR valid_until > ?) AND (valid_from IS NULL OR valid_from <= ?)${policy}`
    return this.db.prepare(sql).all(...kinds, ...spaceIds, now, now)
  }

  ftsRows(spaceIds, kinds, query, now = Date.now(), options = {}) {
    const run = normalizeText(query).toLowerCase().match(/[\u3400-\u9fff]+|[a-z0-9][a-z0-9_+.-]{1,}/g) ?? []
    const terms = new Set()
    for (const t of run) {
      if (/^[a-z0-9]/.test(t)) { if (t.length >= 2) terms.add(t) }
      else if (t.length >= 3) for (let i = 0; i < t.length - 2; i++) terms.add(t.slice(i, i + 3))
    }
    if (terms.size === 0 || !spaceIds.length || !kinds.length) return []
    const match = [...terms].slice(0, 24).map((t) => '"' + t.replace(/"/g, '""') + '"').join(' OR ')
    const policy = options.injectable === true ? " AND m.inject_policy IN ('pinned','on-hit')" : ''
    const sql = `SELECT m.*, bm25(memories_fts) AS fts_rank FROM memories_fts f JOIN memories m ON m.rowid = f.rowid WHERE memories_fts MATCH ? AND m.status = 'active' AND m.kind IN (${this._placeholders(kinds.length)}) AND m.space_id IN (${this._placeholders(spaceIds.length)}) AND (m.valid_until IS NULL OR m.valid_until > ?) AND (m.valid_from IS NULL OR m.valid_from <= ?)${policy} ORDER BY fts_rank LIMIT 60`
    try { return this.db.prepare(sql).all(match, ...kinds, ...spaceIds, now, now) } catch { return [] }
  }

  likeRows(spaceIds, kinds, query, now = Date.now(), options = {}) {
    if (!spaceIds.length || !kinds.length) return []
    const q = `%${normalizeText(query)}%`
    const policy = options.injectable === true ? " AND inject_policy IN ('pinned','on-hit')" : ''
    const sql = `SELECT * FROM memories WHERE status = 'active' AND kind IN (${this._placeholders(kinds.length)}) AND space_id IN (${this._placeholders(spaceIds.length)}) AND (valid_until IS NULL OR valid_until > ?) AND (valid_from IS NULL OR valid_from <= ?)${policy} AND (body LIKE ? OR title LIKE ? OR keywords LIKE ?) LIMIT 60`
    return this.db.prepare(sql).all(...kinds, ...spaceIds, now, now, q, q, q)
  }

  pinnedMemories(spaceIds, now = Date.now()) {
    if (!spaceIds.length) return []
    return this.db.prepare(`
      SELECT * FROM memories WHERE status = 'active' AND kind = 'semantic'
        AND inject_policy = 'pinned' AND space_id IN (${this._placeholders(spaceIds.length)})
        AND (valid_until IS NULL OR valid_until > ?) AND (valid_from IS NULL OR valid_from <= ?)
      ORDER BY importance DESC, updated_at DESC
    `).all(...spaceIds, now, now).map(rowToMemory)
  }

  // One joined query for all active procedures in the attached spaces. The
  // recall path must not issue one procedure lookup per candidate.
  activeProcedures(spaceIds, now = Date.now(), options = {}) {
    if (!spaceIds.length) return []
    const policy = options.injectable === true ? " AND m.inject_policy IN ('pinned','on-hit')" : ''
    return this.db.prepare(`
      SELECT m.*, p.memory_id AS p_memory_id, p.name AS p_name, p.when_to_use AS p_when_to_use, p.preconditions AS p_preconditions,
        p.steps_json AS p_steps_json, p.pitfalls AS p_pitfalls, p.success_count AS p_success_count, p.failure_count AS p_failure_count, p.last_verified_at AS p_last_verified_at
      FROM memories m JOIN procedures p ON p.memory_id = m.id
      WHERE m.status = 'active' AND m.kind = 'procedural'
        AND m.space_id IN (${this._placeholders(spaceIds.length)})
        AND (m.valid_until IS NULL OR m.valid_until > ?) AND (m.valid_from IS NULL OR m.valid_from <= ?)${policy}
    `).all(...spaceIds, now, now).map((row) => ({
      memory: rowToMemory(row),
      proc: {
        memory_id: row.p_memory_id, name: row.p_name, when_to_use: row.p_when_to_use, preconditions: row.p_preconditions,
        steps_json: row.p_steps_json, pitfalls: row.p_pitfalls, success_count: row.p_success_count, failure_count: row.p_failure_count,
        last_verified_at: row.p_last_verified_at,
      },
    }))
  }

  getProcedure(id) {
    return this.db.prepare('SELECT * FROM procedures WHERE memory_id = ?').get(String(id))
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
