import { icon } from './icons.js';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);

export function toast(message, type = 'success') {
  const box = document.querySelector('#toasts');
  const item = document.createElement('div');
  item.className = `toast toast-${type}`;
  item.innerHTML = `${icon(type === 'error' ? 'activity' : 'copy')}<span>${escapeHtml(message)}</span>`;
  box.append(item);
  setTimeout(() => {
    item.classList.add('leaving');
    setTimeout(() => item.remove(), 250);
  }, 2400);
}

export async function copyText(text, label = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  toast(label);
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const trim = (value) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
  if (bytes < 1024 * 1024) return `${trim(bytes / 1024)} KB`;
  return `${trim(bytes / 1024 / 1024)} MB`;
}

export function timeAgo(iso) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days}d ago`;
}

export const timeUtc = (iso) => `${new Date(iso).toISOString().slice(11, 23)} UTC`;

const JSON_TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

export function highlightJson(text) {
  let html = '';
  let last = 0;
  for (const match of text.matchAll(JSON_TOKEN)) {
    const [token, string, colon, word] = match;
    html += escapeHtml(text.slice(last, match.index));
    if (string) html += colon ? `<span class="j-key">${escapeHtml(string)}</span>${colon}` : `<span class="j-str">${escapeHtml(string)}</span>`;
    else if (word) html += `<span class="j-${word === 'null' ? 'null' : 'bool'}">${word}</span>`;
    else html += `<span class="j-num">${token}</span>`;
    last = match.index + token.length;
  }
  return html + escapeHtml(text.slice(last));
}

export const withLineNumbers = (html) =>
  html
    .split('\n')
    .map((line) => `<span class="line">${line || ' '}</span>`)
    .join('');

export const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function restartAnimation(el, className) {
  if (!el) return;
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
  el.addEventListener('animationend', () => el.classList.remove(className), { once: true });
}

export function closeDialog(dialog) {
  if (prefersReducedMotion()) {
    dialog.close();
    dialog.remove();
    return;
  }
  dialog.classList.add('closing');
  setTimeout(() => {
    dialog.close();
    dialog.remove();
  }, 160);
}

export function revealOnScroll(elements) {
  const items = [...elements];
  if (!('IntersectionObserver' in window) || prefersReducedMotion()) return;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('in');
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.15, rootMargin: '0px 0px -40px 0px' }
  );
  items.forEach((el) => {
    const siblings = [...(el.parentElement?.children ?? [])].filter((child) => child.hasAttribute('data-reveal'));
    el.style.setProperty('--i', String(Math.max(0, siblings.indexOf(el))));
    el.classList.add('reveal');
    observer.observe(el);
  });
}

export function confirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel' }) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'confirm-dialog';
    dialog.innerHTML = `
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(message)}</p>
      <div class="dialog-actions">
        <button class="btn btn-ghost" data-answer="no">${escapeHtml(cancelLabel)}</button>
        <button class="btn btn-danger" data-answer="yes">${escapeHtml(confirmLabel)}</button>
      </div>`;
    document.body.append(dialog);
    const finish = (answer) => {
      closeDialog(dialog);
      resolve(answer);
    };
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) finish(false);
      const button = e.target.closest('[data-answer]');
      if (button) finish(button.dataset.answer === 'yes');
    });
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      finish(false);
    });
    dialog.showModal();
    dialog.querySelector('[data-answer="no"]').focus();
  });
}

const RECENT_KEY = 'hookbin_recent';

export function rememberBin(id) {
  try {
    const list = recentBins().filter((item) => item.id !== id);
    list.unshift({ id, openedAt: new Date().toISOString() });
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 6)));
  } catch {}
}

export function recentBins() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((item) => /^[a-z2-9]{8}$/.test(item?.id ?? '')) : [];
  } catch {
    return [];
  }
}

export function forgetBin(id) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recentBins().filter((item) => item.id !== id)));
  } catch {}
}
