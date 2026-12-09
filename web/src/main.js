import './style.css';
import { h, svg, clear, store, disposePage } from './lib/dom.js';

const ROUTES = {
  predict: { label: 'Predict', title: 'Prognosis check', load: () => import('./pages/predict.js') },
  evidence: { label: 'Evidence', title: 'Evidence', load: () => import('./pages/evidence.js') },
  labels: { label: 'Label audit', title: 'Label audit', load: () => import('./pages/labels.js') },
  hospital: { label: 'Hospital', title: 'Hospital check', load: () => import('./pages/hospital.js') },
  fairness: { label: 'Fairness', title: 'External AI fairness audit', load: () => import('./pages/fairness.js') },
  live: { label: 'Live GDC', title: 'Live GDC', load: () => import('./pages/live.js') },
  methods: { label: 'Methods', title: 'Methods and evidence', load: () => import('./pages/methods.js') },
};
const DEFAULT = 'predict';
const NAME = 'GDC Lens';

const lens = () => svg('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true' },
  svg('defs', {}, svg('linearGradient', { id: 'lensg', x1: 0, x2: 1, y1: 0, y2: 1 }, svg('stop', { offset: 0, 'stop-color': 'var(--brand-a)' }), svg('stop', { offset: 1, 'stop-color': 'var(--brand-b)' }))),
  svg('circle', { cx: 28, cy: 28, r: 17, fill: 'none', stroke: 'url(#lensg)', 'stroke-width': 7 }),
  svg('path', { d: 'M41 41l15 15', stroke: 'url(#lensg)', 'stroke-width': 7, 'stroke-linecap': 'round' }));

const sun = () => svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'aria-hidden': 'true' },
  svg('circle', { cx: 12, cy: 12, r: 4 }), svg('path', { d: 'M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4' }));
const moon = () => svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d: 'M20 14.5A8.5 8.5 0 1 1 9.5 4 6.7 6.7 0 0 0 20 14.5Z' }));

const isDark = () => {
  const t = document.documentElement.getAttribute('data-theme');
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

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
  const setIcon = () => { clear(themeBtn); themeBtn.append(isDark() ? sun() : moon()); };
  themeBtn.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    store.set('gdclens-theme', next);
    setIcon();
  });
  setIcon();
  const nav = h('nav', { class: 'nav', 'aria-label': 'Sections' },
    Object.entries(ROUTES).map(([k, r]) => h('a', { href: `#/${k}`, 'data-route': k, text: r.label })));
  top.append(h('div', { class: 'top-in' },
    h('a', { class: 'brand', href: `#/${DEFAULT}`, 'aria-label': `${NAME}, home` }, lens(), h('span', { class: 'brand-word', text: NAME })),
    nav, h('div', { class: 'tools' },
      h('a', { class: 'btn quiet', href: 'https://github.com/PRITIDIPADAS/gdc_lens', target: '_blank', rel: 'noopener', text: 'Code' }),
      installBtn, connection, themeBtn)));
  document.getElementById('foot').append(h('div', { class: 'foot-in' },
    h('p', {}, 'Research workspace for model exploration and validation. GDC Lens is not a medical device and does not provide individual-care recommendations.'),
    h('p', {}, 'Data: NCI Genomic Data Commons (TCGA-BRCA, release 46) and METABRIC through cBioPortal. Everything on these pages runs in your browser; nothing you enter is sent anywhere, except the Live GDC page, which reads public cases from the GDC.'),
    h('p', {}, 'The application shell and previously opened analysis pages can be available offline after one successful online visit. Live GDC refresh requires a connection; uploaded CSV files stay in this browser and are not part of the app cache.'),
    h('p', {}, 'External model subgroup auditing is also performed locally in the browser; supplied predictions are not uploaded.'),
    h('p', {}, 'Code, analysis plan and deviations: ', h('a', { href: 'https://github.com/PRITIDIPADAS/gdc_lens', target: '_blank', rel: 'noopener', text: 'github.com/PRITIDIPADAS/gdc_lens' }), '. MIT licence. Fonts: Inter, Fraunces and JetBrains Mono (SIL Open Font License).')));
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query] = raw.split('?');
  const name = ROUTES[path] ? path : DEFAULT;
  return { name, params: new URLSearchParams(query || '') };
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

    const ctx = {
      params,
      setParams(obj) {
        const q = new URLSearchParams(obj);
        history.replaceState(null, '', `#/${name}?${q}`);
      },
    };

    await mod.render(stage, ctx);
    if (my !== token) {
      disposePage(stage);
      return;
    }

    clear(main);
    main.append(stage);
    activeStage = stage;
    main.removeAttribute('aria-busy');
    window.scrollTo(0, 0);
  } catch (err) {
    disposePage(stage);
    if (my !== token) return;
    clear(main);
    main.removeAttribute('aria-busy');
    main.append(h('div', { class: 'wrap' }, h('div', { class: 'note warn', style: { margin: '40px 0' }, role: 'alert' },
      h('p', { text: 'This page could not be loaded.' }), h('p', { class: 'small', text: String(err && err.message || err) }))));
    console.error(err);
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
