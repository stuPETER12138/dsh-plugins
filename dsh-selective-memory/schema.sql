-- DSH selective memory system · SQLite schema (latest)
-- Target: Node >= 24 (node:sqlite, SQLite 3.54+), FTS5 enabled.
-- Design doc: DESIGN.md. This file is the idempotent DDL for a fresh database.
-- PRAGMA user_version and ALTER TABLE migrations are owned by src/db.js (SCHEMA_VERSION).

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- 1) Memory spaces: the unit a session attaches to (profile / project / topic).
CREATE TABLE IF NOT EXISTS spaces (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL CHECK (kind IN ('profile','project','topic','other')),
  description  TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
);

-- 2) One table for all memory kinds. kind decides payload + policy.
CREATE TABLE IF NOT EXISTS space_activity (
  space_id   TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
  changed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS memories (
  id                 TEXT PRIMARY KEY,
  kind               TEXT NOT NULL CHECK (kind IN ('semantic','episodic','procedural','reflective')),
  space_id           TEXT NOT NULL REFERENCES spaces(id) ON DELETE RESTRICT,
  title              TEXT NOT NULL DEFAULT '',
  body               TEXT NOT NULL,
  keywords           TEXT NOT NULL DEFAULT '',
  payload_json       TEXT NOT NULL DEFAULT '{}',
  importance         REAL NOT NULL DEFAULT 0.5 CHECK (importance BETWEEN 0 AND 1),
  confidence         REAL NOT NULL DEFAULT 0.5 CHECK (confidence BETWEEN 0 AND 1),
  status             TEXT NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate','draft','active','disputed','superseded','archived','retired','rejected')),
  inject_policy      TEXT NOT NULL DEFAULT 'on-hit' CHECK (inject_policy IN ('pinned','on-hit','search-only','never')),
  valid_from         INTEGER,
  valid_until        INTEGER,
  supersedes         TEXT REFERENCES memories(id),
  origin_session_id  TEXT,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  last_used_at       INTEGER,
  use_count          INTEGER NOT NULL DEFAULT 0,
  row_hash           TEXT,
  claim_key          TEXT,
  origin             TEXT NOT NULL DEFAULT 'legacy',
  last_confirmed_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_memories_lookup ON memories(kind, space_id, status);
CREATE INDEX IF NOT EXISTS idx_memories_space_status ON memories(space_id, status);
CREATE INDEX IF NOT EXISTS idx_memories_supersedes ON memories(supersedes);
CREATE INDEX IF NOT EXISTS idx_memories_status_policy ON memories(status, inject_policy);
CREATE UNIQUE INDEX IF NOT EXISTS uq_memories_row_hash ON memories(row_hash) WHERE row_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_memories_claim ON memories(space_id, claim_key, status);

-- 3) Provenance: every memory points back to the turn(s) that produced it.
CREATE TABLE IF NOT EXISTS memory_sources (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  memory_id   TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  session_id  TEXT NOT NULL,
  turn_id     TEXT,
  message_ids TEXT NOT NULL DEFAULT '[]',
  quote       TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sources_memory ON memory_sources(memory_id);
CREATE INDEX IF NOT EXISTS idx_sources_session ON memory_sources(session_id);

-- 4) Kind-specific extension tables (1:1 with memories).
CREATE TABLE IF NOT EXISTS episodes (
  memory_id       TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
  session_id      TEXT NOT NULL,
  workspace_path  TEXT,
  started_at      INTEGER NOT NULL,
  ended_at        INTEGER,
  outcome         TEXT NOT NULL DEFAULT 'unknown' CHECK (outcome IN ('success','failure','partial','unknown')),
  decisions_json  TEXT NOT NULL DEFAULT '[]',
  artifacts_json  TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS procedures (
  memory_id        TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  when_to_use      TEXT NOT NULL DEFAULT '',
  preconditions    TEXT NOT NULL DEFAULT '',
  steps_json       TEXT NOT NULL DEFAULT '[]',
  pitfalls         TEXT NOT NULL DEFAULT '',
  success_count    INTEGER NOT NULL DEFAULT 0,
  failure_count    INTEGER NOT NULL DEFAULT 0,
  last_verified_at INTEGER
);

CREATE TABLE IF NOT EXISTS reflections (
  memory_id         TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
  statement         TEXT NOT NULL,
  support_count     INTEGER NOT NULL DEFAULT 0,
  last_supported_at INTEGER,
  evidence_json     TEXT NOT NULL DEFAULT '[]'
);

-- 5) Working memory: per-session, ephemeral; never a long-term memory by itself.
CREATE TABLE IF NOT EXISTS working_state (
  session_id        TEXT PRIMARY KEY,
  goal              TEXT NOT NULL DEFAULT '',
  plan_json         TEXT NOT NULL DEFAULT '[]',
  open_loops_json   TEXT NOT NULL DEFAULT '[]',
  decided_json      TEXT NOT NULL DEFAULT '[]',
  recent_summary    TEXT NOT NULL DEFAULT '',
  updated_at        INTEGER NOT NULL,
  expires_at        INTEGER
);

-- 6) Policy: global default -> workspace preset -> session override.
CREATE TABLE IF NOT EXISTS session_policy (
  session_id       TEXT PRIMARY KEY,
  read_mode        TEXT NOT NULL DEFAULT 'off' CHECK (read_mode IN ('off','on-demand','auto')),
  write_mode       TEXT NOT NULL DEFAULT 'off' CHECK (write_mode IN ('off','candidates','auto')),
  read_spaces_json TEXT NOT NULL DEFAULT '[]',
  write_space      TEXT REFERENCES spaces(id) ON DELETE SET NULL,
  source           TEXT NOT NULL DEFAULT 'default' CHECK (source IN ('default','workspace','preset','user')),
  ephemeral        INTEGER NOT NULL DEFAULT 0,
  updated_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_policy (
  workspace_path   TEXT PRIMARY KEY,
  read_mode        TEXT NOT NULL DEFAULT 'off' CHECK (read_mode IN ('off','on-demand','auto')),
  write_mode       TEXT NOT NULL DEFAULT 'off' CHECK (write_mode IN ('off','candidates','auto')),
  read_spaces_json TEXT NOT NULL DEFAULT '[]',
  write_space      TEXT REFERENCES spaces(id) ON DELETE SET NULL,
  updated_at       INTEGER NOT NULL
);

-- 7) Observability.
CREATE TABLE IF NOT EXISTS injection_log (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id      TEXT NOT NULL,
  turn_id         TEXT,
  memory_ids_json TEXT NOT NULL DEFAULT '[]',
  tokens          INTEGER NOT NULL DEFAULT 0,
  latency_ms      INTEGER,
  form            TEXT NOT NULL DEFAULT 'auto',
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_injection_session ON injection_log(session_id, created_at);

-- 7a) One pending manual selection per Session. It belongs to the next real
-- user message and is consumed by that pre-step, never by background turns.
CREATE TABLE IF NOT EXISTS session_selection (
  session_id      TEXT PRIMARY KEY,
  memory_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS memory_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  memory_id     TEXT,
  session_id    TEXT,
  action        TEXT NOT NULL,
  actor         TEXT NOT NULL CHECK (actor IN ('user','model','system','consolidator')),
  detail_json   TEXT NOT NULL DEFAULT '{}',
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_memory ON memory_events(memory_id, created_at);

-- 7b) Durable extraction windows: one LLM extraction at a task boundary, not per turn.
CREATE TABLE IF NOT EXISTS extraction_windows (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id      TEXT NOT NULL,
  window_no       INTEGER NOT NULL,
  workspace_path  TEXT,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','ready','processing','done','failed')),
  turns_json      TEXT NOT NULL DEFAULT '[]',
  turns_count     INTEGER NOT NULL DEFAULT 0,
  last_seq        INTEGER,
  selection_json  TEXT,
  attempts        INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  completed_at    INTEGER,
  UNIQUE(session_id, window_no)
);
CREATE INDEX IF NOT EXISTS idx_extraction_windows_status ON extraction_windows(status, updated_at);

