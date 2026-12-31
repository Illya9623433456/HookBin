import type { Config } from './types.ts';

const number = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(parsed) ? parsed : fallback;
};

export const config: Config = {
  port: number(process.env.PORT, 3000),
  dbFile: process.env.DB_FILE || 'data/hookbin.db',
  maxBodyBytes: number(process.env.MAX_BODY_KB, 512) * 1024,
  maxRequestsPerBin: number(process.env.MAX_REQUESTS_PER_BIN, 100),
  binTtlHours: number(process.env.BIN_TTL_HOURS, 72),
  trustProxy: process.env.TRUST_PROXY === '1',
};
