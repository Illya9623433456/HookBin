import { api } from '../api.js';
import { toCurl } from '../curl.js';
import { icon } from '../icons.js';
import { openResponseEditor } from '../responseEditor.js';
import {
  confirmDialog, copyText, escapeHtml, forgetBin, formatBytes, highlightJson, prefersReducedMotion, rememberBin,
  restartAnimation, timeAgo, timeUtc, toast, withLineNumbers,
} from '../ui.js';

const PAGE_SIZE = 50;
const FRESH_MS = 30_000;
const binId = location.pathname.split('/')[2] ?? new URLSearchParams(location.search).get('id') ?? '';

const els = {
  live: document.querySelector('#live'),
  liveText: document.querySelector('#live-text'),
  viewers: document.querySelector('#viewers'),
  viewersText: document.querySelector('#viewers-text'),
  crumb: document.querySelector('#crumb-id'),
  ttl: document.querySelector('#ttl-label'),
  url: document.querySelector('#bin-url'),
  total: document.querySelector('#stat-total'),
  kept: document.querySelector('#stat-kept'),
  limit: document.querySelector('#stat-limit'),
  respStatus: document.querySelector('#resp-status'),
  respSummary: document.querySelector('#resp-summary'),
  editResponse: document.querySelector('#edit-response'),
  list: document.querySelector('#requests'),
  listCount: document.querySelector('#list-count'),
  listFoot: document.querySelector('#list-foot'),
  showing: document.querySelector('#showing'),
  loadMore: document.querySelector('#load-more'),
  clearAll: document.querySelector('#clear-all'),
  details: document.querySelector('#details'),
  footer: document.querySelector('#footer-status'),
};

const state = {
  bin: null,
  requests: [],
  selectedId: null,
  details: new Map(),
  fresh: new Map(),
  view: 'pretty',
  unseen: 0,
  hasMore: false,
  follow: true,
  entering: new Set(),
};

const LEAVE_MS = 260;

document.querySelectorAll('[data-icon]').forEach((el) => (el.innerHTML = icon(el.dataset.icon)));

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'];
const methodBadge = (method) =>
  `<span class="method method-${METHODS.includes(method) ? method.toLowerCase() : 'other'}">${escapeHtml(method)}</span>`;
const fullPath = (request) => `${request.path}${request.query ? `?${request.query}` : ''}`;
const curlExample = () => `curl -X POST ${state.bin.url} \\\n  -H 'Content-Type: application/json' \\\n  -d '{"event":"hello","source":"hookbin"}'`;

