import { h, svg, clear, fmt, debounce, download } from '../lib/dom.js';
import { loadModel, loadGrid, loadResults } from '../lib/data.js';
import { figure, xy, SERIES } from '../lib/charts.js';
import { seg, table, note, light } from '../lib/ui.js';
import { recordPortfolioResult } from '../lib/portfolio.js';
import { createRunManifest } from '../lib/manifest.js';
import { gridIndex, rint, clamp, AGE_MIN, AGE_MAX, profileContributions, oneVariableComparisons } from '../lib/model.js';

const DEFAULTS = { age: 58, T: 2, N: 0, ER: 'pos', PR: 'pos', HER2: 'neg', kappa: 1 };
const PRESETS = [
  { name: 'Small, node-negative, hormone-receptor positive', p: { age: 58, T: 1, N: 0, ER: 'pos', PR: 'pos', HER2: 'neg' } },
  { name: 'Node-positive, triple negative', p: { age: 44, T: 2, N: 1, ER: 'neg', PR: 'neg', HER2: 'neg' } },
  { name: 'Older, larger tumour, receptors unknown', p: { age: 74, T: 3, N: 2, ER: 'unk', PR: 'unk', HER2: 'unk' } },
  { name: 'Younger, HER2 positive', p: { age: 39, T: 2, N: 1, ER: 'neg', PR: 'neg', HER2: 'pos' } },
  { name: 'Small tumour at age 68', p: { age: 68, T: 1, N: 0, ER: 'pos', PR: 'neg', HER2: 'neg' } },
];
const LEVELS = ['pos', 'neg', 'unk'];
const LEVEL_LABEL = { pos: 'Positive', neg: 'Negative', unk: 'Unknown' };
const COMP = ['support', 'stability', 'precision', 'local', 'rules'];

function readParams(q) {
  const num = (k, lo, hi, d) => { const v = Number(q.get(k)); return q.has(k) && Number.isFinite(v) ? clamp(v, lo, hi) : d; };
  const lvl = (k, d) => (LEVELS.includes(q.get(k)) ? q.get(k) : d);
  return { age: Math.round(num('age', AGE_MIN, AGE_MAX, DEFAULTS.age)), T: Math.round(num('T', 1, 3, DEFAULTS.T)), N: Math.round(num('N', 0, 3, DEFAULTS.N)),
    ER: lvl('ER', DEFAULTS.ER), PR: lvl('PR', DEFAULTS.PR), HER2: lvl('HER2', DEFAULTS.HER2), kappa: num('kappa', 0.2, 3, 1) };
}

// ---------- people icon array ----------
const PERSON = 'M5 3.6a2.6 2.6 0 1 1 0 5.2 2.6 2.6 0 0 1 0-5.2ZM1.6 18.4v-5.2c0-2.4 1.5-3.9 3.4-3.9s3.4 1.5 3.4 3.9v5.2c0 .5-.4.8-.8.8H2.4c-.4 0-.8-.3-.8-.8Z';
function peopleArray(est, lo, hi) {
  const cell = 24, cols = 10, w = cols * cell, hgt = cols * cell + 2;
  const a = Math.floor(100 * lo + 1e-9), b = Math.round(100 * est), c = Math.ceil(100 * hi - 1e-9);
  const s = svg('svg', { class: 'people', viewBox: `0 0 ${w} ${hgt}`, role: 'img',
    'aria-label': `${b} of 100 patient icons represent the estimated event proportion, with a 95% refit range of ${a} to ${c}` });
  for (let i = 0; i < 100; i++) {
    const r = Math.floor(i / cols), col = i % cols;
    // fill from the bottom-left so the array reads like a rising tally
    const idx = (cols - 1 - r) * cols + col;
    const cls = idx < a ? 'on' : idx < b ? 'mid' : idx < c ? 'ring' : 'off';
    s.append(svg('path', { d: PERSON, class: cls, transform: `translate(${col * cell + 4},${r * cell + 1}) scale(1.0)` }));
  }
  return s;
}

