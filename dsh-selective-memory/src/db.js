import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const SCHEMA_PATH = fileURLToPath(new URL('../schema.sql', import.meta.url))

export function resolveDshHome(env = process.env) {
  return env.DSH_HOME && env.DSH_HOME.trim() ? env.DSH_HOME : path.join(os.homedir(), '.dsh')
}

export function defaultDbPath(config = {}, env = process.env) {
  const dir = path.join(resolveDshHome(env), config.dataDirName || 'dsh-selective-memory')
  return path.join(dir, 'memory.db')
}

export function openDatabase(dbPath, options = {}) {
  const schemaPath = options.schemaPath || SCHEMA_PATH
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 3000;')
  const schema = fs.readFileSync(schemaPath, 'utf8')
  db.exec(schema)
  return db
}

export function tx(db, fn) {
  // A nested operation may fail independently inside a caller's transaction.
  const nested = db.isTransaction
  db.exec(nested ? 'SAVEPOINT memory_write' : 'BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec(nested ? 'RELEASE memory_write' : 'COMMIT')
    return result
  } catch (error) {
    try { db.exec(nested ? 'ROLLBACK TO memory_write; RELEASE memory_write' : 'ROLLBACK') } catch {}
    throw error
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
