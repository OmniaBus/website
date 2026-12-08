// Small DOM helpers for the runtime pages. CDN strings are only ever set as text, never as HTML.

export const lang = () => (document.documentElement.lang === 'en' ? 'en' : 'de');
const locale = () => (lang() === 'de' ? 'de-AT' : 'en-GB');

/** el('a', {href, class: 'x'}, 'text', childNode) */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : String(c));
  }
  return node;
}

export function formatBytes(n) {
  if (n === null || n === undefined) return '–';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString(locale(), { maximumFractionDigits: 1 })} ${units[i]}`;
}

export function formatDate(iso, withTime = true) {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toLocaleString(locale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' } : {}),
    timeZone: 'Europe/Vienna',
  });
}

export const formatNumber = (n, digits = 0) =>
  n === null || n === undefined ? '–' : n.toLocaleString(locale(), { maximumFractionDigits: digits });

/** Replace the contents of `box` with a load-error panel and a retry button. */
export function showLoadError(box, { title, text, detail, retryLabel, onRetry }) {
  box.replaceChildren(
    el(
      'div',
      { class: 'load-error', role: 'alert' },
      el('h2', { text: title }),
      text ? el('p', { text }) : null,
      detail ? el('p', { class: 'detail', text: detail }) : null,
      onRetry ? retryButton(retryLabel, onRetry) : null,
    ),
  );
}

function retryButton(label, onRetry) {
  const b = el('button', { type: 'button', text: label });
  b.addEventListener('click', onRetry);
  return b;
}
