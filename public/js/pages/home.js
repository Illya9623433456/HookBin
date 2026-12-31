import { api } from '../api.js';
import { icon } from '../icons.js';
import { escapeHtml, recentBins, timeAgo, toast } from '../ui.js';

document.querySelectorAll('[data-icon]').forEach((el) => (el.innerHTML = icon(el.dataset.icon)));

const button = document.querySelector('#create-bin');
button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    const bin = await api('/bins', { method: 'POST' });
    window.location.href = `/b/${bin.id}`;
  } catch (error) {
    toast(error.message, 'error');
    button.disabled = false;
  }
});

const recent = recentBins();
if (recent.length) {
  document.querySelector('#recent').hidden = false;
  document.querySelector('#recent-count').textContent = `${String(recent.length).padStart(2, '0')} bin${recent.length === 1 ? '' : 's'}`;
  document.querySelector('#recent-list').innerHTML = recent
    .map(
      (bin) => `
        <li>
          <a href="/b/${escapeHtml(bin.id)}">
            <span class="recent-id">${icon('link')}<span class="mono">/h/${escapeHtml(bin.id)}</span></span>
            <span class="recent-meta">opened ${timeAgo(bin.openedAt)} ${icon('arrowUpRight')}</span>
          </a>
        </li>`
    )
    .join('');
}
