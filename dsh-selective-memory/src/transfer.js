import fs from 'node:fs'
import path from 'node:path'
import { parseJson } from './util.js'

export class MemoryTransfer {
  constructor({ repo, policy, now }) {
    this.repo = repo
    this.db = repo.db
    this.policy = policy
    this.now = now
  }

  exportProcedureSkill(id, options = {}) {
    const mem = this.repo.getMemory(id)
    if (!mem || mem.kind !== 'procedural') return { ok: false, code: 'NOT_FOUND', text: '流程不存在' }
    const proc = this.repo.getProcedure(id)
    if (!proc) return { ok: false, code: 'NOT_FOUND', text: '流程不存在' }
    const steps = parseJson(proc.steps_json, [])
    const slug = 'procedure-' + id.slice(0, 8)
    const markdown = [
      '---',
      `name: ${slug}`,
      `description: ${String(proc.when_to_use || proc.name).replace(/\n/g, ' ').slice(0, 200)}`,
      '---',
      '',
      `# ${proc.name}`,
      '',
      '## When to use',
      proc.when_to_use || '(未指定)',
      '',
      '## Preconditions',
      proc.preconditions || '(未指定)',
      '',
      '## Steps',
      ...steps.map((s, i) => `${i + 1}. ${s}`),
      '',
      '## Pitfalls',
      proc.pitfalls || '(无)',
      '',
      '> Candidate generated from selective-memory. Review before installing as a DSH skill.',
    ].join('\n')
    let outPath = null
    if (options.write && options.dataDir) {
      const outDir = path.join(options.dataDir, 'skill-candidates')
      fs.mkdirSync(outDir, { recursive: true })
      outPath = path.join(outDir, slug + '.md')
      fs.writeFileSync(outPath, markdown, 'utf8')
    }
    this.repo.recordEvent({ memoryId: id, sessionId: null, action: 'export-skill', actor: 'user', detail: { path: outPath }, now: this.now() })
    return { ok: true, path: outPath, markdown, text: '已生成 SKILL.md 候选' + (outPath ? `：${outPath}` : '') }
  }

  // ── panel / export / integrity ───────────────────────────────────────
  integrityReport() {
    const one = (sql) => Number(this.db.prepare(sql).get()?.c ?? 0)
    const orphans = one('SELECT count(*) AS c FROM memories m WHERE NOT EXISTS (SELECT 1 FROM memory_sources s WHERE s.memory_id = m.id)')
    const missingByKind = {
      episodic: one("SELECT count(*) AS c FROM memories m WHERE m.kind = 'episodic' AND NOT EXISTS (SELECT 1 FROM episodes e WHERE e.memory_id = m.id)"),
      procedural: one("SELECT count(*) AS c FROM memories m WHERE m.kind = 'procedural' AND NOT EXISTS (SELECT 1 FROM procedures p WHERE p.memory_id = m.id)"),
      reflective: one("SELECT count(*) AS c FROM memories m WHERE m.kind = 'reflective' AND NOT EXISTS (SELECT 1 FROM reflections r WHERE r.memory_id = m.id)"),
    }
    const missingExtensions = Object.values(missingByKind).reduce((sum, n) => sum + n, 0)
    const weakSources = one("SELECT count(*) AS c FROM memory_sources WHERE trim(COALESCE(session_id, '')) = '' AND (message_ids IS NULL OR message_ids = '[]')")
    const memories = one('SELECT count(*) AS c FROM memories')
    let ftsRows = null
    try { ftsRows = one('SELECT count(*) AS c FROM memories_fts') } catch {}
    const ftsMismatch = ftsRows === null ? null : Math.abs(ftsRows - memories)
    return {
      ok: orphans === 0 && missingExtensions === 0 && weakSources === 0 && (ftsMismatch ?? 0) === 0,
      orphans,
      missingExtensions,
      missingByKind,
      weakSources,
      memories,
      ftsRows,
      ftsMismatch,
    }
  }

  exportData() {
    return {
      format: 'dsh-selective-memory/v1',
      exportedAt: this.now(),
      spaces: this.policy.listSpaces(),
      memories: this.db.prepare('SELECT * FROM memories ORDER BY created_at').all(),
      sources: this.db.prepare('SELECT * FROM memory_sources ORDER BY id').all(),
      episodes: this.db.prepare('SELECT * FROM episodes').all(),
      procedures: this.db.prepare('SELECT * FROM procedures').all(),
      reflections: this.db.prepare('SELECT * FROM reflections').all(),
    }
  }

