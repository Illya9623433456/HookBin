import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS bins (
    id               TEXT    PRIMARY KEY,
    created_at       TEXT    NOT NULL,
    last_activity_at TEXT    NOT NULL,
    total_requests   INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS requests (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    bin_id       TEXT    NOT NULL REFERENCES bins (id) ON DELETE CASCADE,
    method       TEXT    NOT NULL,
    path         TEXT    NOT NULL,
    query        TEXT    NOT NULL,
    headers      TEXT    NOT NULL,
    content_type TEXT,
    body         BLOB,
    body_size    INTEGER NOT NULL,
    truncated    INTEGER NOT NULL DEFAULT 0,
    ip           TEXT,
    received_at  TEXT    NOT NULL
  );

  CREATE TABLE IF NOT EXISTS bin_responses (
    bin_id     TEXT    PRIMARY KEY REFERENCES bins (id) ON DELETE CASCADE,
    status     INTEGER NOT NULL,
    headers    TEXT    NOT NULL,
    body       TEXT    NOT NULL,
    delay_ms   INTEGER NOT NULL,
    updated_at TEXT    NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_requests_bin ON requests (bin_id, id);
  CREATE INDEX IF NOT EXISTS idx_bins_activity ON bins (last_activity_at);
`;

export const nowIso = (): string => new Date().toISOString();

export function openDatabase(file: string): DatabaseSync {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