function setLive(mode) {
  const labels = { connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting', offline: 'Offline' };
  els.live.dataset.state = mode;
  els.liveText.textContent = labels[mode];
  els.footer.textContent = mode === 'live' ? 'Live capture active' : mode === 'offline' ? 'Capture stopped' : 'Reconnecting…';
}

function setCounter(el, value) {
  const text = String(value);
  if (el.textContent === text) return;
  const changed = el.textContent !== '';
  el.textContent = text;
  if (changed) restartAnimation(el, 'bump');
}

function updateStats() {
  setCounter(els.total, state.bin.totalRequests);
  setCounter(els.kept, state.bin.storedRequests);
  setCounter(els.listCount, state.bin.storedRequests);
  els.clearAll.disabled = state.requests.length === 0;
  els.listFoot.hidden = state.requests.length === 0;
  els.showing.textContent = `Showing ${state.requests.length} of ${state.bin.storedRequests} requests`;
  els.loadMore.hidden = !state.hasMore;
  document.title = `${state.unseen ? `(${state.unseen}) ` : ''}/h/${binId} – HookBin`;
}

function renderResponse() {
  const response = state.bin.response;
  const status = response?.status ?? 200;
  if (els.respStatus.textContent !== String(status)) restartAnimation(els.respStatus, 'bump');
  els.respStatus.textContent = status;
  els.respStatus.dataset.class = String(status)[0];
  els.editResponse.innerHTML = `${icon('sliders')}${response ? 'Edit' : 'Customize'}`;
  if (!response) {
    els.respSummary.textContent = 'JSON {"ok":true,"id":…}';
    return;
  }
  const type = response.headers.find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? (response.body ? 'text/plain' : null);
  els.respSummary.textContent = [
    type?.split(';')[0],
    response.body ? formatBytes(new TextEncoder().encode(response.body).length) : 'empty body',
    response.delayMs ? `${(response.delayMs / 1000).toFixed(1)} s delay` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function renderList() {
  if (state.requests.length === 0) {
    els.list.innerHTML = `
      <li class="list-empty">
        <span class="empty-icon">${icon('inbox')}</span>
        <strong>No requests yet</strong>
        <span>Incoming requests will appear here.</span>
      </li>`;
    updateStats();
    return;
  }
  els.list.innerHTML = state.requests
    .map(
      (request) => `
        <li class="${state.entering.has(request.id) ? 'enter' : ''}">
          <button class="request-row ${request.id === state.selectedId ? 'selected' : ''} ${state.fresh.has(request.id) ? 'fresh' : ''}" data-id="${request.id}">
            <span class="row-main">${methodBadge(request.method)}<span class="row-path mono">${escapeHtml(fullPath(request))}</span>${request.id === state.selectedId ? `<span class="row-chevron">${icon('chevron')}</span>` : ''}</span>
            <span class="row-meta mono"><span data-time="${request.receivedAt}">${timeAgo(request.receivedAt)}</span> · ${formatBytes(request.size)}${state.fresh.has(request.id) ? ' <span class="new-tag">● New</span>' : ''}</span>
          </button>
        </li>`
    )
    .join('');
  state.entering.clear();
  updateStats();
}

function animateOut(items, done) {
  if (!items.length || prefersReducedMotion()) return done();
  items.forEach((li, index) => {
    li.style.setProperty('--i', String(Math.min(index, 10)));
    li.classList.add('leaving');
  });
  setTimeout(done, LEAVE_MS + Math.min(items.length - 1, 10) * 30);
}

function renderWaiting() {
  els.details.innerHTML = `
    <div class="card-head">
      <h2>Request details</h2>
      <span class="listening caps"><span class="dot"></span>Listening</span>
    </div>
    <div class="waiting">
      <div class="radar" aria-hidden="true">
        <span class="radar-sweep"></span>
        <span class="radar-blip b1"></span><span class="radar-blip b2"></span>
        <span class="radar-core"></span>
      </div>
      <h3>Waiting for the first request…</h3>
      <p>Send a request to your endpoint to see it here in real time.</p>
      <div class="code-card">
        <div class="code-card-head caps"><span>${icon('terminal')} Send a test request</span><button class="btn btn-ghost btn-xs" data-copy-curl>${icon('copy')}Copy</button></div>
        <pre class="mono"><span class="prompt">$</span> ${escapeHtml(curlExample())}<span class="caret"></span></pre>
      </div>
      <p class="connected"><span class="dot"></span>Connected and ready to receive</p>
    </div>`;
}

function table(rows, { keyClass = 'k' } = {}) {
  return `
    <div class="kv-table">
      <div class="kv-row kv-head caps"><span>Name</span><span>Value</span></div>
      ${rows.map(([name, value]) => `<div class="kv-row"><span class="${keyClass} mono">${escapeHtml(name)}</span><span class="mono">${escapeHtml(value)}</span></div>`).join('')}
    </div>`;
}

function hexDump(base64) {
  const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0)).slice(0, 512);
  const lines = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const chunk = [...bytes.slice(offset, offset + 16)];
    const hex = chunk.map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47, ' ');
    const ascii = chunk.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${offset.toString(16).padStart(8, '0')}  ${hex}  ${ascii}`);
  }
  return lines.join('\n');
}

function bodySection(request) {
  const { body } = request;
  if (body.encoding === 'none') {
    return `<div class="section-title"><h3>Body</h3></div><p class="empty-note">This request has no body.</p>`;
  }

  if (body.encoding === 'base64') {
    return `
      <div class="section-title"><h3>Body</h3><span class="caps muted">Binary · ${formatBytes(request.size)}</span></div>
      <div class="code-block">
        <div class="code-head caps"><span>Hex preview</span><span>${body.data.length ? 'first 512 bytes' : ''}</span></div>
        <pre class="mono hex">${escapeHtml(hexDump(body.data))}</pre>
      </div>`;
  }

  const type = (request.contentType ?? '').split(';')[0].trim().toLowerCase();
  let pretty = null;
  let label = type || 'text';
  if (type.includes('json') || /^\s*[[{]/.test(body.text)) {
    try {
      pretty = withLineNumbers(highlightJson(JSON.stringify(JSON.parse(body.text), null, 2)));
      label = 'JSON';
    } catch {}
  }
  const isForm = type === 'application/x-www-form-urlencoded';
  const raw = withLineNumbers(escapeHtml(body.text));
  const showPretty = state.view === 'pretty' && (pretty || isForm);
  const truncated = request.truncated
    ? `<p class="warning-note">Only the first ${formatBytes(state.bin.limits.maxBodyBytes)} of ${formatBytes(request.size)} were kept.</p>`
    : '';

  let content;
  if (showPretty && isForm) content = table([...new URLSearchParams(body.text)]);
  else content = `<div class="code-block"><div class="code-head caps"><span>${escapeHtml(showPretty ? label : 'Raw')}</span><span>UTF-8</span></div><pre class="mono numbered">${showPretty ? pretty : raw}</pre></div>`;

  return `
    <div class="section-title">
      <h3>Body</h3>
      <div class="segmented" role="tablist">
        <button role="tab" data-view="pretty" class="${state.view === 'pretty' ? 'active' : ''}" ${pretty || isForm ? '' : 'disabled'}>Pretty</button>
        <button role="tab" data-view="raw" class="${state.view === 'raw' || !(pretty || isForm) ? 'active' : ''}">Raw</button>
      </div>
    </div>
    ${truncated}
    ${content}`;
}

function renderDetails(request) {
  const params = [...new URLSearchParams(request.query)];
  els.details.innerHTML = `
    <div class="card-head details-head">
      <h2 class="details-title">${methodBadge(request.method)}<span class="mono">${escapeHtml(fullPath(request))}</span></h2>
      <div class="details-actions">
        <button class="btn btn-ghost btn-sm" data-action="curl">${icon('copy')}Copy as cURL</button>
        <a class="btn btn-ghost btn-sm" href="/api/bins/${binId}/requests/${request.id}/raw" download>${icon('download')}Download</a>
        <button class="btn btn-ghost btn-sm btn-danger-text" data-action="delete">${icon('trash')}Delete</button>
      </div>
    </div>
    <dl class="meta-grid">
      <div><dt>Received</dt><dd class="mono" title="${escapeHtml(new Date(request.receivedAt).toString())}">${timeUtc(request.receivedAt)}</dd></div>
      <div><dt>From IP</dt><dd class="mono">${escapeHtml(request.ip ?? '–')}</dd></div>
      <div><dt>Size</dt><dd class="mono">${formatBytes(request.size)}</dd></div>
      <div><dt>Content-Type</dt><dd class="mono">${escapeHtml(request.contentType ?? '–')}</dd></div>
    </dl>
    <div class="details-body">
      ${params.length ? `<section><div class="section-title"><h3>Query parameters</h3><span class="caps muted">${params.length} parameter${params.length === 1 ? '' : 's'}</span></div>${table(params)}</section>` : ''}
      <section>${bodySection(request)}</section>
      <section><div class="section-title"><h3>Headers</h3><span class="caps muted">${request.headers.length} headers</span></div>${table(request.headers.map(([name, value]) => [name.toLowerCase(), value]))}</section>
    </div>`;
}

async function select(id, { scroll = false } = {}) {
  state.selectedId = id;
  state.follow = state.requests[0]?.id === id;
  renderList();
  if (scroll) els.list.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' });
  history.replaceState(null, '', `#r${id}`);

  if (!state.details.has(id)) {
    els.details.innerHTML = `<div class="details-loading"><span class="spinner"></span></div>`;
    try {
      state.details.set(id, await api(`/bins/${binId}/requests/${id}`));
    } catch (error) {
      if (state.selectedId === id) els.details.innerHTML = `<div class="details-loading"><p>${escapeHtml(error.message)}</p></div>`;
      return;
    }
  }
  if (state.selectedId === id) renderDetails(state.details.get(id));
}

