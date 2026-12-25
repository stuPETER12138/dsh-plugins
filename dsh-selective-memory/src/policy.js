import { parseJson } from './util.js'

export const PRESETS = Object.freeze({
  off: { readMode: 'off', writeMode: 'off' },
  'write-only': { readMode: 'off', writeMode: 'candidates' },
  'write-auto': { readMode: 'off', writeMode: 'auto' },
  'on-demand': { readMode: 'on-demand', writeMode: 'off' },
  'read-only': { readMode: 'auto', writeMode: 'off' },
  auto: { readMode: 'auto', writeMode: 'auto' },
})

const SPACE_KINDS = new Set(['profile', 'project', 'topic', 'other'])

function rowToSpace(row) {
  return row ? { id: row.id, name: row.name, kind: row.kind, description: row.description, createdAt: row.created_at } : null
}

function rowToPolicy(row) {
  if (!row) return null
  return {
    sessionId: row.session_id,
    readMode: row.read_mode,
    writeMode: row.write_mode,
    readSpaces: parseJson(row.read_spaces_json, []),
    writeSpace: row.write_space ?? null,
    source: row.source,
    ephemeral: Boolean(row.ephemeral),
    updatedAt: row.updated_at,
  }
}

export class PolicyStore {
  constructor(db, options = {}) {
    this.db = db
    this.defaultReadMode = options.defaultReadMode || 'off'
    this.defaultWriteMode = options.defaultWriteMode || 'off'
  }

  ensureBuiltins(now = Date.now()) {
    this.db.prepare('INSERT OR IGNORE INTO spaces(id, name, kind, description, created_at) VALUES (?, ?, ?, ?, ?)').run('profile', 'profile', 'profile', '个人偏好与长期事实', now)
  }

  listSpaces() {
    return this.db.prepare('SELECT * FROM spaces ORDER BY created_at, id').all().map(rowToSpace)
  }

  getSpace(id) {
    return rowToSpace(this.db.prepare('SELECT * FROM spaces WHERE id = ?').get(String(id)))
  }

