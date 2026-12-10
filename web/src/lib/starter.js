// "No file? Tap one of these." Ready-made examples, the raw rows behind them, and a paste box.
import { h, clear, download } from './dom.js';
import { icon } from './features.js';

export function starter({ id, title = 'No data of your own? Tap an example.', lede, options = [], raw = null, rawName = 'gdc_lens_example.csv', onPaste = null }) {
  const cards = options.map(o => h('button', { class: 'try-card', type: 'button', onclick: () => o.onTap() },
    h('span', { class: 'try-icon' }, icon(o.icon || 'spark')),
    h('span', { class: 'try-title', text: o.title }),
    h('span', { class: 'try-text', text: o.text }),
    h('span', { class: 'try-go', text: (o.go || 'Tap to try') + ' →' })));

  let rawBox = null;
  if (raw) {
    const body = h('div', {});
    let loaded = false;
    rawBox = h('details', { class: 'adv', ontoggle: async () => {
      if (!rawBox.open || loaded) return;
      loaded = true;
      try {
        const text = await raw();
        const lines = text.trim().split(/\r?\n/);
        const copy = h('button', { class: 'btn quiet', type: 'button', text: 'Copy all rows', onclick: async () => {
          try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select the text above to copy'; }
        } });
        clear(body).append(
          h('p', { class: 'small ink2', text: `First ${Math.min(12, lines.length - 1)} of ${(lines.length - 1).toLocaleString('en-US')} synthetic rows. No real patient is included.` }),
          h('pre', { class: 'raw', tabindex: 0, 'aria-label': 'Raw example rows' }, h('code', { text: lines.slice(0, 13).join('\n') })),
          h('div', { class: 'row' }, copy, h('button', { class: 'btn', type: 'button', text: 'Download this CSV', onclick: () => download(rawName, text, 'text/csv;charset=utf-8') })));
      } catch (error) { loaded = false; clear(body).append(h('p', { class: 'err', text: 'The example could not be loaded: ' + error.message })); }
    } }, h('summary', { text: 'See the raw example data' }), body);
  }

  let pasteBox = null;
  if (onPaste) {
    const area = h('textarea', { 'aria-label': 'Paste CSV rows, header first', placeholder: 'Paste rows here, with the column names on the first line', spellcheck: 'false' });
    const status = h('p', { class: 'small ink2', role: 'status' });
    pasteBox = h('details', { class: 'adv' }, h('summary', { text: 'Or paste rows instead of a file' }),
      h('div', {}, area, h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', text: 'Use pasted rows', onclick: () => {
        const text = area.value.trim();
        if (text.split(/\r?\n/).length < 2) { status.textContent = 'Paste a header line and at least one row.'; return; }
        status.textContent = '';
        onPaste(text);
      } })), status));
  }

  return h('div', { class: 'starter', id },
    h('div', { class: 'starter-head' }, h('h2', { text: title }), lede ? h('p', { class: 'small ink2', text: lede }) : null),
    cards.length ? h('div', { class: 'try-grid' }, cards) : null, rawBox, pasteBox);
}

export const reveal = el => el?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
