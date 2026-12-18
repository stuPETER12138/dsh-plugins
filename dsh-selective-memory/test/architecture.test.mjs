import assert from 'node:assert/strict'
import { test, run } from './runner.mjs'
import { createSvc, seedMemory, DEFAULT_LLM } from './helpers.mjs'
import { DEFAULTS, buildConfigSchema } from '../src/config.js'
import { tx } from '../src/db.js'

test('R-01 设置页与运行时共用默认值', () => {
  const scalar = () => ({ default: (value) => value })
  const schema = buildConfigSchema({ number: scalar, union: scalar, object: (fields) => fields })
  const { dataDirName, ...visible } = DEFAULTS
  assert.deepEqual(schema, visible)
})

test('R-02 来源失败时回滚记忆、类型详情及审计，外层事务仍可提交', () => {
  const { svc, db } = createSvc()
  db.exec("CREATE TEMP TRIGGER fail_source BEFORE INSERT ON memory_sources BEGIN SELECT RAISE(ABORT, 'source failed'); END")
  tx(db, () => {
    svc.policy.createSpace({ id: 'kept' })
    assert.throws(() => svc.createEpisode({ spaceId: 'profile', sessionId: 's', ep: { summary: 'test' } }), /source failed/)
  })
  assert.ok(svc.policy.getSpace('kept'))
  assert.equal(svc.repo.list().length, 0)
  assert.equal(svc.exportData().episodes.length, 0)
  assert.equal(svc.memoryEvents().length, 0)
  db.close()
})

test('R-03 导入中途失败时不保留已插入空间', () => {
  const { svc, db } = createSvc()
  assert.throws(() => svc.importData({
    spaces: [{ id: 'temp' }],
    memories: [{ id: 'bad', space_id: 'temp', kind: 'invalid', status: 'active' }],
  }), /CHECK/)
  assert.equal(svc.policy.getSpace('temp'), null)
  assert.equal(db.isTransaction, false)
  db.close()
})

test('R-04 注入日志失败不消耗去重状态与使用次数', async () => {
  const { svc, db } = createSvc()
  const mem = await seedMemory(svc, { text: 'pnpm' })
  await svc.handleCommand('s', 'attach profile')
  await svc.handleCommand('s', 'auto')
  const recall = () => svc.recallAuto({ sessionId: 's', query: 'pnpm' })
  db.exec("CREATE TEMP TRIGGER fail_log BEFORE INSERT ON injection_log BEGIN SELECT RAISE(ABORT, 'log failed'); END")
  assert.throws(recall, /log failed/)
  assert.equal(svc.repo.getMemory(mem.id).useCount, 0)
  db.exec('DROP TRIGGER fail_log')
  assert.deepEqual(recall().ids, [mem.id])
  assert.equal(svc.repo.getMemory(mem.id).useCount, 1)
  db.close()
})

test('R-05 流程匹配只查询一次，排除未绑定空间、候选和过期流程', () => {
  const { svc, db } = createSvc()
  svc.policy.createSpace({ id: 'other' })
  const create = (name, spaceId = 'profile', status = 'active') => svc.createProcedure({
    spaceId, status, sessionId: 'seed', proc: { name, whenToUse: 'deploy', steps: ['build', 'publish'] },
  })
  for (let i = 0; i < 12; i++) create('deploy' + i)
  create('hidden', 'other')
  create('pending', 'profile', 'candidate')
  svc.repo.updateMemory(create('expired').id, { validUntil: 1 })
  const prepare = db.prepare.bind(db)
  let count = 0
  db.prepare = (sql) => { count++; return prepare(sql) }
  const matches = svc.matchProcedures(['profile'], 'deploy')
  assert.equal(count, 1)
  assert.equal(matches.length, 12)
  assert.ok(matches.every(({ memory, proc }) => proc.name.startsWith('deploy') && memory.id === proc.memory_id))
  db.close()
})

test('R-06 模型返回前关闭写入或切换空间，丢弃本轮自动写入', async () => {
  for (const change of ['write off', 'write-space other']) {
    const pending = Promise.withResolvers()
    const { svc, db, calls } = createSvc(() => pending.promise)
    svc.policy.createSpace({ id: 'other' })
    svc.noteSelection('s', { provider: 'p', model: 'm' })
    await svc.handleCommand('s', 'write-space profile')
    await svc.handleCommand('s', 'write auto')
    svc.recordTurn('s', null, { items: [{ role: 'user', text: '以后都用 pnpm，别用 npm' }], steps: [], messageIds: [] })
    const flushing = svc.flushWindow('s', 'test')
    assert.equal(calls(), 1)
    assert.equal(db.isTransaction, false)
    await svc.handleCommand('s', change)
    pending.resolve(await DEFAULT_LLM({}))
    await flushing
    assert.equal(svc.repo.list().length, 0)
    db.close()
  }
})

await run('ARCHITECTURE')
