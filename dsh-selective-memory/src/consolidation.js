import { rowToMemory } from './memories.js'
import { normalizeKey, normalizeText, parseJson, truncate, relevanceTerms, procedureSignature } from './util.js'

const DAY = 86400000

export class Consolidator {
  constructor({ repo, policy, working, writer, cfg, now }) {
    this.repo = repo
    this.db = repo.db
    this.policy = policy
    this.working = working
    this.writer = writer
    this.cfg = cfg
    this.now = now
  }

  consolidate(spaceIds = null) {
    const now = this.now()
    let spaces = spaceIds
    if (!spaces) {
      spaces = this.db.prepare('SELECT a.space_id FROM space_activity a JOIN spaces s ON s.id = a.space_id ORDER BY a.changed_at DESC, a.space_id').all().map((row) => row.space_id)
    }
    const summary = { spaces: [], expired: 0, proceduresCreated: 0, reflectionsCreated: 0, retired: 0, archived: 0 }
    for (const space of spaces) {
      summary.expired += this.expireCandidates(space, now)
      summary.proceduresCreated += this.inferProcedures(space, now)
      summary.reflectionsCreated += this.inferReflections(space, now)
      const d = this.decayAndRetire(space, now)
      summary.retired += d.retired
      summary.archived += d.archived
      summary.spaces.push(space)
      this.repo.clearSpaceDirty(space)
    }
    if (summary.spaces.length > 0) {
      const result = this.db.prepare('INSERT INTO consolidation_runs(ran_at, spaces_json, procedures_created, reflections_created, expired, retired, archived) VALUES (?, ?, ?, ?, ?, ?, ?)').run(now, JSON.stringify(summary.spaces), summary.proceduresCreated, summary.reflectionsCreated, summary.expired, summary.retired, summary.archived)
      summary.runId = Number(result.lastInsertRowid)
      summary.ranAt = now
    }
    this.working.clearExpired(now)
    return summary
  }

  listConsolidationRuns(limit = 10) {
    const lim = Math.max(1, Math.min(100, Number(limit) || 10))
    return this.db.prepare('SELECT * FROM consolidation_runs ORDER BY ran_at DESC, id DESC LIMIT ?').all(lim).map((row) => ({
      id: row.id, at: row.ran_at, spaces: parseJson(row.spaces_json, []),
      proceduresCreated: row.procedures_created, reflectionsCreated: row.reflections_created,
      expired: row.expired, retired: row.retired, archived: row.archived,
    }))
  }

  _spaceHasData(spaceId) {
    const a = this.db.prepare('SELECT count(*) AS c FROM memories WHERE space_id = ?').get(spaceId)
    const b = this.db.prepare('SELECT count(*) AS c FROM workspace_policy WHERE write_space = ?').get(spaceId)
    return Number(a?.c ?? 0) > 0 || Number(b?.c ?? 0) > 0
  }

  expireCandidates(spaceId, now = this.now()) {
    const cutoff = now - this.cfg.candidateTtlDays * DAY
    const rows = this.db.prepare("SELECT * FROM memories WHERE space_id = ? AND status = 'candidate' AND created_at < ?").all(spaceId, cutoff)
    for (const row of rows) {
      this.repo.setStatus(row.id, 'archived', { action: 'archive', actor: 'consolidator', detail: { reason: 'candidate-expired' }, now })
    }
    return rows.length
  }

