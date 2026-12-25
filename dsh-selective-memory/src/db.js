import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseJson, semanticClaimKey } from './util.js'

export const SCHEMA_PATH = fileURLToPath(new URL('../schema.sql', import.meta.url))
export const SCHEMA_VERSION = 7

const MIGRATIONS = [
  {
    version: 2,
    up(db) {
      const columns = db.prepare('PRAGMA table_info(session_policy)').all().map((row) => row.name)
      if (!columns.includes('ephemeral')) {
        db.exec('ALTER TABLE session_policy ADD COLUMN ephemeral INTEGER NOT NULL DEFAULT 0')
      }
    },
  },
  {
    version: 3,
    up(db) {
      const columns = db.prepare('PRAGMA table_info(memories)').all().map((row) => row.name)
      if (!columns.includes('claim_key')) db.exec('ALTER TABLE memories ADD COLUMN claim_key TEXT')
      if (!columns.includes('origin')) db.exec("ALTER TABLE memories ADD COLUMN origin TEXT NOT NULL DEFAULT 'legacy'")
      if (!columns.includes('last_confirmed_at')) db.exec('ALTER TABLE memories ADD COLUMN last_confirmed_at INTEGER')
      const rows = db.prepare("SELECT id, payload_json FROM memories WHERE kind = 'semantic' AND claim_key IS NULL").all()
      const update = db.prepare('UPDATE memories SET claim_key = ? WHERE id = ?')
      for (const row of rows) {
        const payload = parseJson(row.payload_json, {})
        const key = semanticClaimKey(payload.subject, payload.attribute)
        if (key) update.run(key, row.id)
      }
      // Views are recreated from schema.sql with the valid_from predicate.
      db.exec('DROP VIEW IF EXISTS v_injectable_memories; DROP VIEW IF EXISTS v_active_memories;')
    },
  },
  {
    version: 4,
    up(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS extraction_windows (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        window_no INTEGER NOT NULL,
        workspace_path TEXT,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','ready','processing','done','failed')),
        turns_json TEXT NOT NULL DEFAULT '[]',
        turns_count INTEGER NOT NULL DEFAULT 0,
        last_seq INTEGER,
        selection_json TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER,
        UNIQUE(session_id, window_no)
      )`)
      db.exec('CREATE INDEX IF NOT EXISTS idx_extraction_windows_status ON extraction_windows(status, updated_at)')
    },
  },
  {
    version: 5,
    up(db) {
      db.exec('CREATE TABLE IF NOT EXISTS space_activity (space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE, changed_at INTEGER NOT NULL)')
      // Existing spaces were never scheduled incrementally; mark them for one pass.
      db.exec('INSERT OR IGNORE INTO space_activity(space_id, changed_at) SELECT id, created_at FROM spaces')
    },
  },
  {
    version: 6,
    up(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS consolidation_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ran_at INTEGER NOT NULL,
        spaces_json TEXT NOT NULL DEFAULT '[]',
        procedures_created INTEGER NOT NULL DEFAULT 0,
        reflections_created INTEGER NOT NULL DEFAULT 0,
        expired INTEGER NOT NULL DEFAULT 0,
        retired INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0
      )`)
      db.exec('CREATE INDEX IF NOT EXISTS idx_consolidation_runs_at ON consolidation_runs(ran_at)')
    },
  },
  {
    version: 7,
    up(db) {
      const columns = db.prepare('PRAGMA table_info(injection_log)').all().map((row) => row.name)
      if (!columns.includes('form')) db.exec("ALTER TABLE injection_log ADD COLUMN form TEXT NOT NULL DEFAULT 'auto'")
      db.exec(`CREATE TABLE IF NOT EXISTS session_selection (
        session_id TEXT PRIMARY KEY,
        memory_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`)
    },
  },
]

const TX_DEPTH = new WeakMap()

export function resolveDshHome(env = process.env) {
  return env.DSH_HOME && env.DSH_HOME.trim() ? env.DSH_HOME : path.join(os.homedir(), '.dsh')
}

export function defaultDbPath(config = {}, env = process.env) {
  const dir = path.join(resolveDshHome(env), config.dataDirName || 'dsh-selective-memory')
  return path.join(dir, 'memory.db')
}

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(String(name)))
}

function backupBeforeMigration(db, dbPath, version) {
  if (!dbPath || dbPath === ':memory:') return null
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupPath = `${dbPath}.pre-v${SCHEMA_VERSION}-from-v${version}-${stamp}.bak`
  const escaped = backupPath.replace(/'/g, "''")
  db.exec(`VACUUM INTO '${escaped}'`)
  return backupPath
}

export function openDatabase(dbPath, options = {}) {
  const schemaPath = options.schemaPath || SCHEMA_PATH
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 3000;')

  const hadSchema = tableExists(db, 'memories')
  let version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
  if (version > SCHEMA_VERSION) {
    db.close()
    throw new Error(`memory database schema v${version} is newer than supported v${SCHEMA_VERSION}`)
  }

  const schema = fs.readFileSync(schemaPath, 'utf8')
  if (!hadSchema) {
    db.exec(schema)
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    return db
  }

  // A database with tables but no user_version predates the current migration
  // bookkeeping. Treat it as v1, matching the old schema's declared baseline.
  if (version < 1) version = 1
  if (version < SCHEMA_VERSION) {
    const backupPath = backupBeforeMigration(db, dbPath, version)
    if (backupPath) options.onMigrationBackup?.(backupPath)
    tx(db, () => {
      for (const migration of MIGRATIONS) {
        if (migration.version > version) migration.up(db)
      }
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    })
  }

  // The DDL is idempotent and is also the place for new indexes/views. Existing
  // tables are not altered by CREATE TABLE IF NOT EXISTS; migrations own that.
  db.exec(schema)
  return db
}

export function tx(db, fn) {
  const depth = TX_DEPTH.get(db) ?? 0
  const savepoint = depth > 0 ? `dsh_tx_${depth}` : null
  if (depth === 0) db.exec('BEGIN IMMEDIATE')
  else db.exec(`SAVEPOINT ${savepoint}`)
  TX_DEPTH.set(db, depth + 1)
  try {
    const result = fn()
    if (result && typeof result.then === 'function') throw new Error('transaction callback must be synchronous')
    if (depth === 0) db.exec('COMMIT')
    else db.exec(`RELEASE SAVEPOINT ${savepoint}`)
    return result
  } catch (error) {
    try {
      if (depth === 0) db.exec('ROLLBACK')
      else {
        db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`)
        db.exec(`RELEASE SAVEPOINT ${savepoint}`)
      }
    } catch {}
    throw error
  } finally {
    if (depth === 0) TX_DEPTH.delete(db)
    else TX_DEPTH.set(db, depth)
  }
}

export function all(db, sql, ...params) {
  return db.prepare(sql).all(...params)
}

export function get(db, sql, ...params) {
  return db.prepare(sql).get(...params)
}

export function run(db, sql, ...params) {
  return db.prepare(sql).run(...params)
}

export function closeDatabase(db) {
  try { db.close() } catch {}
}
