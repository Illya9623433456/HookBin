import { randomInt } from 'node:crypto';

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const BIN_ID = /^[a-z2-9]{8}$/;

export function createBinId(length = 8): string {
  let id = '';
  for (let i = 0; i < length; i++) id += ALPHABET[randomInt(ALPHABET.length)];
  return id;
}

export const isBinId = (value: unknown): value is string => typeof value === 'string' && BIN_ID.test(value);
