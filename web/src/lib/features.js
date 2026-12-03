// One list of everything the site can do, shared by the overview cards and the "All features" menu.
import { h, svg } from './dom.js';

const PATHS = {
  people: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2.5 21v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M16 3.5a4 4 0 0 1 0 7.2M18.5 14.5a5 5 0 0 1 3 4.5v2',
  hospital: 'M4 21V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v15M2 21h20M12 8v6M9 11h6M10 21v-3h4v3',
  scales: 'M12 3v18M7 21h10M5 7h14M5 7l-3 6a3.2 3.2 0 0 0 6 0L5 7ZM19 7l-3 6a3.2 3.2 0 0 0 6 0l-3-6Z',
  flask: 'M9 3h6M10 3v6l-5.6 9.3A1.8 1.8 0 0 0 6 21h12a1.8 1.8 0 0 0 1.6-2.7L14 9V3M7.5 15h9',
  tag: 'M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9ZM7.5 7.5h.01',
  pulse: 'M2 12h4l3-8 5 16 3-8h5',
  chart: 'M3 3v18h18M7 16v-5M12 16V7M17 16v-8',
  book: 'M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2V5ZM4 20a2 2 0 0 0 2 2h14',
  spark: 'M12 3l2 6.2L20 12l-6 2.8L12 21l-2-6.2L4 12l6-2.8L12 3Z',
};
export const icon = name => svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
  svg('path', { d: PATHS[name] || PATHS.spark }));

// Every one of these works with no file of your own.
export const TRY = [
  { href: '#/predict?compare=1', icon: 'people', title: 'Compare two patients', text: 'Two ready-made profiles, side by side with their risk.', go: 'Tap to compare' },
  { href: '#/hospital?demo=1', icon: 'hospital', title: 'Check a sample hospital', text: '1,500 synthetic patients, calibration, correction and report.', go: 'Tap to run' },
  { href: '#/fairness?demo=run', icon: 'scales', title: 'Audit a model for fairness', text: 'Subgroups, calibration, conformal sets and distribution shift.', go: 'Tap to run the audit' },
  { href: '#/research?demo=all', icon: 'flask', title: 'Run the whole research lab', text: 'All five analyses and the report, on synthetic data.', go: 'Tap to run all five' },
  { href: '#/labels?run=1', icon: 'tag', title: 'Watch a shortcut fail', text: 'Simulate 200 cohorts and see censored patients mislead.', go: 'Tap to simulate' },
  { href: '#/live', icon: 'pulse', title: 'Check public GDC records', text: 'Re-run the headline checks on TCGA-BRCA.', go: 'Tap to fetch' },
];

export const TOOLS = [
  { route: 'overview', icon: 'spark', title: 'Overview', text: 'The central finding on one page.' },
  { route: 'predict', icon: 'people', title: 'Predict', text: 'Risk at 3, 5 and 10 years with the evidence behind it.' },
  { route: 'evidence', icon: 'chart', title: 'Evidence', text: 'Six held-out cohorts, hypotheses and decision curves.' },
  { route: 'labels', icon: 'tag', title: 'Label audit', text: 'What censoring does to yes or no labels.' },
  { route: 'hospital', icon: 'hospital', title: 'Hospital', text: 'Test the model on a centre’s own patients.' },
  { route: 'fairness', icon: 'scales', title: 'Fairness', text: 'Audit another model across patient groups.' },
  { route: 'research', icon: 'flask', title: 'Research', text: 'Competing risks, Cox, conformal bounds and exports.' },
  { route: 'live', icon: 'pulse', title: 'Live GDC', text: 'Current public records against the snapshot.' },
  { route: 'methods', icon: 'book', title: 'Methods', text: 'Model, measures, audit and references.' },
];

export const tryCard = (item, onclick = null) => h('a', { class: 'try-card', href: item.href || '#/' + item.route, onclick },
  h('span', { class: 'try-icon' }, icon(item.icon)),
  h('span', { class: 'try-title', text: item.title }),
  h('span', { class: 'try-text', text: item.text }),
  item.go ? h('span', { class: 'try-go', text: item.go + ' →' }) : null);