  inferProcedures(spaceId, now = this.now()) {
    const eps = this.repo.activeRows([spaceId], ['episodic'], now).map(rowToMemory)
    const groups = new Map()
    for (const ep of eps) {
      const steps = Array.isArray(ep.payload?.steps) ? ep.payload.steps.map((s) => String(s)).filter(Boolean) : []
      if (!steps.length) continue
      const sig = procedureSignature(steps)
      const session = ep.originSessionId ?? ep.payload?.sessionId ?? ep.id
      const g = groups.get(sig) ?? { steps, successes: [], failures: [], successSessions: new Set() }
      if (ep.payload?.outcome === 'success') {
        g.successes.push(ep)
        g.successSessions.add(session)
      } else if (ep.payload?.outcome === 'failure') {
        g.failures.push(ep)
      }
      groups.set(sig, g)
    }
    const existingRows = this.db.prepare("SELECT m.id, m.status, m.origin, p.steps_json FROM memories m JOIN procedures p ON p.memory_id = m.id WHERE m.kind = 'procedural' AND m.space_id = ?").all(spaceId)
    const bySignature = new Map()
    for (const row of existingRows) {
      const sig = procedureSignature(parseJson(row.steps_json, []))
      const list = bySignature.get(sig) ?? []
      list.push(row)
      bySignature.set(sig, list)
    }
    const min = this.cfg.procedureMinSuccesses
    const updateStats = (memoryId, g) => {
      const latest = g.successes.length ? Math.max(...g.successes.map((ep) => ep.updatedAt ?? 0)) : null
      this.db.prepare('UPDATE procedures SET success_count = ?, failure_count = ?, last_verified_at = ? WHERE memory_id = ?').run(g.successes.length, g.failures.length, latest, memoryId)
    }
    let created = 0
    for (const [sig, g] of groups) {
      const existing = (bySignature.get(sig) ?? []).filter((row) => ['active', 'candidate', 'draft', 'disputed'].includes(row.status))
      if (existing.length) {
        for (const row of existing) {
          updateStats(row.id, g)
          if (row.status === 'active' && row.origin === 'consolidated' && g.successSessions.size < min) {
            this.repo.setStatus(row.id, 'candidate', { action: 'demote', actor: 'consolidator', detail: { reason: 'evidence-insufficient' }, now })
          }
        }
        continue
      }
      if (g.successSessions.size < min || g.failures.length > 0) continue
      const first = g.successes[0]
      const name = `自动流程：${truncate(g.steps.slice(0, 3).join(' → '), 60)}`
      const when = `当任务涉及：${truncate(g.steps.slice(0, 4).join('、'), 80)}`
      const mem = this.writer.createProcedure({ spaceId, sessionId: first.originSessionId ?? first.payload?.sessionId ?? null, proc: { name, whenToUse: when, preconditions: '', steps: g.steps, pitfalls: '', keywords: g.steps.join(' ') }, status: 'candidate', actor: 'consolidator', now })
      updateStats(mem.id, g)
      created += 1
    }
    // Recompute procedures whose episodes are gone; consolidated active ones lose auto-injection.
    for (const [sig, rows] of bySignature) {
      if (groups.has(sig)) continue
      for (const row of rows) {
        this.db.prepare('UPDATE procedures SET success_count = 0, failure_count = 0, last_verified_at = NULL WHERE memory_id = ?').run(row.id)
        if (row.status === 'active' && row.origin === 'consolidated') {
          this.repo.setStatus(row.id, 'candidate', { action: 'demote', actor: 'consolidator', detail: { reason: 'evidence-missing' }, now })
        }
      }
    }
    return created
  }

