// Small DOM helpers, number formatting, tooltip, downloads.
const SVG_NS = 'http://www.w3.org/2000/svg';
const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'indeterminate']);

export function h(tag, props, ...kids) {
  const isSvg = tag.startsWith('svg:');
  const el = isSvg ? document.createElementNS(SVG_NS, tag.slice(4)) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (!isSvg && PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, kids);
  return el;
}
export const svg = (tag, props, ...kids) => h('svg:' + tag, props, ...kids);
export function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return el;
}
export const clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };

const pageCleanups = new Set();
export function registerPageCleanup(cleanup, target = null) {
  if (typeof cleanup !== 'function') return () => {};
  const record = { cleanup, target };
  pageCleanups.add(record);
  return () => pageCleanups.delete(record);
}

export function disposePage(root = null) {
  hideTip();
  for (const record of [...pageCleanups]) {
    const belongs = root == null || (record.target && (record.target === root || root.contains(record.target)));
    if (!belongs) continue;
    pageCleanups.delete(record);
    try { record.cleanup(); } catch (error) { console.info('A page cleanup could not be completed.', error); }
  }
}

export const debounce = (fn, ms = 120) => {
  let timer = null;
  const run = (...args) => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, ms);
  };
  run.cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return run;
};
export const nextFrame = () => new Promise(r => setTimeout(r, 0));

// ---- formatting (true minus sign, thin grouping)
const MINUS = '−';
const ok = x => x != null && Number.isFinite(x);
export const fmt = {
  pct: (x, d = 0) => ok(x) ? `${(100 * x).toFixed(d)}%`.replace('-', MINUS) : 'n/a',
  pct1: x => fmt.pct(x, 1),
  num: (x, d = 2) => ok(x) ? x.toFixed(d).replace('-', MINUS) : 'n/a',
  int: x => ok(x) ? Math.round(x).toLocaleString('en-US') : 'n/a',
  signed: (x, d = 2) => ok(x) ? (x >= 0 ? '+' : MINUS) + Math.abs(x).toFixed(d) : 'n/a',
  pts: (x, d = 1) => ok(x) ? (x >= 0 ? '+' : MINUS) + Math.abs(100 * x).toFixed(d) + ' points' : 'n/a',
  range: (lo, hi, d = 2) => `${fmt.num(lo, d)} to ${fmt.num(hi, d)}`,
  prange: (lo, hi, d = 0) => `${fmt.pct(lo, d)} to ${fmt.pct(hi, d)}`,
  months: x => ok(x) ? `${x.toFixed(0)} months` : 'n/a',
  p: x => !ok(x) ? 'n/a' : x < 0.001 ? 'p < 0.001' : `p = ${x.toFixed(x < 0.01 ? 3 : 2)}`,
};

// ---- tooltip (single shared element; text only, never markup)
let tipEl;
const tip = () => (tipEl ||= document.getElementById('tip'));
export function showTip(title, rows, x, y) {
  const el = tip();
  if (!el) return;
  clear(el);
  if (title) el.append(h('div', { class: 'tip-title', text: title }));
  for (const r of rows) {
    el.append(h('div', { class: 'tip-row' },
      r.color ? h('span', { class: 'tip-key', style: { background: r.color } }) : null,
      h('span', { class: 'tip-val', text: r.value }),
      r.name ? h('span', { class: 'tip-name', text: r.name }) : null));
  }

  el.hidden = false;
  const width = el.offsetWidth;
  const height = el.offsetHeight;
  const pad = 12;
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
  let left = x + 14;
  let top = y + 14;

  if (left + width + pad > viewportWidth) left = x - width - 14;
  if (top + height + pad > viewportHeight) top = y - height - 14;

  const maxLeft = Math.max(pad, viewportWidth - width - pad);
  const maxTop = Math.max(pad, viewportHeight - height - pad);
  left = Math.max(pad, Math.min(maxLeft, left));
  top = Math.max(pad, Math.min(maxTop, top));

  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}
export const hideTip = () => { const el = tip(); if (el) el.hidden = true; };

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('scroll', hideTip, { capture: true, passive: true });
  window.addEventListener('resize', hideTip, { passive: true });
  window.addEventListener('orientationchange', hideTip, { passive: true });
  window.addEventListener('keydown', event => { if (event.key === 'Escape') hideTip(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) hideTip(); });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('scroll', hideTip, { passive: true });
    window.visualViewport.addEventListener('resize', hideTip, { passive: true });
  }
}

export function download(name, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Typographic tidy for strings produced by the analysis code: ranges read "a to b", negatives use a true minus.
export const tidy = s => String(s).replace(/(\d)-(\d)/g, '$1 to $2').replace(/(^|[\s(])-(?=\d)/g, '$1\u2212').replace(/I-squared/g, 'I\u00B2');

export const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage can be unavailable */ } },
};