// ---------- passport ----------
function decodeLights(code) { return COMP.map((_, k) => 'GAR'[Math.floor(code / 3 ** k) % 3]); }

function buildPassport(model, grid, res, p) {
  const i = gridIndex(p);
  const L = decodeLights(grid.lights[i]);
  const verdict = grid.verdict_labels[grid.verdict[i]];
  const th = res.thresholds;
  const lpRef = model.lp(model.reference);
  const hr = Math.exp(model.lp(p) - lpRef);
  const info = {
    support: { name: 'Similar patients', val: [h('b', { text: fmt.int(grid.support[i]) }), ' training patients share these categories and an age within 5 years. ', h('span', { class: 'muted', text: `Reference range: at least ${th.support[0]} similar patients; lower boundary: fewer than ${th.support[1]}.` })] },
    stability: { name: 'Stability across sites', val: [h('b', { text: fmt.num(grid.stability[i], 2) }), ' standard deviation of the log hazard ratio when each site is left out in turn. ', h('span', { class: 'muted', text: `Reference range: ${th.stability[0]} or lower; upper boundary: above ${th.stability[1]}.` })] },
    precision: { name: 'Precision', val: [h('b', { text: `${fmt.pct(grid.lo36[i])} to ${fmt.pct(grid.hi36[i])}` }), ` is the 95% range of the 3-year risk across bootstrap refits (width ${fmt.num(100 * (grid.hi36[i] - grid.lo36[i]), 0)} points). `, h('span', { class: 'muted', text: `Reference range: width up to ${100 * th.precision[0]} points; upper boundary: ${100 * th.precision[1]} points.` })] },
    local: { name: 'Held-out check', val: grid.local_n[i] >= 20
      ? ['Among ', h('b', { text: fmt.int(grid.local_n[i]) }), ' similar patients at sites the model had not seen, it predicted ', h('b', { text: fmt.pct(grid.local_pred[i], 1) }), ' and ', h('b', { text: fmt.pct(grid.local_obs[i], 1) }), ' died within 3 years.']
      : ['The held-out-site comparison includes ', h('b', { text: fmt.int(grid.local_n[i]) }), ' similar patients; the local calibration estimate is not calculated for this group.'] },
    rules: { name: 'Clinical rules', val: grid.rules_pass[i] ? ['Risk rises with pT and pN, never falls over time or with age after 45, and stays within a 50-fold hazard ratio of a reference profile (', h('b', { text: `${fmt.num(hr, hr < 10 ? 1 : 0)}-fold` }), ' here).']
      : ['The hazard ratio against the reference profile is ', h('b', { text: `${fmt.num(hr, 0)}-fold` }), ', outside the pre-specified 1/50 to 50 reference range.'] },
  };
  return { L, verdict, info, i };
}

function contributionPanel(model, profile) {
  const result = profileContributions(model, profile);
  return h('div', { class: 'impact-panel stack', id: 'predict-feature-contributions' },
    h('div', { class: 'row', style: { alignItems: 'baseline', justifyContent: 'space-between' } },
      h('h3', { text: 'What drives this model score?' }),
      h('span', { class: 'evidence-pill', text: 'Exact model decomposition' })),
    h('p', { class: 'small ink2', text: `Combined relative hazard: ${fmt.num(result.combinedRelativeHazard, 2)}× the model reference profile. Each bar shows one input's contribution on the fitted log-hazard scale.` }),
    h('div', { class: 'impact-list' }, result.parts.map(part =>
      h('div', { class: 'impact-row' },
        h('div', { class: 'impact-heading' },
          h('b', { text: part.label }),
          h('span', { class: 'num', text: fmt.num(part.relativeHazard, 2) + '×' })),
        h('div', { class: 'impact-track' },
          h('span', { class: 'impact-fill ' + (part.logHazard >= 0 ? 'impact-up' : 'impact-down'),
            style: { width: Math.max(1, 100 * Math.abs(part.logHazard) / result.maxAbs) + '%' } })),
        h('div', { class: 'impact-caption' },
          h('span', { text: part.direction === 'matches' ? 'At reference level' : part.direction + ' modelled hazard' }),
          h('span', { class: 'num', text: (part.logHazard > 0 ? '+' : '') + fmt.num(part.logHazard, 3) + ' log-HR' })),
      ))),
    h('p', { class: 'small muted', text: 'This is an exact decomposition of the fitted model, not a causal effect or a treatment recommendation.' }),
  );
}

