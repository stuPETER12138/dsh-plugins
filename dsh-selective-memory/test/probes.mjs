import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { createSvc, seedMemory, S, sendTurn } from './helpers.mjs'

// Local, deterministic quality baseline. No user conversations or network are used.
// Run: npm run eval (or node test/probes.mjs). A failing scenario exits non-zero.

const results = []
const tokenSamples = []

async function attachAuto(svc, sessionId) {
  const a = await svc.handleCommand(sessionId, 'attach profile')
  assert.equal(a.kind, 'success', a.text)
  const b = await svc.handleCommand(sessionId, 'auto')
  assert.equal(b.kind, 'success', b.text)
}

async function withService(config, fn) {
  const { svc } = createSvc(null, config)
  try { return await fn(svc) } finally { try { svc.db.close() } catch {} }
}

async function scenario(id, group, label, fn) {
  try {
    await fn()
    results.push({ id, group, label, ok: true })
  } catch (error) {
    results.push({ id, group, label, ok: false, error: String(error?.message || error) })
  }
}

function record(r) {
  if (r && Number.isFinite(r.tokens)) tokenSamples.push(r.tokens)
  return r
}

await scenario('R-01', 'relevant', '语义事实直接命中', async () => {
  await withService({}, async (svc) => {
    const m = await seedMemory(svc, { text: '用户偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
    await attachAuto(svc, 'eval-r1')
    const r = record(svc.recallAuto({ sessionId: 'eval-r1', query: 'pnpm 依赖管理' }))
    assert.ok(r && r.ids.includes(m.id), '应召回预期 semantic')
  })
})

await scenario('R-02', 'relevant', '释义式查询词面兜底', async () => {
  await withService({}, async (svc) => {
    const m = await seedMemory(svc, { text: '用户偏好用 pnpm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'pnpm' })
    await attachAuto(svc, 'eval-r2')
    const r = record(svc.recallAuto({ sessionId: 'eval-r2', query: '我的包管理偏好是什么' }))
    assert.ok(r && r.ids.includes(m.id), '应召回预期 semantic')
  })
})

await scenario('R-03', 'relevant', '程序触发给提纲', async () => {
  await withService({}, async (svc) => {
    const proc = svc.createProcedure({ spaceId: 'profile', sessionId: 'eval-r3', proc: { name: '发布桌面版', whenToUse: '发布桌面版或打 tag 之前', steps: ['构建', '冒烟', '发布'] }, status: 'active' })
    await attachAuto(svc, 'eval-r3')
    const r = record(svc.recallAuto({ sessionId: 'eval-r3', query: '发布桌面版流程' }))
    assert.ok(r && r.ids.includes(proc.id), '应召回预期 procedure')
    assert.match(r.text, /outline/)
  })
})

await scenario('R-04', 'relevant', '高置信反思命中', async () => {
  await withService({}, async (svc) => {
    const refl = svc.repo.insertMemory({ kind: 'reflective', spaceId: 'profile', title: '结论先行', body: '用户总是希望先给结论，再给细节', keywords: '结论 先行 细节', confidence: 0.9, importance: 0.6, status: 'active', injectPolicy: 'on-hit' })
    await attachAuto(svc, 'eval-r4')
    const r = record(svc.recallAuto({ sessionId: 'eval-r4', query: '用户希望结论先行' }))
    assert.ok(r && r.ids.includes(refl.id), '应召回预期 reflection')
  })
})

await scenario('N-01', 'negative', '无关查询不注入', async () => {
  await withService({}, async (svc) => {
    await seedMemory(svc, { text: '用户喜欢猫', subject: 'user', attribute: 'pet', value: 'cat' })
    await attachAuto(svc, 'eval-n1')
    const r = record(svc.recallAuto({ sessionId: 'eval-n1', query: '数据库迁移方案' }))
    assert.equal(r, null, '无关查询不应注入')
  })
})

await scenario('N-02', 'negative', '过期记忆不注入', async () => {
  await withService({}, async (svc) => {
    const m = await seedMemory(svc, { text: '项目临时使用旧发布脚本', subject: 'project', attribute: 'release_script', value: 'old' })
    svc.repo.updateMemory(m.id, { validUntil: svc.now() - 1 }, { action: 'update', actor: 'user', now: svc.now() })
    await attachAuto(svc, 'eval-n2')
    const r = record(svc.recallAuto({ sessionId: 'eval-n2', query: '旧发布脚本' }))
    assert.equal(r, null, '过期记忆不应注入')
  })
})

await scenario('N-03', 'negative', '争议记忆不注入', async () => {
  await withService({}, async (svc) => {
    const m = await seedMemory(svc, { text: '用户偏好用 npm 管理依赖', subject: 'user', attribute: 'package_manager', value: 'npm' })
    svc.repo.updateMemory(m.id, { status: 'disputed' }, { action: 'update', actor: 'user', now: svc.now() })
    await attachAuto(svc, 'eval-n3')
    const r = record(svc.recallAuto({ sessionId: 'eval-n3', query: '用户偏好 npm 管理依赖' }))
    assert.equal(r, null, '争议记忆不应注入')
  })
})

await scenario('N-04', 'negative', '跨空间不注入', async () => {
  await withService({}, async (svc) => {
    await svc.handleCommand('eval-admin', 'space-add project:eval project')
    assert.ok(await seedMemory(svc, { space: 'project:eval', text: '项目使用蓝绿部署', subject: 'project', attribute: 'deploy', value: 'bluegreen' }))
    await attachAuto(svc, 'eval-n4')
    const r = record(svc.recallAuto({ sessionId: 'eval-n4', query: '项目蓝绿部署' }))
    assert.equal(r, null, '未 attach 的 project space 不应注入')
  })
})

await scenario('G-01', 'guard', 'search-only 不自动注入', async () => {
  await withService({}, async (svc) => {
    const m = await seedMemory(svc, { text: '项目部署采用蓝绿策略', subject: 'project', attribute: 'deploy', value: 'bluegreen' })
    svc.repo.updateMemory(m.id, { injectPolicy: 'search-only' }, { action: 'update', actor: 'user' })
    await attachAuto(svc, 'eval-g1')
    const r = record(svc.recallAuto({ sessionId: 'eval-g1', query: '项目蓝绿部署策略' }))
    assert.equal(r, null, 'search-only 不应自动注入')
  })
})

await scenario('G-02', 'guard', 'never 不自动注入', async () => {
  await withService({}, async (svc) => {
    const m = await seedMemory(svc, { text: '用户偏好用 vim 编辑', subject: 'user', attribute: 'editor', value: 'vim' })
    svc.repo.updateMemory(m.id, { injectPolicy: 'never' }, { action: 'update', actor: 'user' })
    await attachAuto(svc, 'eval-g2')
    const r = record(svc.recallAuto({ sessionId: 'eval-g2', query: '用户偏好 vim 编辑' }))
    assert.equal(r, null, 'never 不应自动注入')
  })
})

await scenario('G-03', 'guard', 'working 不自动注入', async () => {
  await withService({}, async (svc) => {
    for (const cmd of ['attach profile', 'write-space profile', 'write auto', 'auto']) {
      const res = await svc.handleCommand('eval-g3', cmd)
      assert.equal(res.kind, 'success', res.text)
    }
    await sendTurn(svc, S('eval-g3'), 1, '修复登录页 CORS', '已定位，改 nginx 配置', { steps: ['bash ls'] })
    assert.ok(svc.working.get('eval-g3'), 'working 数据仍可维护')
    const r = record(svc.recallAuto({ sessionId: 'eval-g3', query: 'CORS 登录页' }))
    assert.equal(r, null, 'working 不应自动注入')
  })
})

await scenario('C-01', 'control', 'token 预算不被突破', async () => {
  await withService({ budgetTokens: 60 }, async (svc) => {
    for (let i = 0; i < 3; i++) await seedMemory(svc, { text: `用户偏好用 pnpm 管理依赖，补充说明 ${i}：这是一段更长的测试文本`, subject: 'user', attribute: `budget_${i}`, value: 'pnpm' })
    await attachAuto(svc, 'eval-c1')
    const r = record(svc.recallAuto({ sessionId: 'eval-c1', query: 'pnpm 管理依赖' }))
    if (r) assert.ok(r.tokens <= 60, 'tokens=' + r.tokens)
  })
})

await scenario('C-02', 'control', 'pinned 受类型 topK 限制', async () => {
  await withService({ semanticTopK: 2 }, async (svc) => {
    for (let i = 0; i < 3; i++) {
      const m = await seedMemory(svc, { text: `固定规则 ${i}：始终先给结论`, subject: 'user', attribute: `pin_${i}`, value: 'conclusion-first' })
      svc.pinMemory(m.id, true)
    }
    await attachAuto(svc, 'eval-c2')
    const r = record(svc.recallAuto({ sessionId: 'eval-c2', query: '今天天气如何' }))
    assert.ok(r)
    assert.ok(r.items.filter((i) => i.kind === 'semantic').length <= 2, 'pinned semantic 不应超过 semanticTopK')
  })
})

await scenario('C-03', 'control', 'deadline 止损且保留 pinned', async () => {
  await withService({ recallDeadlineMs: 300 }, async (svc) => {
    const pinned = await seedMemory(svc, { text: '固定偏好：用户偏好 pnpm 管理依赖', subject: 'user', attribute: 'deadline_pinned', value: 'pnpm' })
    const other = await seedMemory(svc, { text: '用户偏好用 pnpm 管理依赖，补充说明', subject: 'user', attribute: 'deadline_other', value: 'pnpm' })
    svc.pinMemory(pinned.id, true)
    await attachAuto(svc, 'eval-c3')
    let ticks = 0
    const base = svc.now() + 86400000
    svc.now = () => base + (ticks++) * 400
    const r = record(svc.recallAuto({ sessionId: 'eval-c3', query: 'pnpm 管理依赖' }))
    assert.ok(r && r.ids.includes(pinned.id))
    assert.ok(!r.ids.includes(other.id))
    assert.equal(r.deadlineHit, true)
  })
})

async function latencyBenchmark() {
  const { svc } = createSvc(null)
  try {
    svc.db.exec('BEGIN IMMEDIATE')
    for (let i = 0; i < 1000; i++) {
      const m = svc.repo.insertMemory({ kind: 'semantic', spaceId: 'profile', title: '规则' + i, body: `pnpm 依赖 管理 规范 ${i}：团队统一使用 pnpm，禁止 npm，补充说明 ${i}`, keywords: 'pnpm 依赖 管理', importance: 0.5, confidence: 0.8, status: 'active', injectPolicy: 'on-hit', originSessionId: null, rowHash: null }, { actor: 'user', now: svc.now() })
      svc.repo.addSource(m.id, { sessionId: 'eval-perf', quote: 'eval' }, svc.now())
    }
    svc.db.exec('COMMIT')
    const times = []
    for (let i = 0; i < 30; i++) {
      const t0 = performance.now()
      const hits = svc.retrieveMemories({ spaceIds: ['profile'], kinds: ['semantic'], query: 'pnpm 依赖 管理', limit: 20 })
      times.push(performance.now() - t0)
      assert.ok(hits.length > 0)
    }
    times.sort((a, b) => a - b)
    return { p95: times[Math.floor(times.length * 0.95) - 1], max: times[times.length - 1] }
  } finally { try { svc.db.close() } catch {} }
}

const perf = await latencyBenchmark()
const byGroup = (group) => results.filter((x) => x.group === group)
const countOk = (group) => byGroup(group).filter((x) => x.ok).length
const summary = {
  total: results.length,
  passed: results.filter((x) => x.ok).length,
  relevantHitRate: `${countOk('relevant')}/${byGroup('relevant').length}`,
  falseInjectionRate: `${byGroup('negative').length - countOk('negative')}/${byGroup('negative').length}`,
  guardPassed: `${countOk('guard')}/${byGroup('guard').length}`,
  controlPassed: `${countOk('control')}/${byGroup('control').length}`,
  meanInjectedTokens: tokenSamples.length ? Number((tokenSamples.reduce((a, b) => a + b, 0) / tokenSamples.length).toFixed(2)) : 0,
  retrieveP95Ms: Number(perf.p95.toFixed(2)),
  retrieveMaxMs: Number(perf.max.toFixed(2)),
}

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.id} [${r.group}] ${r.label}${r.ok ? '' : ' — ' + r.error}`)
console.log('\n' + JSON.stringify(summary, null, 2))
if (summary.passed !== summary.total) process.exitCode = 1
