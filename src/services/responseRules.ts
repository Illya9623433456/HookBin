import { type FieldError, ValidationError } from '../http/errors.ts';
import type { HeaderPair, ResponseSettings } from '../types.ts';

export const RESPONSE_LIMITS = { maxHeaders: 20, maxBodyBytes: 64 * 1024, maxDelayMs: 10_000 };

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/;
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]{0,1000}$/;
const RESERVED = new Set([
  'connection',
  'content-length',
  'content-security-policy',
  'keep-alive',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'x-content-type-options',
  'x-hookbin-request-id',
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isIntegerIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

export const allowsBody = (status: number): boolean => status !== 204 && status !== 304;

function parseHeaders(input: unknown, errors: FieldError[]): HeaderPair[] {
  if (!Array.isArray(input)) {
    errors.push({ field: 'headers', message: 'headers must be an array of [name, value] pairs' });
    return [];
  }
  if (input.length > RESPONSE_LIMITS.maxHeaders) {
    errors.push({ field: 'headers', message: `At most ${RESPONSE_LIMITS.maxHeaders} headers are allowed` });
    return [];
  }

  const headers: HeaderPair[] = [];
  input.forEach((pair: unknown, index) => {
    const field = `headers[${index}]`;
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') {
      errors.push({ field, message: 'Each header must be a [name, value] pair of strings' });
      return;
    }
    const name = pair[0].trim();
    const value = pair[1].trim();
    const lower = name.toLowerCase();
    if (!HEADER_NAME.test(name)) errors.push({ field, message: `"${name}" is not a valid header name` });
    else if (RESERVED.has(lower) || lower.startsWith('proxy-')) errors.push({ field, message: `${name} is managed by HookBin and cannot be set` });
    else if (!HEADER_VALUE.test(value)) errors.push({ field, message: `${name}: the value must be a single line of up to 1000 characters` });
    else headers.push([name, value]);
  });
  return headers;
}

export function parseResponseSettings(input: unknown): ResponseSettings {
  if (!isRecord(input)) throw new ValidationError([{ field: 'body', message: 'Expected a JSON object' }]);
  const { status = 200, headers = [], body = '', delayMs = 0 } = input;
  const errors: FieldError[] = [];

  if (!isIntegerIn(status, 200, 599)) errors.push({ field: 'status', message: 'status must be an integer between 200 and 599' });
  const parsedHeaders = parseHeaders(headers, errors);

  if (typeof body !== 'string') errors.push({ field: 'body', message: 'body must be a string' });
  else if (Buffer.byteLength(body) > RESPONSE_LIMITS.maxBodyBytes) {
    errors.push({ field: 'body', message: `body must be at most ${RESPONSE_LIMITS.maxBodyBytes / 1024} KB` });
  } else if (body && isIntegerIn(status, 200, 599) && !allowsBody(status)) {
    errors.push({ field: 'body', message: `A ${status} response cannot have a body` });
  }

  if (!isIntegerIn(delayMs, 0, RESPONSE_LIMITS.maxDelayMs)) {
    errors.push({ field: 'delayMs', message: `delayMs must be an integer between 0 and ${RESPONSE_LIMITS.maxDelayMs}` });
  }

  if (errors.length) throw new ValidationError(errors);
  return { status: status as number, headers: parsedHeaders, body: body as string, delayMs: delayMs as number };
}