// ---------- unknown receptors ----------
function dumbbell(a, b, max, w = 260) {
  const x0 = 6, x1 = w - 6, sx = v => x0 + (v / max) * (x1 - x0);
  return svg('svg', { viewBox: `0 0 ${w} 26`, width: '100%', height: 26, role: 'img', 'aria-label': `${fmt.pct(a.v, 1)} if positive, ${fmt.pct(b.v, 1)} if negative` },
    svg('line', { x1: x0, x2: x1, y1: 13, y2: 13, style: { stroke: 'var(--rule-2)' }, 'stroke-width': 1 }),
    svg('line', { x1: sx(a.v), x2: sx(b.v), y1: 13, y2: 13, style: { stroke: 'var(--ink-2)' }, 'stroke-width': 2 }),
    svg('circle', { cx: sx(a.v), cy: 13, r: 5, style: { fill: 'var(--s2)', stroke: 'var(--surface)' }, 'stroke-width': 2 }),
    svg('circle', { cx: sx(b.v), cy: 13, r: 5, style: { fill: 'var(--s1)', stroke: 'var(--surface)' }, 'stroke-width': 2 }));
}

export async function render(root, ctx) {
  const [model, grid, res] = await Promise.all([loadModel(), loadGrid(), loadResults()]);
  let state = readParams(ctx.params);
  let compareA = null, compareB = null;

  // ----- composer
  const ageNum = h('input', { type: 'number', min: AGE_MIN, max: AGE_MAX, step: 1, value: state.age, id: 'age-num', 'aria-label': 'Age in years' });
  const ageRange = h('input', { type: 'range', min: AGE_MIN, max: AGE_MAX, step: 1, value: state.age, 'aria-label': 'Age slider' });
  const kappaNum = h('input', { type: 'number', min: 0.2, max: 3, step: 0.05, value: state.kappa, 'aria-label': 'Local calibration factor' });
  const segs = {};
  const mkSeg = (key, label, options) => (segs[key] = seg({ label, options, value: state[key], onChange: v => set({ [key]: v }) }));
  const recSeg = k => mkSeg(k, k === 'HER2' ? 'HER2 status' : `${k} status`, LEVELS.map(v => ({ value: v, label: LEVEL_LABEL[v] })));

  const results = h('div', { class: 'stack', 'aria-live': 'polite' });
  const composer = h('aside', { class: 'composer', 'aria-label': 'Patient profile' },
    h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'age-num' }, 'Age at diagnosis', h('span', { class: 'hint', text: 'years' })),
      h('div', { class: 'num-row' }, ageNum, ageRange)),
    h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Tumour size (pT)'),
      mkSeg('T', 'Tumour size', [{ value: 1, label: 'T1', sub: '20 mm or less' }, { value: 2, label: 'T2', sub: '21 to 50' }, { value: 3, label: 'T3 or T4', sub: 'over 50' }])),
    h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Lymph nodes (pN)'),
      mkSeg('N', 'Lymph nodes', [{ value: 0, label: 'N0', sub: 'none' }, { value: 1, label: 'N1', sub: '1 to 3' }, { value: 2, label: 'N2', sub: '4 to 9' }, { value: 3, label: 'N3', sub: '10 or more' }])),
    h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Oestrogen receptor'), recSeg('ER')),
    h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Progesterone receptor'), recSeg('PR')),
    h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'HER2'), recSeg('HER2')),
    h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Examples'),
      h('div', { class: 'row' }, PRESETS.map(pr => h('button', { class: 'chip', type: 'button', text: pr.name, onclick: () => set(pr.p) })))),
    h('details', { class: 'adv' }, h('summary', { text: 'Calibrate to a hospital' }),
      h('div', {}, h('p', { class: 'small ink2', text: 'Multiplies the baseline hazard by one factor. 1.00 is the pooled model. The Hospital page estimates this factor from your own follow-up data.' }),
        h('label', { class: 'row small' }, 'Local factor', kappaNum))),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', text: 'Copy link', onclick: async e => {
      try { await navigator.clipboard.writeText(location.href); e.target.textContent = 'Link copied'; setTimeout(() => (e.target.textContent = 'Copy link'), 1600); } catch { e.target.textContent = 'Copy the address bar'; }
    } }), h('button', { class: 'btn quiet', type: 'button', text: 'Reset', onclick: () => set({ ...DEFAULTS }) })));

  const sync = () => {
    ageNum.value = state.age; ageRange.value = state.age; kappaNum.value = state.kappa;
    for (const [k, el] of Object.entries(segs)) {
      [...el.children].forEach(b => { const on = String(b.dataset.v) === String(state[k]); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
    }
  };
  const draw = () => { drawResults(); };
  const set = patch => { state = { ...state, ...patch }; sync(); ctx.setParams(state); draw(); };
  const debounced = debounce(draw, 40);
  ageRange.addEventListener('input', () => { state.age = +ageRange.value; ageNum.value = state.age; ctx.setParams(state); debounced(); });
  ageNum.addEventListener('input', () => { const v = +ageNum.value; if (Number.isFinite(v) && v >= AGE_MIN && v <= AGE_MAX) { state.age = Math.round(v); ageRange.value = state.age; ctx.setParams(state); debounced(); } });
  ageNum.addEventListener('change', () => set({ age: Math.round(clamp(+ageNum.value || DEFAULTS.age, AGE_MIN, AGE_MAX)) }));
  kappaNum.addEventListener('change', () => set({ kappa: clamp(+kappaNum.value || 1, 0.2, 3) }));

  // ----- results
  function drawResults() {
    const p = { ...state };
    const pp = buildPassport(model, grid, res, p);
    const k = state.kappa;
    const tr = r => 1 - Math.pow(1 - r, k);                      // risk with the baseline hazard scaled by kappa
    const r36 = model.risk(p, 36, k), r60 = model.risk(p, 60, k), r120 = model.risk(p, 120, k);
    const lo = tr(grid.lo36[pp.i]), hi = tr(grid.hi36[pp.i]);
    const within = pp.L.filter(x => x === 'G').length;
    const near = pp.L.filter(x => x === 'A').length;
    const outside = pp.L.filter(x => x === 'R').length;

    clear(results);

    const est = h('div', { class: 'estimate', id: 'predict-risk-estimate' },
      peopleArray(r36, lo, hi),
      h('div', {},
        h('div', { class: 'est-big' }, fmt.pct(r36, r36 < 0.1 ? 1 : 0).replace('%', ''), h('small', { text: '% within 3 years' })),
        h('p', { class: 'est-line', text: `Model-estimated probability of death from any cause within 3 years. The 95% bootstrap-refit range is ${fmt.pct(lo)} to ${fmt.pct(hi)}.` }),
        h('div', { class: 'est-list' },
          h('div', {}, h('b', { class: 'num', text: fmt.pct(r60) }), h('span', { class: 'small ink2', text: 'within 5 years' })),
          h('div', {}, h('b', { class: 'num', text: fmt.pct(r120) }), h('span', { class: 'small ink2', text: 'within 10 years' })),
        ),
        h('div', { class: 'legend', style: { marginTop: '14px' } },
          h('span', {}, h('i', { class: 'swatch', style: { background: 'var(--s1)' } }), 'Estimated event proportion'),
          h('span', {}, h('i', { class: 'swatch', style: { background: 'var(--s1)', opacity: 0.55 } }), '95% refit range'),
        ),
        k !== 1 ? h('p', { class: 'small ink2', style: { marginTop: '10px' }, text: `Local factor ${fmt.num(k, 2)} applied.` }) : null,
      ),
    );
    results.append(est);

    results.append(h('div', { class: 'evidence-summary stack', id: 'predict-profile-evidence' },
      h('div', { class: 'row', style: { justifyContent: 'space-between', alignItems: 'baseline' } },
        h('h2', { text: 'Profile evidence' }),
        h('span', { class: 'evidence-pill', text: within + ' of 5 criteria within range' })),
      h('div', { class: 'metric-grid' },
        h('div', { class: 'metric' }, h('span', { text: 'Within pre-specified range' }), h('b', { text: fmt.int(within) })),
        h('div', { class: 'metric' }, h('span', { text: 'Near a threshold' }), h('b', { text: fmt.int(near) })),
        h('div', { class: 'metric' }, h('span', { text: 'Outside a threshold' }), h('b', { text: fmt.int(outside) })),
      ),
      h('p', { class: 'small ink2', text: 'The profile indicators describe the amount and pattern of evidence represented in the six training cohorts. The model estimate is displayed alongside them for every profile.' }),
    ));


    results.append(h('div', { class: 'stack', id: 'predict-evidence-indicators' },
      h('h3', { text: 'Evidence indicators' }),
      h('div', { class: 'ledger', role: 'list' }, COMP.map((key, j) => {
        const tier = pp.L[j];
        const label = tier === 'G' ? 'Within range' : tier === 'A' ? 'Near boundary' : 'Outside range';
        const mark = light(tier);
        mark.setAttribute('aria-hidden', 'true');
        mark.removeAttribute('role');
        mark.removeAttribute('aria-label');
        return h('div', { class: 'ledger-row', role: 'listitem' },
          h('div', { class: 'ledger-name' }, mark, h('span', { text: pp.info[key].name })),
          h('div', { class: 'ledger-val' }, pp.info[key].val),
          h('span', { class: 'evidence-pill tier-' + tier, text: label }),
        );
      })),
      h('p', { class: 'small muted', text: `Criteria were set before cross-site evaluation. This profile was compared with the training evidence at age ${rint(p.age)}.` }),
    ));

    results.append(contributionPanel(model, p));
    const saveExplanation = h('button', { class: 'btn quiet', type: 'button', text: 'Add aggregate profile explanation to this tab report', onclick: () => {
      const detail = profileContributions(model, p);
      recordPortfolioResult({
        id: 'predictor-profile', route: 'predict', title: 'User-selected aggregate profile explanation',
        summary: { saved_by_explicit_user_action: true, patient_input_values_saved: false },
        metrics: {
          estimated_3_year_risk: r36, estimated_5_year_risk: r60, estimated_10_year_risk: r120,
          combined_relative_hazard: detail.combinedRelativeHazard,
          age_log_hazard_contribution: detail.parts.find(x => x.feature === 'age')?.logHazard,
          pT_log_hazard_contribution: detail.parts.find(x => x.feature === 'T')?.logHazard,
          pN_log_hazard_contribution: detail.parts.find(x => x.feature === 'N')?.logHazard,
          ER_log_hazard_contribution: detail.parts.find(x => x.feature === 'ER')?.logHazard,
          PR_log_hazard_contribution: detail.parts.find(x => x.feature === 'PR')?.logHazard,
          HER2_log_hazard_contribution: detail.parts.find(x => x.feature === 'HER2')?.logHazard,
        },
        evidence_type: 'user-initiated local model explanation; no profile input values are stored',
        run_manifest: createRunManifest({route:'predict',engine:'browser-local profile explanation',sourceKind:'user-initiated model explanation; input values excluded',modelIdentifier:'GDC Lens clinical Cox model ' + String(model.version || 'bundled'),configuration:{horizons_months:[36,60,120],profile_inputs_persisted:false}}),
        notes: ['This is a mathematical decomposition of the fitted model, not a causal explanation or treatment recommendation.'],
      });
      saveExplanation.textContent = 'Aggregate explanation added to this tab report';
      saveExplanation.disabled = true;
    } });
    results.append(h('div', { class: 'row' }, saveExplanation),
      h('p', { class: 'small muted', text: 'The profile explanation is included in the cross-page report only after you explicitly add it. Exact age, tumour, node and receptor inputs are not stored.' }));
    const profileName = profile => `Age ${profile.age} · pT${profile.T} · pN${profile.N} · ER ${LEVEL_LABEL[profile.ER]} · PR ${LEVEL_LABEL[profile.PR]} · HER2 ${LEVEL_LABEL[profile.HER2]}`;
    const profileRows = profile => {
      const relativeHazard = Math.exp(model.lp(profile) - model.lp(model.reference));
      return {
        description: profileName(profile),
        risk36: model.risk(profile, 36, profile.kappa ?? 1),
        risk60: model.risk(profile, 60, profile.kappa ?? 1),
        risk120: model.risk(profile, 120, profile.kappa ?? 1),
        relativeHazard,
      };
    };
    const comparisonActions = h('div', { class: 'row' },
      h('button', { class: 'btn quiet', type: 'button', text: 'Save current as profile A', onclick: () => { compareA = { ...state }; drawResults(); } }),
      h('button', { class: 'btn quiet', type: 'button', text: 'Save current as profile B', onclick: () => { compareB = { ...state }; drawResults(); } }),
      h('button', { class: 'btn', type: 'button', text: 'Download explanation sheet (CSV)', onclick: () => {
        const detail = profileContributions(model, p);
        const rows = [
          ['section','field','value'],
          ['profile','age_years',p.age],['profile','pT',p.T],['profile','pN',p.N],
          ['profile','ER',p.ER],['profile','PR',p.PR],['profile','HER2',p.HER2],
          ['model estimate','risk_36_months',r36],['model estimate','risk_60_months',r60],['model estimate','risk_120_months',r120],
          ['model estimate','local_calibration_factor',k],
          ['model summary','combined_relative_hazard',detail.combinedRelativeHazard],
          ...detail.parts.map(part=>['feature contribution',part.feature+'_log_hazard',part.logHazard]),
          ...detail.parts.map(part=>['feature contribution',part.feature+'_relative_hazard',part.relativeHazard]),
        ];
        const content = rows.map(row=>row.map(value=>'"'+String(value ?? '').replaceAll('"','""')+'"').join(',')).join(String.fromCharCode(10));
        download('gdc_lens_profile_explanation.csv',content,'text/csv;charset=utf-8');
      } }),
    );
    let comparisonResult = null;
    if (compareA && compareB) {
      const a = profileRows(compareA), b = profileRows(compareB);
      comparisonResult = table(
        ['Measure','Profile A','Profile B','B − A'],
        [
          ['3-year risk',fmt.pct(a.risk36,1),fmt.pct(b.risk36,1),fmt.pts(b.risk36-a.risk36,1)],
          ['5-year risk',fmt.pct(a.risk60,1),fmt.pct(b.risk60,1),fmt.pts(b.risk60-a.risk60,1)],
          ['10-year risk',fmt.pct(a.risk120,1),fmt.pct(b.risk120,1),fmt.pts(b.risk120-a.risk120,1)],
          ['Relative hazard vs model reference',fmt.num(a.relativeHazard,3)+'×',fmt.num(b.relativeHazard,3)+'×',fmt.signed(b.relativeHazard-a.relativeHazard,3)],
        ],
        {caption:'Side-by-side model comparison for the two locally saved profiles',left:[0]},
      );
    }
    results.append(h('div',{class:'stack profile-comparison',id:'predict-profile-comparison'},
      h('h3',{text:'Compare two profiles'}),
      h('p',{class:'small ink2',text:'Save the current inputs as profile A, change the composer, then save profile B. The side-by-side table is calculated with the same fitted model and does not estimate a treatment effect. These temporary comparison profiles remain in this page only.'}),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', text: 'Compare two ready-made profiles', onclick: () => compareExamples() })),
      comparisonActions,
      compareA ? h('p',{class:'small muted',text:'Profile A: '+profileName(compareA)}) : null,
      compareB ? h('p',{class:'small muted',text:'Profile B: '+profileName(compareB)}) : null,
      comparisonResult || note('Save both profiles to compare their model estimates.'),
    ));
    results.append(note('The explanation CSV is generated only when you click its download control. It contains the input values for the profile currently displayed, together with model estimates and fitted feature contributions.'));

    const scenarios = oneVariableComparisons(model, p, 36, k);
    results.append(h('div', { class: 'stack scenario-comparison', id: 'predict-one-variable-scenarios' },
      h('h3', { text: 'Compare one input at a time' }),
      h('p', { class: 'small ink2', text: 'Each row changes one input from the current profile and holds the other five fixed. These are mathematical model comparisons, not causal estimates or predictions of what treatment would change.' }),
      table(['Input', 'Current value', 'Alternative', '3-year risk', 'Change from current'], scenarios.map(row => [
        row.feature, row.current, row.alternative, fmt.pct(row.risk, 1), fmt.pts(row.difference, 1),
      ]), { caption: 'One-variable-at-a-time model scenario comparisons', left: [0, 1, 2] }),
    ));

    // unknown receptors
    const unknown = ['ER', 'PR', 'HER2'].filter(r => p[r] === 'unk');
    if (unknown.length) {
      const maxv = Math.max(...unknown.flatMap(r => [model.risk({ ...p, [r]: 'pos' }, 36, k), model.risk({ ...p, [r]: 'neg' }, 36, k)])) * 1.15;
      results.append(h('div', { class: 'stack' },
        h('h3', { text: 'What a known receptor status would change' }),
        h('div', { class: 'compare' }, unknown.map(r => {
          const a = model.risk({ ...p, [r]: 'pos' }, 36, k), b = model.risk({ ...p, [r]: 'neg' }, 36, k);
          return h('div', { class: 'compare-row' }, h('span', { text: r === 'HER2' ? 'HER2' : r }), dumbbell({ v: a }, { v: b }, maxv),
            h('span', { class: 'small ink2' }, h('span', { style: { color: 'var(--s2)', fontWeight: 700 }, 'aria-hidden': 'true', text: '● ' }), `${r === 'HER2' ? 'negative' : 'positive'}: ${fmt.pct(r === 'HER2' ? b : a, 1)} `, h('span', { style: { color: 'var(--s1)', fontWeight: 700 }, 'aria-hidden': 'true', text: '● ' }), `${r === 'HER2' ? 'positive' : 'negative'}: ${fmt.pct(r === 'HER2' ? a : b, 1)}`));
        })),
        h('p', { class: 'small muted', text: 'Three-year model estimate under each possible result. The gap shows how strongly this input changes the fitted score.' })));
    }

    // curve
    const cur = model.curve(p, k, 120), avg = Array.from({ length: 121 }, (_, t) => [t, 1 - Math.exp(-k * model.H0(t))]);
    const ymax = Math.min(1, Math.max(0.1, Math.ceil(Math.max(cur[120].risk, avg[120][1], hi) * 10) / 10));
    const survivalFigure = figure({
      title: 'Risk of death over time',
      legend: [{ name: 'This profile', color: SERIES[0], kind: 'line' }, { name: 'Average training patient', color: 'var(--muted)', kind: 'line' }],
      caption: h('span', {}, 'Cumulative probability of death from any cause, months since diagnosis. The average training patient has every input at its training mean. The vertical mark at 36 months is the 95% range from bootstrap refits; later horizons have no interval. Move along the chart with the arrow keys.'),
      draw: (host, w) => xy(host, w, { height: 280, aria: 'Risk of death over time', cross: true,
        x: { domain: [0, 120], ticks: [0, 12, 24, 36, 48, 60, 72, 84, 96, 108, 120], label: 'Months since diagnosis', format: v => (v % 24 === 0 ? String(v) : '') },
        y: { domain: [0, ymax], format: v => fmt.pct(v), label: 'Probability of death', tickWidth: 44 },
        tip: { title: x => `${x} months`, fmtY: v => fmt.pct(v, 1) },
        series: [{ name: 'Average training patient', color: 'var(--muted)', pts: avg, dot: false },
          { name: 'This profile', color: SERIES[0], pts: cur.map(q => [q.t, q.risk]) },
          { name: '3-year range', color: SERIES[0], kind: 'points', pts: [[36, r36]], whisk: [[lo, hi]] }] }),
      table: () => ({ head: ['Months', 'This profile', 'Average training patient'], rows: [0, 6, 12, 24, 36, 48, 60, 84, 108, 120].map(t => [String(t), fmt.pct(cur[t].risk, 1), fmt.pct(avg[t][1], 1)]) }),
    });
    survivalFigure.id = 'predict-survival-curve';
    results.append(survivalFigure);

    // reassurance rule
    results.append(reassurance(res, r36));
  }

  function compareExamples() {
    compareA = { ...state, ...PRESETS[0].p };
    compareB = { ...state, ...PRESETS[1].p };
    set(PRESETS[1].p);
    document.getElementById('predict-profile-comparison')?.scrollIntoView({ block: 'start' });
  }

  function reassurance(res, r36) {
    const out = h('div', { class: 'stack', id: 'predict-risk-threshold' });
    const sel = h('select', { 'aria-label': 'Target mortality by 3 years' }, ['0.05', '0.075', '0.1'].map(a => h('option', { value: a, text: `${100 * a}%` })));
    const body = h('div', { class: 'stack' });
    const paint = () => {
      const r = res.rule_final[sel.value];
      clear(body);
      if (!r || r.lam == null) return;
      const below = r36 <= r.lam;
      body.append(h('div', { class: 'note' },
        h('p', {}, h('b', { text: below ? 'Below the threshold. ' : 'Above the threshold. ' }),
          `This profile's 3-year estimate (${fmt.pct(r36, 1)}) is ${below ? 'at or below' : 'above'} ${fmt.pct(r.lam, 1)}. `,
          `Across the ${fmt.int(r.n)} training patients at or below that value, observed 3-year mortality was ${fmt.pct(r.km, 1)} (95% interval ${fmt.pct(r.lo, 1)} to ${fmt.pct(r.hi, 1)}), and these patients are ${fmt.pct(r.coverage, 0)} of the pool.`),
        h('p', { class: 'small ink2', text: 'The threshold was chosen on out-of-fold predictions so that the upper 95% limit of observed mortality stays within the target. At held-out sites the rule kept observed mortality at or below 5% in 5 of 6 sites.' })));
    };
    sel.addEventListener('change', paint);
    out.append(h('h3', { text: 'Pre-specified risk threshold' }), h('div', { class: 'select-row' }, h('label', { for: 'alpha' }, 'Accept at most'), Object.assign(sel, { id: 'alpha' }), h('span', {}, 'target mortality among patients at or below the risk threshold, by 3 years')), body);
    paint();
    return out;
  }

  const head = h('div', { class: 'page-head' },
    h('h1', { text: 'Explore a prognosis profile' }),
    h('p', { class: 'lede', text: 'Explore 3-, 5- and 10-year mortality estimates, the fitted model’s exact feature contributions, profile-specific evidence indicators and the survival curve.' }));
  const jump = (label, id) => h('button', { type: 'button', text: label, onclick: () => {
    document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'auto' });
  }});
  const resultIndex = h('nav', { class: 'page-index', 'aria-label': 'Predictor results' },
    h('span', { class: 'page-index-label', text: 'Jump to' }),
    jump('Risk estimate', 'predict-risk-estimate'),
    jump('Profile evidence', 'predict-profile-evidence'),
    jump('Evidence indicators', 'predict-evidence-indicators'),
    jump('Feature contributions', 'predict-feature-contributions'),
    jump('Compare profiles', 'predict-profile-comparison'),
    jump('One-input scenarios', 'predict-one-variable-scenarios'),
    jump('Survival curve', 'predict-survival-curve'),
    jump('Risk threshold', 'predict-risk-threshold'));
  root.append(h('div', { class: 'wrap' }, head, resultIndex, h('div', { class: 'predict' }, composer, results)));
  draw();
  if (ctx.params.get('compare')) ctx.onMounted(compareExamples);
}
