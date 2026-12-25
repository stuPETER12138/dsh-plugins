import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase, SCHEMA_PATH } from '../src/db.js'
import { SelectiveMemoryService } from '../src/service.js'

export const quietLogger = { warn() {}, info() {}, error() {}, debug() {} }

export function createSvc(input = {}, configArg = null) {
  let options
  if (typeof input === 'function') options = { llm: input }
  else if (input && typeof input === 'object') options = { ...input }
  else options = { llm: null }
  if (configArg && options.config === undefined) options.config = configArg
  let db = options.db
  let ownsDb = false
  if (!db) { db = openDatabase(options.dbPath ?? ':memory:'); ownsDb = true }
  let calls = 0
  const baseLlm = options.llm ?? null
  const llm = baseLlm ? async (req) => { calls += 1; return await baseLlm(req) } : null
  const svc = new SelectiveMemoryService({ db, config: options.config ?? {}, llm, logger: quietLogger })
  return { svc, db, calls: () => calls, config: svc.cfg }
}

export const S = (id = 's1', cwd = 'D:/Project/X') => ({ id, header: { cwd } })

export function userEvent(text, seq = 1, id = null) {
  return { type: 'user/message', seq, data: { id: id ?? ('u-' + Math.random().toString(36).slice(2, 8)), role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } } }
}

export function assistantEvent(text, turn = 1, seq = 2, id = null) {
  return { type: 'assistant/message', seq, data: { turn, step: 1, message: { id: id ?? ('a-' + Math.random().toString(36).slice(2, 8)), content: [{ type: 'text', text }] } } }
}

export function toolCallEvent(name, args, seq = 3, turn = 1) {
  return { type: 'tool/call', seq, data: { turn, step: 1, callId: 'c-' + Math.random().toString(36).slice(2, 6), name, arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}) } }
}

export async function sendTurn(svc, session, turn, userText, assistantText, opts = {}) {
  const base = turn * 1000
  svc.onSessionEvent(session, { type: 'turn/start', seq: base, data: { turn } })
  svc.onSessionEvent(session, userEvent(userText, base + 1))
  let seq = base + 2
  if (Array.isArray(opts.steps)) {
    for (const step of opts.steps) {
      if (typeof step === 'string') {
        const idx = step.indexOf(' ')
        const name = idx >= 0 ? step.slice(0, idx) : step
        const args = idx >= 0 ? step.slice(idx + 1) : ''
        svc.onSessionEvent(session, toolCallEvent(name, args, seq++, turn))
      } else {
        svc.onSessionEvent(session, toolCallEvent(step.name, step.args ?? {}, seq++, turn))
      }
    }
  }
  if (assistantText !== null && assistantText !== undefined) {
    if (opts.beforeAssistantEvents) for (const ev of opts.beforeAssistantEvents) svc.onSessionEvent(session, { ...ev, seq: seq++ })
    svc.onSessionEvent(session, assistantEvent(assistantText, turn, seq++))
  }
  for (const ev of opts.extraEvents ?? []) svc.onSessionEvent(session, { ...ev, seq: seq++ })
  svc.onSessionEvent(session, { type: 'turn/end', seq: seq++, data: { turn, reason: opts.reason ?? { kind: 'completed' } } })
  await svc.flush()
  // Most legacy tests exercise one-turn boundaries; batch tests pass flush:false
  // and call flushWindow explicitly after several turns.
  if (opts.flush !== false) await svc.flushWindow(session.id, 'test')
}

export async function seedMemory(svc, seed = {}) {
  const space = seed.space ?? 'profile'
  const id = seed.sessionId ?? ('seed-' + Math.random().toString(36).slice(2, 8))
  const res = await svc.rememberExplicit(id, seed.text, { space, subject: seed.subject, attribute: seed.attribute, value: seed.value, category: seed.category, cwd: seed.cwd ?? null })
  if (!res.ok) throw new Error('seedMemory failed: ' + res.text)
  return res.memory
}

export async function seedFolder(svc) {
  await svc.handleCommand('seed-admin', 'space-add project:a project', { cwd: null })
  await svc.handleCommand('seed-admin', 'space-add project:b project')
  await svc.handleCommand('seed-admin', 'space-add research topic')
}

export const DEFAULT_LLM = async ({ userText }) => JSON.stringify({
  semantic: [{
    title: '依赖管理偏好',
    content: '用户偏好用 pnpm，不用 npm。',
    subject: 'user',
    attribute: 'package_manager',
    value: 'pnpm',
    category: 'tooling',
    confidence: 0.9,
    importance: 0.6,
    keywords: ['pnpm', '依赖', '包管理'],
    quote: '以后都用 pnpm，别用 npm'
  }],
  episodic: { title: '讨论包管理器', summary: '用户说明以后都用 pnpm，别用 npm。', outcome: 'success', decisions: [], artifacts: [], lesson: '用户偏好 pnpm', keywords: ['pnpm', 'npm'] },
  procedural: [],
  working: { goal: '统一包管理器', plan: ['把 npm 换 pnpm'], open_loops: [], decided: ['用 pnpm'] },
})
