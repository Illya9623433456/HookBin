import type { Readable } from 'node:stream';
import { AppError, ValidationError } from './errors.ts';

export interface ReadBodyResult {
  body: Buffer;
  size: number;
  truncated: boolean;
}

export function readBody(stream: Readable, { limit, hardLimit = limit * 20 }: { limit: number; hardLimit?: number }): Promise<ReadBodyResult> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let kept = 0;
    let size = 0;

    function onData(chunk: Buffer): void {
      size += chunk.length;
      if (size > hardLimit) {
        stream.off('data', onData);
        stream.resume();
        reject(new AppError('Request body is too large', 413));
        return;
      }
      if (kept < limit) {
        const part = chunk.subarray(0, limit - kept);
        chunks.push(part);
        kept += part.length;
      }
    }

    stream.on('data', onData);
    stream.on('end', () => resolve({ body: Buffer.concat(chunks), size, truncated: size > kept }));
    stream.on('error', reject);
  });
}

export async function readJson(stream: Readable, limit: number): Promise<unknown> {
  const { body } = await readBody(stream, { limit, hardLimit: limit });
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new ValidationError([{ field: 'body', message: 'Request body must be valid JSON' }]);
  }
}
