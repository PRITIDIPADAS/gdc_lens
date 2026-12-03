import './style.css';
import { h, svg, clear, store, disposePage, registerPageCleanup } from './lib/dom.js';
import { TRY, TOOLS, tryCard } from './lib/features.js';

const ROUTES = {
  overview: { label: 'Overview', title: 'Research overview', load: () => import('./pages/overview.js') },
  predict: { label: 'Predict', title: 'Prognosis check', load: () => import('./pages/predict.js') },
  evidence: { label: 'Evidence', title: 'Evidence', load: () => import('./pages/evidence.js') },
  labels: { label: 'Label audit', title: 'Label audit', load: () => import('./pages/labels.js') },
  hospital: { label: 'Hospital', title: 'Hospital check', load: () => import('./pages/hospital.js') },
  fairness: { label: 'Fairness', title: 'External AI fairness audit', load: () => import('./pages/fairness.js') },
  live: { label: 'Live GDC', title: 'Live GDC', load: () => import('./pages/live.js') },
  research: { label: 'Research', title: 'Research and report studio', load: () => import('./pages/research.js') },
  methods: { label: 'Methods', title: 'Methods and evidence', load: () => import('./pages/methods.js') },
};
const NAV_ROUTES = ['overview', 'predict', 'evidence', 'labels', 'hospital', 'fairness', 'research', 'live', 'methods'];
const DEFAULT = 'overview';
const NAME = 'GDC Lens';

const lens = () => svg('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true' },
  svg('defs', {}, svg('linearGradient', { id: 'lensg', x1: 0, x2: 1, y1: 0, y2: 1 },
    svg('stop', { offset: 0, style: 'stop-color: var(--brand-a)' }), svg('stop', { offset: 1, style: 'stop-color: var(--brand-b)' }))),
  svg('circle', { cx: 28, cy: 28, r: 17, fill: 'none', stroke: 'url(#lensg)', 'stroke-width': 7 }),
  svg('path', { d: 'M41 41l15 15', stroke: 'url(#lensg)', 'stroke-width': 7, 'stroke-linecap': 'round' }));

const sun = () => svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'aria-hidden': 'true' },
  svg('circle', { cx: 12, cy: 12, r: 4 }), svg('path', { d: 'M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4' }));
const moon = () => svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d: 'M20 14.5A8.5 8.5 0 1 1 9.5 4 6.7 6.7 0 0 0 20 14.5Z' }));

const isDark = () => {
  const t = document.documentElement.getAttribute('data-theme');
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

// Every feature in one place. Built when opened, so the page never carries a hidden copy of its own text.
function openLauncher() {
  document.querySelector('dialog.launcher')?.remove();
  const dialog = h('dialog', { class: 'launcher', 'aria-labelledby': 'launcher-title' });
  const follow = event => {
    const same = event.currentTarget.getAttribute('href') === location.hash;
    dialog.close();
    if (same) { event.preventDefault(); void show(); }
  };
  dialog.append(h('div', { class: 'launcher-in' },
    h('div', { class: 'launcher-head' }, h('h2', { id: 'launcher-title', text: 'Everything in GDC Lens' }),
      h('button', { class: 'btn', type: 'button', text: 'Close', onclick: () => dialog.close() })),
    h('h3', { text: 'Try it now, no data needed' }),
    h('div', { class: 'launcher-grid' }, TRY.map(item => tryCard(item, follow))),
    h('h3', { text: 'All sections' }),
    h('div', { class: 'launcher-grid' }, TOOLS.map(item => tryCard(item, follow))),
    h('p', { class: 'small muted' }, h('a', { href: 'https://github.com/PRITIDIPADAS/gdc_lens', target: '_blank', rel: 'noopener', text: 'Source code on GitHub' }))));
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  document.body.append(dialog);
  dialog.showModal();
}

function buildChrome() {
  const top = document.getElementById('top');
  const themeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Switch colour theme' });
  const installBtn = h('button', { class: 'btn quiet install-btn', type: 'button', text: 'Install app', hidden: true });
  const connection = h('span', { class: 'connection-state', role: 'status', 'aria-live': 'polite' });
  const updateConnection = () => {
    const online = navigator.onLine;
    clear(connection);
    connection.append(h('span', { class: 'connection-dot' + (online ? '' : ' is-offline'), 'aria-hidden': 'true' }),
      online ? 'Online' : 'Offline mode');
    connection.title = online ? 'The browser reports network connectivity.' : 'Previously opened app pages and data may be available offline.';
  };
  updateConnection();
  addEventListener('online', updateConnection);
  addEventListener('offline', updateConnection);
  let installPrompt = null;
  addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    installBtn.hidden = false;
  });
  installBtn.addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => null);
    installPrompt = null;
    installBtn.hidden = true;
  });
  addEventListener('appinstalled', () => { installPrompt = null; installBtn.hidden = true; });
  const setIcon = () => {
    clear(themeBtn);
    themeBtn.append(isDark() ? sun() : moon());
    themeBtn.setAttribute('aria-label', isDark() ? 'Switch to light theme' : 'Switch to dark theme');
    themeBtn.setAttribute('aria-pressed', String(isDark()));
  };
  themeBtn.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    store.set('gdclens-theme', next);
    setIcon();
  });
  setIcon();
  const nav = h('nav', { class: 'nav', 'aria-label': 'Sections' },
    NAV_ROUTES.map(k => h('a', { href: `#/${k}`, 'data-route': k, title: ROUTES[k].title, text: ROUTES[k].label })));
  top.append(
    h('div', { class: 'top-in' },
      h('a', { class: 'brand', href: `#/${DEFAULT}` },
        lens(),
        h('span', { class: 'brand-copy' },
          h('span', { class: 'brand-word', text: NAME }),
          h('span', { class: 'brand-descriptor', text: 'Cohort transportability research' }))),
      h('div', { class: 'tools' },
        h('button', { class: 'btn primary features-btn', type: 'button', 'aria-haspopup': 'dialog', text: '✦ Features', onclick: openLauncher }),
        h('a', { class: 'btn source-link', href: 'https://github.com/PRITIDIPADAS/gdc_lens', target: '_blank', rel: 'noopener', text: 'Source code' }),
        installBtn, connection, themeBtn)),
    h('div', { class: 'nav-band' }, h('div', { class: 'nav-in' }, nav)));
  document.getElementById('foot').append(h('div', { class: 'foot-in' },
    h('p', {}, h('b', { text: 'Research use only. ' }), 'GDC Lens is not a medical device and does not provide individual-care recommendations.'),
    h('p', {}, 'The cohort analysis uses TCGA-BRCA through the NCI Genomic Data Commons and five METABRIC cohorts through cBioPortal. Uploaded CSV files are processed in this browser. The Live GDC page makes requests for public records.'),
    h('p', {}, 'Code, analysis plan, deviations and results: ', h('a', { href: 'https://github.com/PRITIDIPADAS/gdc_lens', target: '_blank', rel: 'noopener', text: 'GDC Lens on GitHub' }), '. MIT licence.')));
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query] = raw.split('?');
  const name = ROUTES[path] ? path : DEFAULT;
  return { name, params: new URLSearchParams(query || '') };
}


