import type { DatabaseSync } from 'node:sqlite';
import { nowIso, transaction } from '../db/database.ts';
import type { CapturedRequest, HeaderPair, RequestSummary, StoredRequest } from '../types.ts';

interface SummaryRow {
  id: number;
  method: string;
  path: string;
  query: string;
  content_type: string | null;
  body_size: number;
  truncated: number;
  ip: string | null;
  received_at: string;
}

interface FullRow extends SummaryRow {
  headers: string;
  body: Uint8Array | null;
}

const SUMMARY_COLUMNS = 'id, method, path, query, content_type, body_size, truncated, ip, received_at';

const toSummary = (row: SummaryRow): RequestSummary => ({
  id: row.id,
  method: row.method,
  path: row.path,
  query: row.query,
  contentType: row.content_type,
  size: row.body_size,
  truncated: row.truncated === 1,
  ip: row.ip,
  receivedAt: row.received_at,
});

export class RequestRepository {
  #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  add(binId: string, request: CapturedRequest, { keep }: { keep: number }): RequestSummary {
    return transaction(this.#db, () => {
      const receivedAt = nowIso();
      const { lastInsertRowid } = this.#db
        .prepare(
          `INSERT INTO requests (bin_id, method, path, query, headers, content_type, body, body_size, truncated, ip, received_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          binId,
          request.method,
          request.path,
          request.query,
          JSON.stringify(request.headers),
          request.contentType,
          request.body,
          request.size,
          request.truncated ? 1 : 0,
          request.ip,
          receivedAt
        );
      this.#db
        .prepare('UPDATE bins SET last_activity_at = ?, total_requests = total_requests + 1 WHERE id = ?')
        .run(receivedAt, binId);
      this.#db
        .prepare(
          `DELETE FROM requests WHERE bin_id = :binId AND id NOT IN
             (SELECT id FROM requests WHERE bin_id = :binId ORDER BY id DESC LIMIT :keep)`
        )
        .run({ binId, keep });
      const row = this.#db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM requests WHERE id = ?`).get(lastInsertRowid) as unknown as SummaryRow;
      return toSummary(row);
    });
  }

  list(binId: string, { before, limit }: { before: number | undefined; limit: number }): RequestSummary[] {
    const rows = before
      ? this.#db
          .prepare(`SELECT ${SUMMARY_COLUMNS} FROM requests WHERE bin_id = ? AND id < ? ORDER BY id DESC LIMIT ?`)
          .all(binId, before, limit)
      : this.#db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM requests WHERE bin_id = ? ORDER BY id DESC LIMIT ?`).all(binId, limit);
    return (rows as unknown as SummaryRow[]).map(toSummary);
  }

  listAfter(binId: string, afterId: number): RequestSummary[] {
    const rows = this.#db
      .prepare(`SELECT ${SUMMARY_COLUMNS} FROM requests WHERE bin_id = ? AND id > ? ORDER BY id ASC`)
      .all(binId, afterId);
    return (rows as unknown as SummaryRow[]).map(toSummary);
  }

  findById(binId: string, id: number): StoredRequest | null {
    const row = this.#db.prepare('SELECT * FROM requests WHERE bin_id = ? AND id = ?').get(binId, id) as FullRow | undefined;
    if (!row) return null;
    return {
      ...toSummary(row),
      headers: JSON.parse(row.headers) as HeaderPair[],
      body: row.body ? Buffer.from(row.body) : Buffer.alloc(0),
    };
  }

  delete(binId: string, id: number): boolean {
    return Number(this.#db.prepare('DELETE FROM requests WHERE bin_id = ? AND id = ?').run(binId, id).changes) > 0;
  }

  clear(binId: string): number {
    return Number(this.#db.prepare('DELETE FROM requests WHERE bin_id = ?').run(binId).changes);
  }
}