function showEmptyOrFirst() {
  if (state.requests.length) select(state.requests[0].id);
  else {
    state.selectedId = null;
    history.replaceState(null, '', location.pathname);
    renderList();
    renderWaiting();
  }
}

function onRequest(summary) {
  if (state.requests.some((r) => r.id === summary.id)) return;
  state.requests.unshift(summary);
  state.fresh.set(summary.id, Date.now());
  state.entering.add(summary.id);
  state.bin.totalRequests += 1;
  state.bin.storedRequests = Math.min(state.bin.storedRequests + 1, state.bin.limits.maxRequests);
  if (state.requests.length > state.bin.limits.maxRequests) state.requests.length = state.bin.limits.maxRequests;
  if (document.hidden) state.unseen += 1;
  if (state.selectedId === null || state.follow) select(summary.id);
  else renderList();
}

function onDeleted({ id }) {
  const li = els.list.querySelector(`[data-id="${id}"]`)?.closest('li');
  animateOut(li ? [li] : [], () => removeRequest(id));
}

function removeRequest(id) {
  const index = state.requests.findIndex((r) => r.id === id);
  if (index === -1) return;
  state.requests.splice(index, 1);
  state.details.delete(id);
  state.bin.storedRequests = Math.max(0, state.bin.storedRequests - 1);
  if (state.selectedId === id) {
    const next = state.requests[index] ?? state.requests[index - 1];
    if (next) select(next.id);
    else showEmptyOrFirst();
  } else renderList();
}

