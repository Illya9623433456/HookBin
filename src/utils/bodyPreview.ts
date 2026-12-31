import type { BodyPreview } from '../types.ts';

const TEXT_TYPES = /^(text\/|application\/(json|xml|javascript|x-www-form-urlencoded|graphql|.*\+json|.*\+xml))/i;
const decoder = new TextDecoder('utf-8', { fatal: true });

export function describeBody(buffer: Buffer, contentType: string | null): BodyPreview {
  if (buffer.length === 0) return { encoding: 'none', text: '' };
  if (TEXT_TYPES.test(contentType ?? '') || !buffer.includes(0)) {
    try {
      return { encoding: 'utf8', text: decoder.decode(buffer) };
    } catch {}
  }
  return { encoding: 'base64', data: buffer.toString('base64') };
}
