import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, run } from './runner.mjs'
import { createSvc } from './helpers.mjs'
import { openDatabase, SCHEMA_PATH, SCHEMA_VERSION } from '../src/db.js'

function addSuccesses(svc, spaceId, prefix, count = 3) {
  for (let i = 0; i < count; i++) {
    svc.createEpisode({
      spaceId, sessionId: prefix + i, status: 'active',
      ep: { title: '发布桌面版', summary: '发布成功', outcome: 'success', decisions: [], artifacts: [], keywords: '发布', lesson: '' },
      steps: ['pnpm build', 'pnpm smoke'],
    })
  }
}

test('V7-01 无参 consolidate 只处理有活动的 space，处理后清脏；显式 space 仍可强制', async () => {
  const { svc } = createSvc(null)
  assert.equal((await svc.handleCommand('v7-admin', 'space-add project:b project')).kind, 'success')
  addSuccesses(svc, 'profile', 'v7-p')
  let summary = svc.consolidate()
  assert.deepEqual(summary.spaces, ['profile'])
  assert.equal(summary.proceduresCreated, 1)
  assert.equal(Number(svc.db.prepare('SELECT count(*) AS c FROM space_activity').get().c), 0)
  summary = svc.consolidate()
  assert.deepEqual(summary.spaces, [], '没有新活动时不应重复处理')
  addSuccesses(svc, 'project:b', 'v7-b')
  summary = svc.consolidate()
  assert.deepEqual(summary.spaces, ['project:b'], '只处理有新活动的 project:b')
  assert.equal(summary.proceduresCreated, 1)
  summary = svc.consolidate()
  assert.deepEqual(summary.spaces, [])
  summary = svc.consolidate(['profile'])
  assert.deepEqual(summary.spaces, ['profile'], '显式 space 仍应执行')
})

test('V7-02 迁移 v4→v5 创建 space_activity 并把已有 space 标为待处理', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-v7-mig-'))
  const dbPath = path.join(dir, 'memory.db')
  try {
    const schema = fs.readFileSync(SCHEMA_PATH, 'utf8')
    const oldSchema = schema.replace(/CREATE TABLE IF NOT EXISTS space_activity \([\s\S]*?\);\r?\n/m, '')
    assert.notEqual(oldSchema, schema)
    assert.ok(!oldSchema.includes('space_activity'))
    const raw = new DatabaseSync(dbPath)
    raw.exec(oldSchema)
    raw.exec('PRAGMA user_version = 4')
    raw.prepare("INSERT INTO spaces(id, name, kind, description, created_at) VALUES ('profile', 'profile', 'profile', '', 1)").run()
    raw.close()
    const db = openDatabase(dbPath)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION)
    assert.equal(db.prepare("SELECT count(*) AS c FROM space_activity WHERE space_id = 'profile'").get().c, 1)
    const backupTag = '.pre-v' + SCHEMA_VERSION + '-from-v4-'
    assert.ok(fs.readdirSync(dir).some((name) => name.includes(backupTag) && name.endsWith('.bak')))
    db.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})


test('V7-03 有实际处理的 consolidate 写入运行历史，空运行不重复记录', async () => {
  const { svc } = createSvc(null)
  addSuccesses(svc, 'profile', 'v7-h')
  let summary = svc.consolidate()
  assert.ok(summary.runId, '有 space 被处理时应写入运行历史')
  let runs = svc.listConsolidationRuns(10)
  assert.equal(runs.length, 1)
  assert.deepEqual(runs[0].spaces, ['profile'])
  assert.equal(runs[0].proceduresCreated, 1)
  assert.ok(Number.isFinite(runs[0].at))
  summary = svc.consolidate()
  assert.equal(summary.spaces.length, 0)
  assert.equal(summary.runId, undefined)
  assert.equal(svc.listConsolidationRuns(10).length, 1, '空运行不应累加历史')
})

if (process.argv[1] && process.argv[1].endsWith('v7.test.mjs')) { await run('V7'); }
