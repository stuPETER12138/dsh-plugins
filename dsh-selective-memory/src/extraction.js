import { normalizeText, stripCodeFence, clamp01, redactSecrets, truncate } from './util.js'

export const EXTRACTION_SYSTEM_PROMPT = [
  '你是 DeepSeek Harness 的选择性记忆抽取器。只输出一个 JSON 对象，不要输出解释或 markdown 围栏。',
  '从用户与助手的对话中，抽取值得长期保留的记忆；不确定的用低 confidence；宁少勿滥。',
  '规则：',
  '1. semantic 只记录用户明确陈述或双方明确确认的事实/偏好/约定；助手的猜测、建议、未采纳方案不要记。',
  '2. 每条 semantic 必须带 quote：逐字摘自本轮用户消息的原文片段；助手消息不能作为 semantic 的唯一证据，找不到用户原话就不要输出该条（助手内容可用于 episodic 摘要）。',
  '3. 不记录一次性临时状态（除非写进 working）；不记录密码、API key、token 等凭据。',
  '4. episodic 概括本轮发生了什么：title、summary、outcome（success/failure/partial/unknown）、decisions、artifacts、lesson（可复用的教训/规律，没有就留空）。',
  '5. procedural 只有在用户明确描述一套流程或步骤时才输出：name、when_to_use、preconditions、steps[]、pitfalls；否则给空数组。',
  '6. working 是当前任务状态：goal、plan[]、open_loops[]、decided[]。',
  '7. 所有文本用中文；confidence 与 importance 为 0 到 1 的数字。',
  '输出 schema 示例：',
  '{"semantic":[{"title":"...","content":"...","subject":"user","attribute":"...","value":"...","category":"preference|tooling|identity|convention|other","confidence":0.9,"importance":0.6,"keywords":["..."],"quote":"..."}],"episodic":{"title":"...","summary":"...","outcome":"success","decisions":[],"artifacts":[],"lesson":"","keywords":["..."]},"procedural":[],"working":{"goal":"...","plan":[],"open_loops":[],"decided":[]}}',
].join('\n')

export function buildExtractionUserText(turn) {
  const lines = []
  lines.push('【工作区】' + (turn.workspace || '(未知)'))
  if (turn.space) lines.push('【写入记忆空间】' + turn.space)
  lines.push('【本轮对话】')
  for (const item of (turn.items ?? []).slice(-20)) {
    const who = item.role === 'user' ? '用户' : item.role === 'assistant' ? '助手' : item.role
    lines.push(`${who}: ${truncate(item.text, 4000)}`)
  }
  if (Array.isArray(turn.steps) && turn.steps.length) {
    lines.push('【本轮工具调用】' + turn.steps.join(' -> '))
  }
  lines.push('请输出 JSON。')
  return lines.join('\n')
}

export function parseExtraction(raw) {
  if (raw === null || raw === undefined) return { ok: false, reason: 'empty' }
  let text = stripCodeFence(String(raw))
  let value
  try {
    value = JSON.parse(text)
  } catch {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return { ok: false, reason: 'no-json' }
    try { value = JSON.parse(text.slice(start, end + 1)) } catch (error) { return { ok: false, reason: `bad-json: ${error.message}` } }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { ok: false, reason: 'not-object' }
  return { ok: true, value }
}

function stringArray(value) {
  if (Array.isArray(value)) return value.map((v) => normalizeText(String(v))).filter(Boolean)
  if (typeof value === 'string' && value.trim()) return [normalizeText(value)]
  return []
}

function redactField(value) {
  const r = redactSecrets(normalizeText(value))
  return r.text
}

const OUTCOMES = new Set(['success', 'failure', 'partial', 'unknown'])

export function validateExtraction(value, turn) {
  const allText = (turn.items ?? []).map((i) => i.text).join('\n')
  const userText = (turn.items ?? []).filter((i) => i.role === 'user').map((i) => i.text).join('\n')
  const rejected = []
  const semantic = []

  for (const c of Array.isArray(value.semantic) ? value.semantic : []) {
    if (!c || typeof c !== 'object') continue
    const content0 = normalizeText(c.content ?? c.text ?? '')
    const quote0 = normalizeText(c.quote ?? '')
    if (!content0) { rejected.push({ reason: 'empty-content' }); continue }
    if (!quote0 || !userText.includes(quote0)) { rejected.push({ reason: 'quote-not-found', content: truncate(content0, 80) }); continue }
    const contentR = redactField(content0)
    const quoteR = redactField(quote0)
    const title = redactField(c.title ?? truncate(content0, 30))
    const subject = c.subject === undefined || c.subject === null ? null : String(c.subject).slice(0, 60)
    const attribute = c.attribute === undefined || c.attribute === null ? null : String(c.attribute).slice(0, 60)
    const rawValue = c.value === undefined || c.value === null ? null : redactField(String(c.value).slice(0, 200))
    const category = ['identity', 'preference', 'tooling', 'convention', 'other'].includes(c.category) ? c.category : 'other'
    semantic.push({
      title, content: contentR, subject, attribute, value: rawValue, category,
      confidence: clamp01(c.confidence, 0.5), importance: clamp01(c.importance, 0.5),
      keywords: stringArray(c.keywords).join(' '), quote: quoteR,
    })
  }

  let episodic = null
  if (value.episodic && typeof value.episodic === 'object') {
    const title = redactField(value.episodic.title ?? '')
    const summary = redactField(value.episodic.summary ?? '')
    if (title || summary) {
      const outcome = OUTCOMES.has(value.episodic.outcome) ? value.episodic.outcome : 'unknown'
      episodic = {
        title: title || truncate(summary, 40),
        summary: summary || title,
        outcome,
        decisions: stringArray(value.episodic.decisions).map(redactField),
        artifacts: stringArray(value.episodic.artifacts).map(redactField),
        keywords: stringArray(value.episodic.keywords).join(' '),
        lesson: redactField(value.episodic.lesson ?? ''),
      }
    }
  }

  const procedural = []
  for (const p of Array.isArray(value.procedural) ? value.procedural : []) {
    if (!p || typeof p !== 'object') continue
    const name = redactField(p.name ?? '')
    let steps = Array.isArray(p.steps) ? p.steps.map((s) => redactField(String(s))).filter(Boolean)
      : String(p.steps ?? '').split(/\s*(?:;|；|→|->|\n)\s*/).map((s) => redactField(s)).filter(Boolean)
    if (!name || steps.length === 0) { rejected.push({ reason: 'bad-procedure' }); continue }
    procedural.push({
      name, whenToUse: redactField(p.when_to_use ?? p.whenToUse ?? ''), preconditions: redactField(p.preconditions ?? ''),
      steps, pitfalls: redactField(p.pitfalls ?? ''), keywords: stringArray(p.keywords).join(' '),
    })
  }

  let working = null
  if (value.working && typeof value.working === 'object') {
    working = {
      goal: redactField(value.working.goal ?? ''),
      plan: stringArray(value.working.plan).map(redactField),
      openLoops: stringArray(value.working.open_loops ?? value.working.openLoops).map(redactField),
      decided: stringArray(value.working.decided).map(redactField),
    }
  }

  return { ok: true, semantic, episodic, procedural, working, rejected }
}