  importData(data) {
    const summary = { spaces: 0, memories: 0, skipped: 0, sources: 0 }
    if (!data || typeof data !== 'object') return summary
    const now = this.now()
    for (const s of data.spaces ?? []) {
      if (!this.policy.getSpace(s.id)) {
        this.db.prepare('INSERT INTO spaces(id, name, kind, description, created_at) VALUES (?, ?, ?, ?, ?)').run(String(s.id), s.name ?? s.id, s.kind ?? 'topic', s.description ?? '', s.created_at ?? now)
        summary.spaces += 1
      }
    }
    const idMap = new Map()
    const newMemoryIds = []
    for (const m of data.memories ?? []) {
      const existing = this.repo.getMemory(m.id) ?? (m.row_hash ? this.repo.findByRowHash(m.row_hash) : null)
      if (existing) { idMap.set(m.id, existing.id); summary.skipped += 1; continue }
      const mem = { id: m.id, kind: m.kind, spaceId: m.space_id, title: m.title ?? '', body: m.body ?? '', keywords: m.keywords ?? '', payload: parseJson(m.payload_json, {}), importance: m.importance, confidence: m.confidence, status: m.status, injectPolicy: m.inject_policy, validFrom: m.valid_from, validUntil: m.valid_until, supersedes: m.supersedes ?? null, originSessionId: m.origin_session_id, rowHash: m.row_hash, claimKey: m.claim_key ?? null, origin: m.origin ?? 'legacy', lastConfirmedAt: m.last_confirmed_at ?? null }
      this.repo.insertMemory(mem, { actor: 'user', now })
      summary.memories += 1
      newMemoryIds.push(m.id)
      idMap.set(m.id, m.id)
    }
    for (const e of data.episodes ?? []) {
      const mid = idMap.get(e.memory_id)
      if (!mid) continue
      if (!this.db.prepare('SELECT 1 FROM episodes WHERE memory_id = ?').get(mid)) {
        this.db.prepare('INSERT INTO episodes(memory_id, session_id, workspace_path, started_at, ended_at, outcome, decisions_json, artifacts_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(mid, e.session_id ?? '', e.workspace_path ?? null, e.started_at ?? now, e.ended_at ?? null, e.outcome ?? 'unknown', e.decisions_json ?? '[]', e.artifacts_json ?? '[]')
      }
    }
    for (const p of data.procedures ?? []) {
      const mid = idMap.get(p.memory_id)
      if (!mid) continue
      if (!this.db.prepare('SELECT 1 FROM procedures WHERE memory_id = ?').get(mid)) {
        this.db.prepare('INSERT INTO procedures(memory_id, name, when_to_use, preconditions, steps_json, pitfalls, success_count, failure_count, last_verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(mid, p.name ?? '', p.when_to_use ?? '', p.preconditions ?? '', p.steps_json ?? '[]', p.pitfalls ?? '', p.success_count ?? 0, p.failure_count ?? 0, p.last_verified_at ?? null)
      }
    }
    for (const r of data.reflections ?? []) {
      const mid = idMap.get(r.memory_id)
      if (!mid) continue
      if (!this.db.prepare('SELECT 1 FROM reflections WHERE memory_id = ?').get(mid)) {
        this.db.prepare('INSERT INTO reflections(memory_id, statement, support_count, last_supported_at, evidence_json) VALUES (?, ?, ?, ?, ?)').run(mid, r.statement ?? '', r.support_count ?? 0, r.last_supported_at ?? null, r.evidence_json ?? '[]')
      }
    }
    for (const src of data.sources ?? []) {
      const mid = idMap.get(src.memory_id)
      if (!mid) continue
      const exists = this.db.prepare('SELECT 1 FROM memory_sources WHERE memory_id = ? AND session_id = ? AND quote = ?').get(mid, src.session_id ?? '', src.quote ?? '')
      if (exists) continue
      this.repo.addSource(mid, { sessionId: src.session_id ?? '', turnId: src.turn_id ?? null, messageIds: parseJson(src.message_ids, []), quote: src.quote ?? '' }, src.created_at ?? now)
      summary.sources += 1
    }
    for (const id of newMemoryIds) {
      const hasSource = this.db.prepare('SELECT 1 FROM memory_sources WHERE memory_id = ? LIMIT 1').get(String(id))
      if (!hasSource) throw new Error(`imported memory ${id} has no provenance source`)
    }
    return summary
  }
}
