import { looksLikeRememberRequest, looksLikeForgetRequest, formatDate, truncate, parseJson } from './util.js'

function readGate(service, sessionId, cwd = null) {
  if (service.isEphemeral(sessionId)) return { ok: false, policy: null, error: 'DENIED: 本会话为 ephemeral（敏感/临时），不读写记忆' }
  const policy = service.policy.ensurePolicy(sessionId, cwd, service.now())
  if (policy.readMode === 'off') return { ok: false, policy, error: 'DENIED: 本会话记忆读取已关闭（read_mode=off）' }
  return { ok: true, policy }
}

export function toolSearch(service, sessionId, args = {}, cwd = null) {
  const gate = readGate(service, sessionId, cwd)
  if (!gate.ok) return JSON.stringify({ ok: false, error: gate.error })
  const policy = gate.policy
  let spaces = policy.readSpaces
  if (args.space) {
    if (!spaces.includes(args.space)) return JSON.stringify({ ok: false, error: `DENIED: 空间 ${args.space} 未 attach 到本会话` })
    spaces = [args.space]
  }
  const kinds = Array.isArray(args.kinds) && args.kinds.length ? args.kinds : ['semantic', 'reflective']
  const topK = Math.max(1, Math.min(20, Number(args.topK) || 5))
  const hits = service.retrieveMemories({ spaceIds: spaces, kinds, query: String(args.query ?? ''), limit: topK })
  if (!hits.length) return JSON.stringify({ ok: true, hits: [], text: 'No relevant memories found.' })
  return JSON.stringify({
    ok: true,
    hits: hits.map((h) => ({ id: h.memory.id, kind: h.memory.kind, space: h.memory.spaceId, title: h.memory.title, snippet: truncate(h.memory.body, 240), date: formatDate(h.memory.updatedAt), confidence: h.memory.confidence, score: Number(h.score.toFixed(3)) })),
  })
}

export function toolGet(service, sessionId, args = {}, cwd = null) {
  const gate = readGate(service, sessionId, cwd)
  if (!gate.ok) return JSON.stringify({ ok: false, error: gate.error })
  const mem = service.repo.getMemory(args.id)
  if (!mem) return JSON.stringify({ ok: false, error: 'NOT_FOUND' })
  if (!gate.policy.readSpaces.includes(mem.spaceId)) return JSON.stringify({ ok: false, error: 'DENIED: 该记忆不在本会话可读空间内' })
  return JSON.stringify({ ok: true, memory: { id: mem.id, kind: mem.kind, space: mem.spaceId, title: mem.title, body: mem.body, date: formatDate(mem.updatedAt), confidence: mem.confidence, importance: mem.importance, status: mem.status, injectPolicy: mem.injectPolicy }, sources: service.repo.getSources(mem.id) })
}

export async function toolRemember(service, sessionId, args = {}, cwd = null) {
  if (service.isEphemeral(sessionId)) return JSON.stringify({ ok: false, error: 'DENIED: 本会话为 ephemeral（敏感/临时），不读写记忆' })
  const rt = service.rt(sessionId)
  if (!looksLikeRememberRequest(rt.lastUserText)) {
    return JSON.stringify({ ok: false, error: 'DENIED: 需要用户明确要求（例如说「记住…」）才能写入；请先询问用户确认。' })
  }
  const res = await service.rememberExplicit(sessionId, String(args.text ?? ''), { cwd, space: args.space })
  return JSON.stringify(res.ok ? { ok: true, id: res.memory?.id, status: res.memory?.status, text: res.text } : { ok: false, error: res.text, code: res.code })
}

export function toolForget(service, sessionId, args = {}, cwd = null) {
  const rt = service.rt(sessionId)
  if (!looksLikeForgetRequest(rt.lastUserText)) {
    return JSON.stringify({ ok: false, error: 'DENIED: 删除记忆需要用户明确确认（例如说「忘掉…」）。' })
  }
  const gate = readGate(service, sessionId, cwd)
  if (!gate.ok) return JSON.stringify({ ok: false, error: gate.error })
  const mem = service.repo.getMemory(args.id)
  if (!mem) return JSON.stringify({ ok: false, error: 'NOT_FOUND' })
  if (!gate.policy.readSpaces.includes(mem.spaceId)) {
    return JSON.stringify({ ok: false, error: 'DENIED: 该记忆不在本会话可读空间内' })
  }
  const res = service.forgetMemory(args.id, { actor: 'model', sessionId })
  return JSON.stringify({ ok: res.ok, text: res.text })
}

export function toolEpisodeSearch(service, sessionId, args = {}, cwd = null) {
  const gate = readGate(service, sessionId, cwd)
  if (!gate.ok) return JSON.stringify({ ok: false, error: gate.error })
  const limit = Math.max(1, Math.min(20, Number(args.limit) || 5))
  const hits = service.retrieveMemories({ spaceIds: gate.policy.readSpaces, kinds: ['episodic'], query: String(args.query ?? ''), limit })
  return JSON.stringify({ ok: true, hits: hits.map((h) => ({ id: h.memory.id, title: h.memory.title, summary: h.memory.body, outcome: h.memory.payload?.outcome ?? 'unknown', sessionId: h.memory.payload?.sessionId ?? h.memory.originSessionId ?? null, date: formatDate(h.memory.updatedAt), score: Number(h.score.toFixed(3)) })) })
}

export function toolProcedureGet(service, sessionId, args = {}, cwd = null) {
  const gate = readGate(service, sessionId, cwd)
  if (!gate.ok) return JSON.stringify({ ok: false, error: gate.error })
  const mem = service.repo.getMemory(args.id)
  if (!mem || mem.kind !== 'procedural') return JSON.stringify({ ok: false, error: 'NOT_FOUND' })
  if (!gate.policy.readSpaces.includes(mem.spaceId)) return JSON.stringify({ ok: false, error: 'DENIED: 该流程不在本会话可读空间内' })
  const proc = service.repo.getProcedure(mem.id)
  if (!proc) return JSON.stringify({ ok: false, error: 'NOT_FOUND' })
  return JSON.stringify({ ok: true, procedure: { id: mem.id, name: proc.name, whenToUse: proc.when_to_use, preconditions: proc.preconditions, steps: parseJson(proc.steps_json, []), pitfalls: proc.pitfalls, successCount: proc.success_count, failureCount: proc.failure_count, lastVerifiedAt: proc.last_verified_at } })
}

export function toolReflectionList(service, sessionId, args = {}, cwd = null) {
  const gate = readGate(service, sessionId, cwd)
  if (!gate.ok) return JSON.stringify({ ok: false, error: gate.error })
  const all = service.repo.list({ kind: 'reflective', spaceIds: gate.policy.readSpaces, limit: 100 })
  return JSON.stringify({ ok: true, reflections: all.map((m) => ({ id: m.id, statement: m.body, status: m.status, confidence: m.confidence, date: formatDate(m.updatedAt) })) })
}

export function toolWorkingGet(service, sessionId, args = {}, cwd = null) {
  if (service.isEphemeral(sessionId)) return JSON.stringify({ ok: false, error: 'DENIED: 本会话为 ephemeral（敏感/临时），不读写记忆' })
  const policy = service.policy.ensurePolicy(sessionId, cwd, service.now())
  if (policy.readMode === 'off' && policy.writeMode === 'off') return JSON.stringify({ ok: false, error: 'DENIED: 本会话记忆已关闭' })
  const row = service.working.get(sessionId)
  return JSON.stringify({ ok: true, working: row ? { goal: row.goal, plan: row.plan, openLoops: row.openLoops, decided: row.decided, recentSummary: row.recentSummary } : null })
}
