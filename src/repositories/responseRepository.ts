import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../db/database.ts';
import type { BinResponse, HeaderPair, ResponseSettings } from '../types.ts';

interface ResponseRow {
  status: number;
  headers: string;
  body: string;
  delay_ms: number;
  updated_at: string;
}

export class ResponseRepository {
  #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  find(binId: string): BinResponse | null {
    const row = this.#db
      .prepare('SELECT status, headers, body, delay_ms, updated_at FROM bin_responses WHERE bin_id = ?')
      .get(binId) as unknown as ResponseRow | undefined;
    if (!row) return null;
    return {
      status: row.status,
      headers: JSON.parse(row.headers) as HeaderPair[],
      body: row.body,
      delayMs: row.delay_ms,
      updatedAt: row.updated_at,
    };
  }

  save(binId: string, settings: ResponseSettings): BinResponse {
    this.#db
      .prepare(
        `INSERT INTO bin_responses (bin_id, status, headers, body, delay_ms, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (bin_id) DO UPDATE SET
           status = excluded.status, headers = excluded.headers, body = excluded.body,
           delay_ms = excluded.delay_ms, updated_at = excluded.updated_at`
      )
      .run(binId, settings.status, JSON.stringify(settings.headers), settings.body, settings.delayMs, nowIso());
    return this.find(binId) as BinResponse;
  }

  remove(binId: string): boolean {
    return Number(this.#db.prepare('DELETE FROM bin_responses WHERE bin_id = ?').run(binId).changes) > 0;
  }
}