function installPageIndex(root) {
  if (root.querySelector('.research-quick-access') || root.querySelector('.page-index')) return;
  let observer = null;
  let nav = null;
  let lastSignature = '';
  const refresh = () => {
    const sections = [...root.querySelectorAll('section.section[id]')]
      .map(section => ({ id: section.id, title: section.querySelector('.section-head h2')?.textContent?.trim() || '' }))
      .filter(item => item.title);
    const pageHead = root.querySelector('.page-head');
    if (!pageHead || sections.length < 4) {
      nav?.remove();
      nav = null;
      lastSignature = '';
      return;
    }
    const signature = sections.map(item => item.id + '\u0000' + item.title).join('\u0001');
    if (!nav) {
      nav = h('nav', { class: 'page-index', 'aria-label': 'On this page' });
      pageHead.after(nav);
    }
    if (signature !== lastSignature) {
      lastSignature = signature;
      nav.replaceChildren(
        h('span', { class: 'page-index-label', text: 'On this page' }),
        ...sections.map(({ id, title }) => h('button', {
          type: 'button',
          text: title,
          onclick: () => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'auto' }),
        })),
      );
    }
  };
  refresh();
  if (typeof MutationObserver !== 'function') return;
  observer = new MutationObserver(refresh);
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  registerPageCleanup(() => observer?.disconnect(), root);
}

let token = 0;
let activeStage = null;

async function show() {
  const my = ++token;
  if (activeStage) {
    disposePage(activeStage);
    activeStage = null;
  }

  const { name, params } = parseHash();
  const main = document.getElementById('main');
  document.querySelectorAll('.nav a').forEach(a => (a.dataset.route === name ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  document.title = `${ROUTES[name].title} | ${NAME}`;
  main.setAttribute('aria-busy', 'true');
  clear(main);
  main.append(h('div', { class: 'wrap' }, h('p', { class: 'muted', style: { padding: '40px 0' }, role: 'status', text: 'Loading' })));

  // Render in isolation; only the most recently selected route may be mounted.
  const stage = document.createElement('div');
  stage.className = 'page-stage';

  try {
    const mod = await ROUTES[name].load();
    if (my !== token) return;

    const mounted = [];
    const ctx = {
      params,
      // Runs once the page is in the document: used by the one-tap example links.
      onMounted(fn) { mounted.push(fn); },
      setParams(obj) {
        const q = new URLSearchParams(obj);
        history.replaceState(null, '', `#/${name}?${q}`);
      },
    };

    await mod.render(stage, ctx);
    if (my === token) installPageIndex(stage);
    if (my !== token) {
      disposePage(stage);
      return;
    }

    clear(main);
    main.append(stage);
    activeStage = stage;
    main.removeAttribute('aria-busy');
    window.scrollTo(0, 0);
    for (const fn of mounted) Promise.resolve().then(fn).catch(error => console.error('GDC Lens example failed:', error));
  } catch (err) {
    disposePage(stage);
    if (my !== token) return;
    clear(main);
    main.removeAttribute('aria-busy');
    const detail = String(err && err.message || err || 'Unknown loading error');
    const retry = h('button', { class: 'btn primary', type: 'button', text: 'Retry this section', onclick: () => { void show(); } });
    main.append(h('div', { class: 'wrap' },
      h('section', { class: 'section', role: 'alert', 'aria-live': 'assertive' },
        h('div', { class: 'section-head' },
          h('h1', { text: 'This section did not finish loading' }),
          h('p', { text: 'The rest of GDC Lens is still available. Retry this section, or open another section from the navigation above.' })),
        h('div', { class: 'note warn' }, h('p', { text: detail })),
        h('div', { class: 'row' }, retry))));
    console.error('GDC Lens section load failed:', err);
  }
}

function registerOfflineSupport() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  const scriptUrl = new URL('../service-worker.js', import.meta.url);
  const scopeUrl = new URL('../', import.meta.url);
  navigator.serviceWorker.register(scriptUrl, { scope: scopeUrl.pathname, updateViaCache: 'none' })
    .catch(error => console.info('Offline app support is unavailable in this browser context.', error));
}

buildChrome();
registerOfflineSupport();
addEventListener('hashchange', show);
show();