function onCleared() {
  const rows = [...els.list.querySelectorAll('li:not(.list-empty)')];
  state.requests = [];
  state.details.clear();
  state.fresh.clear();
  state.bin.storedRequests = 0;
  state.hasMore = false;
  animateOut(rows, showEmptyOrFirst);
}

function connect() {
  const source = new EventSource(`/api/bins/${binId}/stream`);
  source.addEventListener('open', () => setLive('live'));
  source.addEventListener('error', async () => {
    if (source.readyState === EventSource.CLOSED) {
      try {
        await api(`/bins/${binId}`);
        setLive('reconnecting');
        setTimeout(() => resync().finally(connect), 3000);
      } catch {
        setLive('offline');
      }
      return;
    }
    setLive('reconnecting');
  });
  source.addEventListener('request', (e) => onRequest(JSON.parse(e.data)));
  source.addEventListener('deleted', (e) => onDeleted(JSON.parse(e.data)));
  source.addEventListener('cleared', () => onCleared());
  source.addEventListener('response', (e) => {
    state.bin.response = JSON.parse(e.data).response;
    renderResponse();
  });
  source.addEventListener('viewers', (e) => {
    const { count } = JSON.parse(e.data);
    els.viewers.hidden = false;
    if (els.viewersText.textContent && els.viewersText.textContent !== `${count} watching`) restartAnimation(els.viewersText, 'bump');
    els.viewersText.textContent = `${count} watching`;
  });
}

async function resync() {
  const latest = await api(`/bins/${binId}/requests?limit=${PAGE_SIZE}`).catch(() => []);
  const newest = state.requests[0]?.id ?? 0;
  latest.filter((r) => r.id > newest).reverse().forEach(onRequest);
}

function renderMissing() {
  forgetBin(binId);
  setLive('offline');
  document.querySelector('#bin-page').innerHTML = `
    <section class="card missing">
      <span class="empty-icon">${icon('inbox')}</span>
      <h1>This bin does not exist</h1>
      <p>It may have expired after a period of inactivity, or the link is wrong.</p>
      <button class="btn btn-primary" id="create-new">${icon('plus')}Create a new bin</button>
    </section>`;
  document.querySelector('#create-new').addEventListener('click', async () => {
    const bin = await api('/bins', { method: 'POST' });
    location.href = `/b/${bin.id}`;
  });
}

els.list.addEventListener('click', (e) => {
  const row = e.target.closest('[data-id]');
  if (row) select(Number(row.dataset.id));
});

