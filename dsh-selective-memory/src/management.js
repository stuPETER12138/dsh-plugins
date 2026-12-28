const PENDING_STATUSES = ['candidate', 'draft', 'disputed']

export function buildPanelState(service) {
  let policies = []
  try {
    policies = service.db.prepare('SELECT * FROM session_policy ORDER BY updated_at DESC LIMIT 30').all().map((r) => ({ sessionId: r.session_id, readMode: r.read_mode, writeMode: r.write_mode, readSpaces: JSON.parse(r.read_spaces_json || '[]'), writeSpace: r.write_space, updatedAt: r.updated_at, writesUsed: service.repo.countCreatedBySession(r.session_id), maxWritesPerSession: service.cfg.maxWritesPerSession }))
  } catch {}
  const spaces = service.policy.listSpaces()
  const byStatus = Object.create(null)
  for (const row of service.db.prepare('SELECT status, count(*) AS count FROM memories GROUP BY status').all()) {
    byStatus[row.status] = Number(row.count)
  }
  const bySpace = Object.create(null)
  for (const row of service.db.prepare('SELECT space_id, status, count(*) AS count FROM memories GROUP BY space_id, status').all()) {
    const bucket = bySpace[row.space_id] ?? (bySpace[row.space_id] = { total: 0, active: 0, pending: 0 })
    const count = Number(row.count)
    bucket.total += count
    if (row.status === 'active') bucket.active += count
    if (PENDING_STATUSES.includes(row.status)) bucket.pending += count
  }
  const totalMemories = Object.values(byStatus).reduce((sum, count) => sum + count, 0)
  const activeMemories = byStatus.active ?? 0
  const pendingReviews = PENDING_STATUSES.reduce((sum, status) => sum + (byStatus[status] ?? 0), 0)
  const injectionsTotal = Number(service.db.prepare('SELECT count(*) AS count FROM injection_log').get()?.count ?? 0)
  const eventsTotal = Number(service.db.prepare('SELECT count(*) AS count FROM memory_events').get()?.count ?? 0)
  return {
    now: service.now(),
    spaces,
    memories: service.repo.list({ limit: 500 }),
    candidates: service.repo.list({ statuses: PENDING_STATUSES, limit: 200 }),
    extractionWindows: service.listExtractionWindows(20),
    extractionWindowSummary: service.extractionWindowSummary(),
    consolidationRuns: service.listConsolidationRuns(10),
    injections: service.injectionLogs(50),
    events: service.memoryEvents(50),
    policies,
    summary: {
      totalMemories,
      activeMemories,
      pendingReviews,
      spaces: spaces.length,
      injectionsTotal,
      eventsTotal,
    },
    counts: { byStatus, bySpace },
  }
}

export function applyPanelAction(service, body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid request body' }
  switch (body.action) {
    case 'approve':
    case 'reject':
    case 'forget':
    case 'pin':
    case 'unpin':
    case 'challenge': {
      const id = typeof body.id === 'string' ? body.id : ''
      if (!id) return { ok: false, error: 'missing memory id' }
      if (body.action === 'approve') return service.approveMemory(id)
      if (body.action === 'reject') return service.rejectMemory(id)
      if (body.action === 'forget') return service.forgetMemory(id, { actor: 'user' })
      if (body.action === 'pin') return service.pinMemory(id, true)
      if (body.action === 'unpin') return service.pinMemory(id, false)
      return service.challengeReflection(id, typeof body.note === 'string' ? body.note : '')
    }
    case 'create-space':
      return service.policy.createSpace({
        id: typeof body.id === 'string' ? body.id.trim() : '',
        name: typeof body.name === 'string' ? body.name.trim() : undefined,
        kind: typeof body.kind === 'string' && body.kind ? body.kind : 'topic',
        description: typeof body.description === 'string' ? body.description.trim().slice(0, 400) : '',
      }, service.now())
    case 'consolidate':
      return { ok: true, summary: service.consolidate(), text: '已执行巩固' }
    case 'set-session-policy':
      return service.setSessionPolicy(body.sessionId, body.policy ?? body.patch ?? body.settings ?? {})
    case 'set-session-selection':
      return service.setSessionSelection(body.sessionId, body.memoryIds)
    case 'clear-session-selection':
      return service.clearSessionSelection(body.sessionId)
    case 'retry-window':
      return service.retryWindow(body.id)
    case 'discard-window':
      return service.discardWindow(body.id)
    default:
      return { ok: false, error: 'unknown action' }
  }
}
