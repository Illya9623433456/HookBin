import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../db/database.ts';
import type { Bin } from '../types.ts';

interface BinRow {
  id: string;
  created_at: string;
  last_activity_at: string;
  total_requests: number;
  stored_requests: number;
}

const toBin = (row: BinRow): Bin => ({
  id: row.id,
  createdAt: row.created_at,
  lastActivityAt: row.last_activity_at,
  totalRequests: row.total_requests,
  storedRequests: row.stored_requests,
});

export class BinRepository {
  #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  create(id: string): Bin {
    const now = nowIso();
    this.#db.prepare('INSERT INTO bins (id, created_at, last_activity_at) VALUES (?, ?, ?)').run(id, now, now);
    return this.findById(id) as Bin;
  }

  findById(id: string): Bin | null {
    const row = this.#db
      .prepare(
        `SELECT b.*, (SELECT COUNT(*) FROM requests r WHERE r.bin_id = b.id) AS stored_requests
         FROM bins b WHERE b.id = ?`
      )
      .get(id) as BinRow | undefined;
    return row ? toBin(row) : null;
  }

  exists(id: string): boolean {
    return this.#db.prepare('SELECT 1 FROM bins WHERE id = ?').get(id) !== undefined;
  }

  deleteInactiveSince(iso: string): number {
    return Number(this.#db.prepare('DELETE FROM bins WHERE last_activity_at < ?').run(iso).changes);
  }
}