  createSpace({ id, name, kind = 'topic', description = '' }, now = Date.now()) {
    const cleanId = String(id ?? '').trim()
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(cleanId)) return { ok: false, error: 'space id 需为 1-64 位字母/数字/._:-' }
    if (!SPACE_KINDS.has(kind)) return { ok: false, error: `不支持的 space kind：${kind}` }
    const existing = this.getSpace(cleanId)
    if (existing) return { ok: true, space: existing, existed: true }
    this.db.prepare('INSERT INTO spaces(id, name, kind, description, created_at) VALUES (?, ?, ?, ?, ?)').run(cleanId, name || cleanId, kind, String(description || ''), now)
    return { ok: true, space: this.getSpace(cleanId), existed: false }
  }

  getPolicy(sessionId) {
    return rowToPolicy(this.db.prepare('SELECT * FROM session_policy WHERE session_id = ?').get(String(sessionId)))
  }

  getWorkspacePolicy(cwd) {
    if (!cwd) return null
    const row = this.db.prepare('SELECT * FROM workspace_policy WHERE workspace_path = ?').get(String(cwd))
    if (!row) return null
    return {
      workspacePath: row.workspace_path,
      readMode: row.read_mode,
      writeMode: row.write_mode,
      readSpaces: parseJson(row.read_spaces_json, []),
      writeSpace: row.write_space ?? null,
      updatedAt: row.updated_at,
    }
  }

  ensurePolicy(sessionId, cwd = null, now = Date.now()) {
    const id = String(sessionId)
    const existing = this.getPolicy(id)
    if (existing) return existing
    const ws = this.getWorkspacePolicy(cwd)
    const readMode = ws?.readMode ?? this.defaultReadMode
    const writeMode = ws?.writeMode ?? this.defaultWriteMode
    const readSpaces = ws?.readSpaces ?? []
    const writeSpace = ws?.writeSpace ?? null
    const source = ws ? 'workspace' : 'default'
    this.db.prepare('INSERT INTO session_policy(session_id, read_mode, write_mode, read_spaces_json, write_space, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, readMode, writeMode, JSON.stringify(readSpaces), writeSpace, source, now)
    return this.getPolicy(id)
  }

  setEphemeral(sessionId, on = true, now = Date.now()) {
    const id = String(sessionId)
    this.ensurePolicy(id, null, now)
    this.db.prepare('UPDATE session_policy SET ephemeral = ?, updated_at = ? WHERE session_id = ?').run(on ? 1 : 0, now, id)
    return this.getPolicy(id)
  }

  updatePolicy(sessionId, patch, source = 'user', now = Date.now()) {
    const cur = this.getPolicy(sessionId) ?? this.ensurePolicy(sessionId, null, now)
    const next = {
      readMode: patch.readMode ?? cur.readMode,
      writeMode: patch.writeMode ?? cur.writeMode,
      readSpaces: patch.readSpaces ? [...new Set(patch.readSpaces.map(String))] : cur.readSpaces,
      writeSpace: patch.writeSpace !== undefined ? (patch.writeSpace || null) : cur.writeSpace,
    }
    if (next.readMode !== 'off' && next.readSpaces.length === 0) {
      return { ok: false, error: '需要先 attach 至少一个记忆空间：/memory attach <space>' }
    }
    if (next.writeMode !== 'off' && !next.writeSpace) {
      return { ok: false, error: '需要先设置 write_space：/memory write-space <space>' }
    }
    for (const sp of next.readSpaces) {
      if (!this.getSpace(sp)) return { ok: false, error: `空间不存在：${sp}` }
    }
    if (next.writeSpace && !this.getSpace(next.writeSpace)) return { ok: false, error: `空间不存在：${next.writeSpace}` }
    this.db.prepare('UPDATE session_policy SET read_mode = ?, write_mode = ?, read_spaces_json = ?, write_space = ?, source = ?, updated_at = ? WHERE session_id = ?').run(next.readMode, next.writeMode, JSON.stringify(next.readSpaces), next.writeSpace, source, now, String(sessionId))
    return { ok: true, policy: this.getPolicy(sessionId) }
  }

  setWorkspacePolicy(cwd, patch, now = Date.now()) {
    if (!cwd) return { ok: false, error: '缺少工作区路径' }
    const cur = this.getWorkspacePolicy(cwd) ?? { readMode: 'off', writeMode: 'off', readSpaces: [], writeSpace: null }
    const next = {
      readMode: patch.readMode ?? cur.readMode,
      writeMode: patch.writeMode ?? cur.writeMode,
      readSpaces: patch.readSpaces ? [...new Set(patch.readSpaces.map(String))] : cur.readSpaces,
      writeSpace: patch.writeSpace !== undefined ? (patch.writeSpace || null) : cur.writeSpace,
    }
    if (next.readMode !== 'off' && next.readSpaces.length === 0) return { ok: false, error: 'read_mode 非 off 需至少一个 read space' }
    if (next.writeMode !== 'off' && !next.writeSpace) return { ok: false, error: 'write_mode 非 off 需 write_space' }
    for (const sp of next.readSpaces) if (!this.getSpace(sp)) return { ok: false, error: `空间不存在：${sp}` }
    if (next.writeSpace && !this.getSpace(next.writeSpace)) return { ok: false, error: `空间不存在：${next.writeSpace}` }
    this.db.prepare('INSERT INTO workspace_policy(workspace_path, read_mode, write_mode, read_spaces_json, write_space, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(workspace_path) DO UPDATE SET read_mode = excluded.read_mode, write_mode = excluded.write_mode, read_spaces_json = excluded.read_spaces_json, write_space = excluded.write_space, updated_at = excluded.updated_at').run(String(cwd), next.readMode, next.writeMode, JSON.stringify(next.readSpaces), next.writeSpace, now)
    return { ok: true, policy: this.getWorkspacePolicy(cwd) }
  }
}