-- 7c) Consolidation run history (automatic or explicit; only runs that processed a space).
CREATE TABLE IF NOT EXISTS consolidation_runs (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  ran_at                INTEGER NOT NULL,
  spaces_json           TEXT NOT NULL DEFAULT '[]',
  procedures_created    INTEGER NOT NULL DEFAULT 0,
  reflections_created   INTEGER NOT NULL DEFAULT 0,
  expired               INTEGER NOT NULL DEFAULT 0,
  retired               INTEGER NOT NULL DEFAULT 0,
  archived              INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_consolidation_runs_at ON consolidation_runs(ran_at);

-- 8) FTS5 (trigram tokenizer: Chinese substring matching for queries >= 3 chars).
--    Queries shorter than 3 chars fall back to LIKE in the retrieval layer.
CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
  title,
  body,
  keywords,
  content = 'memories',
  content_rowid = 'rowid',
  tokenize = 'trigram'
);

CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, title, body, keywords)
  VALUES (new.rowid, new.title, new.body, new.keywords);
END;

CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, title, body, keywords)
  VALUES ('delete', old.rowid, old.title, old.body, old.keywords);
END;

CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, title, body, keywords)
  VALUES ('delete', old.rowid, old.title, old.body, old.keywords);
  INSERT INTO memories_fts(rowid, title, body, keywords)
  VALUES (new.rowid, new.title, new.body, new.keywords);
END;

-- 9) Convenience views.
CREATE VIEW IF NOT EXISTS v_active_memories AS
  SELECT * FROM memories
  WHERE status = 'active'
    AND (valid_until IS NULL OR valid_until > CAST(strftime('%s','now') AS INTEGER) * 1000)
    AND (valid_from IS NULL OR valid_from <= CAST(strftime('%s','now') AS INTEGER) * 1000);

CREATE VIEW IF NOT EXISTS v_injectable_memories AS
  SELECT * FROM v_active_memories
  WHERE inject_policy <> 'never';
