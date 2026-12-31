import { icon } from './icons.js';
import { closeDialog, escapeHtml, formatBytes, restartAnimation } from './ui.js';

const STATUS_PRESETS = [200, 201, 202, 204, 400, 401, 403, 404, 429, 500, 502, 503];
const DEFAULT_DRAFT = { status: 200, headers: [['Content-Type', 'application/json']], body: '{\n  "ok": true\n}', delayMs: 0 };
const noBody = (status) => status === 204 || status === 304;
const byteLength = (text) => new TextEncoder().encode(text).length;

export function openResponseEditor({ current, limits, save, reset }) {
  return new Promise((resolve) => {
    const source = current ?? DEFAULT_DRAFT;
    const draft = { status: source.status, headers: source.headers.map(([n, v]) => [n, v]), body: source.body, delayMs: source.delayMs };

    const dialog = document.createElement('dialog');
    dialog.className = 'response-dialog';
    dialog.innerHTML = `
      <form class="response-form" novalidate>
        <div class="dialog-head">
          <div>
            <h2>Custom response</h2>
            <p>What this bin answers to every captured request. CORS preflight (OPTIONS) requests are still answered automatically.</p>
          </div>
          <button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button>
        </div>

        <div class="form-grid">
          <label class="field">
            <span class="field-label">Status code</span>
            <input class="input mono" type="number" name="status" min="200" max="599" required />
          </label>
          <label class="field">
            <span class="field-label">${icon('clock')}Delay <span class="field-hint mono" data-delay-label></span></span>
            <input class="range" type="range" name="delayMs" min="0" max="${limits.maxDelayMs}" step="100" />
          </label>
        </div>
        <div class="chips">${STATUS_PRESETS.map((code) => `<button type="button" class="chip mono" data-status="${code}" data-class="${String(code)[0]}">${code}</button>`).join('')}</div>

        <div class="field">
          <div class="field-row">
            <span class="field-label">Headers</span>
            <button type="button" class="btn btn-ghost btn-xs" data-add-header>${icon('plus')}Add header</button>
          </div>
          <div class="header-rows" data-headers></div>
        </div>

        <div class="field">
          <div class="field-row">
            <span class="field-label">Body</span>
            <span class="field-row-end">
              <span class="field-hint mono" data-size></span>
              <button type="button" class="btn btn-ghost btn-xs" data-format>Format JSON</button>
            </span>
          </div>
          <textarea class="input mono" name="body" rows="9" spellcheck="false" placeholder='{"received": true}'></textarea>
        </div>

        <ul class="form-errors" data-errors hidden></ul>

        <div class="dialog-foot">
          <button type="button" class="btn btn-ghost btn-danger-text" data-reset ${current ? '' : 'hidden'}>Reset to default</button>
          <span class="dialog-actions">
            <button type="button" class="btn btn-ghost" data-close>Cancel</button>
            <button type="submit" class="btn btn-primary" data-save>Save response</button>
          </span>
        </div>
      </form>`;
    document.body.append(dialog);

    const form = dialog.querySelector('form');
    const statusInput = form.elements.status;
    const delayInput = form.elements.delayMs;
    const bodyInput = form.elements.body;
    const rows = dialog.querySelector('[data-headers]');
    const errors = dialog.querySelector('[data-errors]');
    const saveButton = dialog.querySelector('[data-save]');

    statusInput.value = draft.status;
    delayInput.value = draft.delayMs;
    bodyInput.value = draft.body;

    function showErrors(messages) {
      errors.hidden = messages.length === 0;
      errors.innerHTML = messages.map((message) => `<li>${escapeHtml(message)}</li>`).join('');
      if (messages.length) restartAnimation(errors, 'shake');
    }

    function syncStatus() {
      const status = Number(statusInput.value);
      dialog.querySelectorAll('[data-status]').forEach((chip) => chip.classList.toggle('active', Number(chip.dataset.status) === status));
      bodyInput.disabled = noBody(status);
      bodyInput.placeholder = bodyInput.disabled ? `A ${status} response has no body` : '{"received": true}';
    }

    function syncDelay() {
      const ms = Number(delayInput.value);
      dialog.querySelector('[data-delay-label]').textContent = ms ? `${(ms / 1000).toFixed(1)} s` : 'none';
    }

    function syncSize() {
      const size = byteLength(bodyInput.value);
      const label = dialog.querySelector('[data-size]');
      label.textContent = `${formatBytes(size)} / ${formatBytes(limits.maxBodyBytes)}`;
      label.classList.toggle('over', size > limits.maxBodyBytes);
    }

    function renderHeaders() {
      rows.innerHTML = draft.headers.length
        ? draft.headers
            .map(
              ([name, value], index) => `
                <div class="header-row" data-index="${index}">
                  <input class="input mono" data-part="0" value="${escapeHtml(name)}" placeholder="Header-Name" aria-label="Header name" />
                  <input class="input mono" data-part="1" value="${escapeHtml(value)}" placeholder="value" aria-label="Header value" />
                  <button type="button" class="icon-btn" data-remove="${index}" aria-label="Remove header">${icon('x')}</button>
                </div>`
            )
            .join('')
        : '<p class="empty-note">No custom headers.</p>';
    }

    function finish(result) {
      closeDialog(dialog);
      resolve(result);
    }

    rows.addEventListener('input', (e) => {
      const row = e.target.closest('[data-index]');
      if (row) draft.headers[Number(row.dataset.index)][Number(e.target.dataset.part)] = e.target.value;
    });

    dialog.addEventListener('click', async (e) => {
      if (e.target === dialog || e.target.closest('[data-close]')) return finish(undefined);

      const chip = e.target.closest('[data-status]');
      if (chip) {
        statusInput.value = chip.dataset.status;
        syncStatus();
        return;
      }

      const remove = e.target.closest('[data-remove]');
      if (remove) {
        draft.headers.splice(Number(remove.dataset.remove), 1);
        renderHeaders();
        return;
      }

      if (e.target.closest('[data-add-header]')) {
        if (draft.headers.length >= limits.maxHeaders) return showErrors([`At most ${limits.maxHeaders} headers are allowed`]);
        draft.headers.push(['', '']);
        renderHeaders();
        rows.lastElementChild?.classList.add('enter');
        rows.querySelector('.header-row:last-child input')?.focus();
        return;
      }

      if (e.target.closest('[data-format]')) {
        try {
          bodyInput.value = JSON.stringify(JSON.parse(bodyInput.value), null, 2);
          syncSize();
          showErrors([]);
        } catch {
          showErrors(['The body is not valid JSON, so it cannot be formatted.']);
        }
        return;
      }

      if (e.target.closest('[data-reset]')) {
        try {
          await reset();
          finish(null);
        } catch (error) {
          showErrors([error.message]);
        }
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const status = Number(statusInput.value);
      const payload = {
        status,
        delayMs: Number(delayInput.value),
        body: noBody(status) ? '' : bodyInput.value,
        headers: draft.headers.filter(([name, value]) => name.trim() || value.trim()),
      };
      saveButton.disabled = true;
      try {
        finish(await save(payload));
      } catch (error) {
        showErrors(error.details?.length ? error.details.map((detail) => detail.message) : [error.message]);
      } finally {
        saveButton.disabled = false;
      }
    });

    statusInput.addEventListener('input', syncStatus);
    delayInput.addEventListener('input', syncDelay);
    bodyInput.addEventListener('input', syncSize);
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      finish(undefined);
    });

    renderHeaders();
    syncStatus();
    syncDelay();
    syncSize();
    dialog.showModal();
    statusInput.focus();
  });
}