  inferReflections(spaceId, now = this.now()) {
    const eps = this.repo.activeRows([spaceId], ['episodic'], now).map(rowToMemory)
    const verifiedSemantics = this.repo.activeRows([spaceId], ['semantic'], now).map(rowToMemory)
      .filter((m) => m.origin === 'user_explicit' || m.origin === 'user_confirmed')
    const semanticsFor = (key) => verifiedSemantics.filter((m) => normalizeKey(m.body) === key)
    const groups = new Map()
    for (const ep of eps) {
      const lesson = normalizeText(ep.payload?.lesson ?? '')
      if (!lesson) continue
      const key = normalizeKey(lesson)
      const g = groups.get(key) ?? { statement: lesson, episodes: [] }
      g.episodes.push(ep)
      groups.set(key, g)
    }
    const existingRows = this.db.prepare("SELECT m.id, m.status, m.origin, lower(m.body) AS body_key, r.evidence_json FROM memories m JOIN reflections r ON r.memory_id = m.id WHERE m.kind = 'reflective' AND m.space_id = ?").all(spaceId)
    const uniqueBySession = (episodes) => {
      const bySession = new Map()
      for (const ep of episodes) {
        const session = ep.originSessionId ?? ep.payload?.sessionId ?? ep.id
        const prior = bySession.get(session)
        if (!prior || (ep.updatedAt ?? 0) >= (prior.updatedAt ?? 0)) bySession.set(session, ep)
      }
      return [...bySession.values()]
    }
    const setEvidence = (id, evidence, when) => {
      this.db.prepare('UPDATE reflections SET support_count = ?, last_supported_at = ?, evidence_json = ? WHERE memory_id = ?').run(evidence.length, when, JSON.stringify(evidence.map((e) => e.id)), id)
    }
    const min = this.cfg.reflectionMinEvidence
    const processed = new Set()
    let created = 0
    for (const [key, g] of groups) {
      const evidence = [...uniqueBySession(g.episodes), ...semanticsFor(key)]
      if (!evidence.length) continue
      const existing = existingRows.find((row) => row.body_key === key && ['draft', 'active', 'disputed'].includes(row.status))
      const latest = Math.max(...evidence.map((ep) => ep.updatedAt ?? 0))
      if (existing) {
        processed.add(existing.id)
        setEvidence(existing.id, evidence, latest || now)
        if (existing.status === 'active' && evidence.length < min) {
          this.repo.updateMemory(existing.id, { status: 'draft' }, { action: 'demote', actor: 'consolidator', detail: { reason: 'evidence-insufficient' }, now })
        } else if (existing.status !== 'disputed') {
          this.repo.updateMemory(existing.id, { confidence: Math.min(0.95, 0.4 + 0.15 * evidence.length) }, { action: 'update', actor: 'consolidator', detail: { reason: 'evidence-refreshed', support: evidence.length }, now })
        }
        continue
      }
      if (evidence.length < min) continue
      const confidence = Math.min(0.95, 0.4 + 0.15 * evidence.length)
      const mem = this.repo.insertMemory({
        kind: 'reflective', spaceId, title: truncate(g.statement, 40), body: g.statement, keywords: relevanceTerms(g.statement).slice(0, 30).join(' '),
        payload: { statement: g.statement, evidence: evidence.map((e) => e.id), supportCount: evidence.length }, importance: 0.6, confidence, status: 'draft', injectPolicy: 'on-hit',
        originSessionId: null, origin: 'consolidated',
      }, { actor: 'consolidator', now })
      this.db.prepare('INSERT INTO reflections(memory_id, statement, support_count, last_supported_at, evidence_json) VALUES (?, ?, ?, ?, ?)').run(mem.id, g.statement, evidence.length, latest || now, JSON.stringify(evidence.map((e) => e.id)))
      this.repo.addSource(mem.id, { sessionId: evidence[0].originSessionId ?? evidence[0].payload?.sessionId ?? '', turnId: null, messageIds: [], quote: truncate(g.statement, 200) }, now)
      created += 1
    }
    // Recheck unprocessed reflections: evidence loss must not leave them active/injectable.
    for (const row of existingRows) {
      if (processed.has(row.id) || !['draft', 'active', 'disputed'].includes(row.status)) continue
      const evidence = [
        ...uniqueBySession(eps.filter((ep) => normalizeKey(ep.payload?.lesson ?? '') === row.body_key)),
        ...semanticsFor(row.body_key),
      ]
      const latest = evidence.length ? Math.max(...evidence.map((ep) => ep.updatedAt ?? 0)) : null
      this.db.prepare('UPDATE reflections SET support_count = ?, last_supported_at = COALESCE(?, last_supported_at), evidence_json = ? WHERE memory_id = ?').run(evidence.length, latest, JSON.stringify(evidence.map((e) => e.id)), row.id)
      if (row.status === 'active' && evidence.length < min) {
        this.repo.updateMemory(row.id, { status: 'draft' }, { action: 'demote', actor: 'consolidator', detail: { reason: 'evidence-missing' }, now })
      }
    }
    return created
  }

  decayAndRetire(spaceId, now = this.now()) {
    let retired = 0, archived = 0
    const expired = this.db.prepare("SELECT id FROM memories WHERE space_id = ? AND status = 'active' AND valid_until IS NOT NULL AND valid_until <= ?").all(spaceId, now)
    for (const row of expired) {
      this.repo.setStatus(row.id, 'retired', { action: 'retire', actor: 'consolidator', detail: { reason: 'expired' }, now }); retired += 1
    }
    const staleCutoff = now - 180 * DAY
    const stale = this.db.prepare("SELECT id FROM memories WHERE space_id = ? AND status = 'active' AND inject_policy <> 'pinned' AND updated_at < ? AND last_used_at IS NULL").all(spaceId, staleCutoff)
    for (const row of stale) {
      this.repo.setStatus(row.id, 'archived', { action: 'archive', actor: 'consolidator', detail: { reason: 'unused-180d' }, now }); archived += 1
    }
    const activeRefs = this.db.prepare("SELECT id, confidence, last_used_at, updated_at FROM memories WHERE space_id = ? AND kind = 'reflective' AND status = 'active' ORDER BY COALESCE(last_used_at, 0) DESC, confidence ASC").all(spaceId)
    if (activeRefs.length > this.cfg.maxActiveReflectionsPerSpace) {
      const overflow = activeRefs.slice(this.cfg.maxActiveReflectionsPerSpace)
      for (const row of overflow) {
        this.repo.setStatus(row.id, 'retired', { action: 'retire', actor: 'consolidator', detail: { reason: 'reflection-cap' }, now }); retired += 1
      }
    }
    return { retired, archived }
  }
}
