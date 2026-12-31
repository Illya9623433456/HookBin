const SKIP_HEADERS = new Set(['host', 'content-length', 'connection', 'accept-encoding', 'transfer-encoding']);
const quote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

export function toCurl(request, binUrl) {
  const url = `${binUrl}${request.path === '/' ? '' : request.path}${request.query ? `?${request.query}` : ''}`;
  const parts = [`curl -X ${request.method} ${quote(url)}`];
  for (const [name, value] of request.headers) {
    if (!SKIP_HEADERS.has(name.toLowerCase())) parts.push(`  -H ${quote(`${name}: ${value}`)}`);
  }
  if (request.body.encoding === 'utf8' && request.body.text) parts.push(`  --data-raw ${quote(request.body.text)}`);
  if (request.body.encoding === 'base64') parts.push(`  --data-binary @request-${request.id}.bin`);
  return parts.join(' \\\n');
}
