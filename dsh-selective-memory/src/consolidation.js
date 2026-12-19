import { rowToMemory } from './memories.js'
import { sha256, normalizeKey, normalizeText, parseJson, truncate, relevanceTerms } from './util.js'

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
    if (!spaces) spaces = this.policy.listSpaces().map((s) => s.id).filter((id) => this._spaceHasData(id))
    const summary = { spaces: [], expired: 0, proceduresCreated: 0, reflectionsCreated: 0, retired: 0, archived: 0 }
    for (const space of spaces) {
      summary.expired += this.expireCandidates(space, now)
      summary.proceduresCreated += this.inferProcedures(space, now)
      summary.reflectionsCreated += this.inferReflections(space, now)
      const d = this.decayAndRetire(space, now)
      summary.retired += d.retired
      summary.archived += d.archived
      summary.spaces.push(space)
    }
    this.working.clearExpired(now)
    return summary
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
    const eps = this.repo.activeRows([spaceId], ['episodic'], now).map(rowToMemory).filter((m) => m.payload?.outcome === 'success')
    const groups = new Map()
    for (const ep of eps) {
      const steps = Array.isArray(ep.payload?.steps) ? ep.payload.steps.map((s) => normalizeKey(s)).filter(Boolean) : []
      if (!steps.length) continue
      const sig = sha256(steps.join('|'))
      const g = groups.get(sig) ?? { steps, episodes: [] }
      g.episodes.push(ep)
      groups.set(sig, g)
    }
    let created = 0
    let signatures
    for (const [sig, g] of groups) {
      if (g.episodes.length < this.cfg.procedureMinSuccesses) continue
      if (!signatures) {
        const procedures = this.db.prepare("SELECT m.payload_json FROM memories m JOIN procedures p ON p.memory_id = m.id WHERE m.kind = 'procedural' AND m.space_id = ?").all(spaceId)
        signatures = new Set(procedures.map((r) => parseJson(r.payload_json, {}).signature))
      }
      if (signatures.has(sig)) continue
      const first = g.episodes[0]
      const stepsRaw = Array.isArray(first.payload?.steps) ? first.payload.steps : g.steps
      const name = `自动流程：${truncate(stepsRaw.slice(0, 3).join(' → '), 60)}`
      const when = `当任务涉及：${truncate(stepsRaw.slice(0, 4).join('、'), 80)}`
      this.writer.createProcedure({ spaceId, proc: { name, whenToUse: when, preconditions: '', steps: stepsRaw, pitfalls: '', keywords: stepsRaw.join(' ') }, status: 'candidate', actor: 'consolidator', now })
      created += 1
    }
    return created
  }

  inferReflections(spaceId, now = this.now()) {
    const eps = this.repo.activeRows([spaceId], ['episodic'], now).map(rowToMemory)
    const groups = new Map()
    for (const ep of eps) {
      const lesson = normalizeText(ep.payload?.lesson ?? '')
      if (!lesson) continue
      const key = normalizeKey(lesson)
      const g = groups.get(key) ?? { statement: lesson, episodes: [] }
      g.episodes.push(ep)
      groups.set(key, g)
    }
    let created = 0
    for (const [key, g] of groups) {
      if (g.episodes.length < this.cfg.reflectionMinEvidence) continue
      const existing = this.db.prepare("SELECT id FROM memories WHERE kind = 'reflective' AND space_id = ? AND lower(body) = ? LIMIT 1").get(spaceId, key)
      if (existing) continue
      const evidence = g.episodes.map((e) => e.id)
      const confidence = Math.min(0.95, 0.4 + 0.15 * g.episodes.length)
      const mem = this.repo.insertMemory({
        kind: 'reflective', spaceId, title: truncate(g.statement, 40), body: g.statement, keywords: relevanceTerms(g.statement).slice(0, 30).join(' '),
        payload: { statement: g.statement, evidence, supportCount: g.episodes.length }, importance: 0.6, confidence, status: 'draft', injectPolicy: 'on-hit',
        originSessionId: null,
      }, { actor: 'consolidator', now })
      this.db.prepare('INSERT INTO reflections(memory_id, statement, support_count, last_supported_at, evidence_json) VALUES (?, ?, ?, ?, ?)').run(mem.id, g.statement, g.episodes.length, now, JSON.stringify(evidence))
      this.repo.addSource(mem.id, { sessionId: g.episodes[0].originSessionId ?? '', turnId: null, messageIds: [], quote: truncate(g.statement, 200) }, now)
      created += 1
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