els.details.addEventListener('click', async (e) => {
  if (e.target.closest('[data-copy-curl]')) return copyText(curlExample(), 'Command copied');
  const tab = e.target.closest('[data-view]');
  if (tab && !tab.disabled) {
    state.view = tab.dataset.view;
    renderDetails(state.details.get(state.selectedId));
    return;
  }
  const action = e.target.closest('[data-action]')?.dataset.action;
  const request = state.details.get(state.selectedId);
  if (!action || !request) return;
  if (action === 'curl') copyText(toCurl(request, state.bin.url), 'cURL command copied');
  if (action === 'delete') {
    try {
      await api(`/bins/${binId}/requests/${request.id}`, { method: 'DELETE' });
      toast('Request deleted');
    } catch (error) {
      toast(error.message, 'error');
    }
  }
});

els.clearAll.addEventListener('click', async () => {
  const confirmed = await confirmDialog({
    title: 'Clear all requests?',
    message: `All ${state.bin.storedRequests} requests in this bin will be deleted for everyone watching it.`,
    confirmLabel: 'Clear all',
  });
  if (!confirmed) return;
  try {
    await api(`/bins/${binId}/requests`, { method: 'DELETE' });
    toast('All requests cleared');
  } catch (error) {
    toast(error.message, 'error');
  }
});

els.loadMore.addEventListener('click', async () => {
  const last = state.requests.at(-1);
  if (!last) return;
  const older = await api(`/bins/${binId}/requests?limit=${PAGE_SIZE}&before=${last.id}`);
  state.requests.push(...older);
  state.hasMore = older.length === PAGE_SIZE;
  renderList();
});

const copyButton = document.querySelector('#copy-url');
const copyLabel = copyButton.innerHTML;
let copyTimer;
copyButton.addEventListener('click', async () => {
  await copyText(els.url.value, 'Endpoint URL copied');
  clearTimeout(copyTimer);
  copyButton.innerHTML = `${icon('check')}Copied`;
  copyButton.classList.add('copied');
  copyTimer = setTimeout(() => {
    copyButton.innerHTML = copyLabel;
    copyButton.classList.remove('copied');
  }, 1600);
});

els.editResponse.addEventListener('click', async () => {
  const result = await openResponseEditor({
    current: state.bin.response,
    limits: state.bin.limits.response,
    save: (payload) => api(`/bins/${binId}/response`, { method: 'PUT', body: payload }),
    reset: () => api(`/bins/${binId}/response`, { method: 'DELETE' }),
  });
  if (result === undefined) return;
  state.bin.response = result;
  renderResponse();
  toast(result ? 'Response saved' : 'Response reset to default');
});

document.addEventListener('keydown', (e) => {
  if (!['ArrowDown', 'ArrowUp', 'j', 'k'].includes(e.key) || e.target.closest('input, textarea, dialog') || !state.requests.length) return;
  e.preventDefault();
  const index = state.requests.findIndex((r) => r.id === state.selectedId);
  const step = e.key === 'ArrowDown' || e.key === 'j' ? 1 : -1;
  const next = state.requests[Math.min(state.requests.length - 1, Math.max(0, index + step))];
  if (next) select(next.id, { scroll: true });
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    state.unseen = 0;
    updateStats();
  }
});

setInterval(() => {
  let expired = false;
  for (const [id, at] of state.fresh) {
    if (Date.now() - at > FRESH_MS) expired = state.fresh.delete(id);
  }
  if (expired) renderList();
  else els.list.querySelectorAll('[data-time]').forEach((el) => (el.textContent = timeAgo(el.dataset.time)));
}, 5_000);

async function init() {
  try {
    state.bin = await api(`/bins/${binId}`);
  } catch {
    renderMissing();
    return;
  }
  rememberBin(binId);
  els.crumb.textContent = binId;
  els.url.value = state.bin.url;
  els.ttl.textContent = `${state.bin.limits.ttlHours}h inactivity window`;
  els.limit.textContent = formatBytes(state.bin.limits.maxBodyBytes);
  renderResponse();

  state.requests = await api(`/bins/${binId}/requests?limit=${PAGE_SIZE}`);
  state.hasMore = state.requests.length === PAGE_SIZE;
  const fromHash = Number(location.hash.replace('#r', ''));
  if (state.requests.some((r) => r.id === fromHash)) select(fromHash, { scroll: true });
  else showEmptyOrFirst();
  connect();
}

init();
