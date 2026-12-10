import { h, fmt } from '../lib/dom.js';
import { section, note, table } from '../lib/ui.js';
import { recordPortfolioResult } from '../lib/portfolio.js';
import { createRunManifest } from '../lib/manifest.js';
import { TRY, TOOLS, tryCard, icon } from '../lib/features.js';

const SITES = [
  ['TCGA-BRCA', 926, 84, 0.51, 30],
  ['METABRIC 1', 479, 209, 0.92, 131],
  ['METABRIC 2', 286, 148, 1.60, 249],
  ['METABRIC 3', 727, 506, 1.18, 222],
  ['METABRIC 4', 236, 122, 1.11, 140],
  ['METABRIC 5', 157, 106, 1.18, 221],
];

function siteRow([name, n, deaths, oe]) {
  const low = 0.4, high = 1.7;
  const position = Math.max(0, Math.min(100, (oe-low)/(high-low)*100));
  return h('div', { class: 'site-result-row', role: 'listitem' },
    h('div', { class: 'site-result-name' },
      h('b', { text: name }),
      h('span', { class: 'small muted', text: fmt.int(n) + ' patients · ' + fmt.int(deaths) + ' deaths' })),
    h('div', { class: 'site-result-track', 'aria-hidden': 'true' },
      h('span', { class: 'site-result-baseline' }),
      h('span', { class: 'site-result-marker', style: { left: position + '%' } })),
    h('b', { class: 'site-result-value num', text: fmt.num(oe, 2) }),
  );
}

function toolLink(route, title, description, verb) {
  return h('a', { class: 'overview-tool-row', href: '#/' + route },
    h('span', { class: 'overview-tool-title' }, h('span', { class: 'try-icon' }, icon(TOOLS.find(t => t.route === route)?.icon)), h('span', { text: title })),
    h('span', { class: 'overview-tool-description', text: description }),
    h('span', { class: 'overview-tool-verb', text: verb }),
  );
}

export async function render(root) {
  recordPortfolioResult({
    id:'overview-study',route:'overview',title:'Held-out multi-cohort study evidence',
    summary:{cohorts:6,patients_analysed:2811,deaths_observed:1175,profiles_checked_against_model_rules:24624,evidence_type:'retrospective multi-cohort evaluation'},
    metrics:{pooled_uno_c:0.693,pooled_uno_ci_lower:0.654,pooled_uno_ci_upper:0.731,site_prediction_interval_lower:0.621,site_prediction_interval_upper:0.764,observed_expected_min:0.51,observed_expected_max:1.60},
    evaluation_summary:{schema:'gdclens.evaluation_summary.v1',kind:'retrospective_study_summary',model_identifier:'GDC Lens clinical Cox model',population:'Six held-out public TCGA-BRCA / METABRIC cohorts',endpoint:'All-cause overall survival',horizon_months:36,validation_design:'Leave-one-cohort-out across six public cohorts',censoring_method:'Censoring-aware Uno concordance; Kaplan–Meier calibration',estimates:{pooled_uno_c:0.693,pooled_uno_ci_lower:0.654,pooled_uno_ci_upper:0.731,site_prediction_interval_lower:0.621,site_prediction_interval_upper:0.764}},
    aggregate_tables:{held_out_cohorts:{scope:'cohort_aggregate',caption:'Public retrospective cohort-level results from the six held-out sites; no patient records are included.',columns:['held_out_cohort','patients','deaths','observed_expected_mortality','median_followup_months'],rows:SITES.map(([name,n,deaths,oe,followup])=>[name,n,deaths,oe,followup])}},
    run_manifest:createRunManifest({route:'overview',engine:'bundled retrospective cohort overview',sourceKind:'repository-held-out cohort results',sourceRows:2811,modelIdentifier:'GDC Lens clinical Cox model',configuration:{cohorts:6,endpoint:'all-cause overall survival',validation:'leave-one-cohort-out'}}),
    notes:['Retrospective evidence only; it does not establish prospective clinical performance or clinical benefit.'],
  });
  const siteTable = table(
    ['Held-out cohort', 'Patients', 'Deaths', 'Observed / expected', 'Median follow-up'],
    SITES.map(([name, n, deaths, oe, followup]) => [
      name, fmt.int(n), fmt.int(deaths), fmt.num(oe, 2), followup + ' months',
    ]),
    { caption: 'Site-level external validation results', left: [0] },
  );

  root.append(h('div', { class: 'wrap overview' },
    h('header', { class: 'overview-hero' },
      h('div', { class: 'overview-hero-copy' },
        h('p', { class: 'overview-context', text: 'An open, browser-first research study · research use only' }),
        h('h1', { text: 'Does a breast-cancer prognosis model hold up in another hospital?' }),
        h('p', { class: 'overview-lede', text: 'GDC Lens tests whether a survival model carries across six independent cohorts. It separates patient ranking from the absolute level of predicted risk, and shows where the evidence is thin.' }),
        h('div', { class: 'overview-actions' },
          h('a', { class: 'btn primary', href: '#/predict', text: 'Check a prognosis' }),
          h('a', { class: 'btn', href: '#/evidence', text: 'Read the evidence' }),
          h('a', { class: 'overview-inline-link', href: '#/methods', text: 'How the study was done' })),
      ),
      h('aside', { class: 'overview-lead-result' },
        h('p', { class: 'overview-result-label', text: 'Held-out Uno concordance' }),
        h('p', { class: 'overview-result-value num', text: '0.693' }),
        h('p', { class: 'overview-result-interval', text: '95% interval 0.654 to 0.731' }),
        h('p', { class: 'overview-result-note', text: 'Prediction interval 0.621 to 0.764 across new sites' }),
      ),
    ),

    h('div', { class: 'overview-facts', role: 'list', 'aria-label': 'Study size' },
      h('div', { class: 'overview-fact', role: 'listitem' }, h('b', { text: '6' }), h('span', { text: 'independent cohorts' })),
      h('div', { class: 'overview-fact', role: 'listitem' }, h('b', { text: '2,811' }), h('span', { text: 'patients analysed' })),
      h('div', { class: 'overview-fact', role: 'listitem' }, h('b', { text: '1,175' }), h('span', { text: 'deaths observed' })),
      h('div', { class: 'overview-fact', role: 'listitem' }, h('b', { text: '24,624' }), h('span', { text: 'profiles checked against model rules' })),
    ),

    h('section', { class: 'overview-try', 'aria-labelledby': 'overview-try-title' },
      h('div', { class: 'overview-tool-intro' },
        h('p', { class: 'overview-section-label', text: 'No data needed' }),
        h('h2', { id: 'overview-try-title', text: 'Tap anything and watch it work' })),
      h('div', { class: 'try-grid' }, TRY.map(item => tryCard(item))),
    ),

    h('section', { class: 'overview-tool-index' },
      h('div', { class: 'overview-tool-intro' },
        h('p', { class: 'overview-section-label', text: 'Quick access' }),
        h('h2', { text: 'Your GDC Lens workspace' }),
        h('p', { class: 'ink2', text: 'Open any tool directly to explore a profile, check a cohort, compare evidence or review the methods.' })),
      h('div', { class: 'overview-tools' },
        toolLink('predict', 'Explore a profile', 'Change the clinical inputs and inspect the model estimate and contribution of each feature.', 'Open predictor'),
        toolLink('evidence', 'Compare held-out sites', 'Review discrimination, calibration, uncertainty, hypotheses and the decision threshold.', 'Open evidence'),
        toolLink('labels', 'Audit follow-up labels', 'See how censoring changes mortality estimates and why unknown status must not be treated as survival.', 'Open label audit'),
        toolLink('hospital', 'Check a local cohort', 'Load a de-identified CSV and inspect transport performance locally in this browser.', 'Open hospital check'),
        toolLink('fairness', 'Audit another model', 'Evaluate supplied survival predictions across subgroups, calibration and centre uncertainty.', 'Open fairness audit'),
        toolLink('research', 'Run research analyses', 'Preflight a CSV, compare competing risks, calibrate survival lower bounds and export a reproducible report.', 'Open research lab'),
        toolLink('live', 'Check current GDC records', 'Re-run the reduced model against public TCGA-BRCA clinical data from the GDC.', 'Open live check'),
        toolLink('methods', 'Inspect the methods', 'Read the model specification, estimands, assumptions, complete profile audit and method references.', 'Open methods'),
      ),
    ),

    h('section', { class: 'overview-finding' },
      h('div', { class: 'overview-finding-copy' },
        h('p', { class: 'overview-section-label', text: 'The central finding' }),
        h('h2', { text: 'Ranking travels better than the risk estimate.' }),
        h('p', { text: 'The model generally puts earlier deaths higher in the risk ranking at a new site. But the number it predicts can be too high or too low. Across the six held-out cohorts, observed-to-expected mortality ranges from 0.51 to 1.60.' }),
        h('p', { class: 'overview-caveat', text: 'A good concordance statistic does not establish accurate individual probabilities or clinical usefulness.' }),
      ),
      h('div', { class: 'overview-site-chart' },
        h('div', { class: 'overview-chart-heading' },
          h('b', { text: 'Observed / expected mortality by held-out site' }),
          h('span', { class: 'small muted', text: '1.00 = exact average calibration' })),
        h('div', { class: 'site-result-list', role: 'list', 'aria-label': 'Site-level observed to expected ratios. The vertical reference mark indicates one.' },
          ...SITES.map(siteRow)),
        h('div', { class: 'overview-chart-axis' },
          h('span', { text: '0.40' }), h('span', { text: '1.00' }), h('span', { text: '1.70' })),
        h('p', { class: 'small muted', text: 'Site estimates are based on the held-out cohort. Cohort sizes and follow-up differ.' }),
      ),
    ),

    h('section', { class: 'overview-two-findings' },
      h('article', { class: 'overview-brief' },
        h('p', { class: 'overview-section-label', text: 'Follow-up bias' }),
        h('h2', { text: 'Censored does not mean alive.' }),
        h('p', { text: 'In TCGA-BRCA, median follow-up is 30 months and 56% of patients have unknown status at three years.' }),
        h('div', { class: 'overview-comparison' },
          h('div', {}, h('b', { text: '3.8%' }), h('span', { text: 'counted as alive' })),
          h('div', {}, h('b', { text: '6.1%' }), h('span', { text: 'Kaplan–Meier estimate' })),
        ),
        h('p', { class: 'small muted', text: 'The shortcut understates three-year mortality by 2.3 percentage points.' }),
        h('a', { class: 'overview-inline-link', href: '#/labels', text: 'Inspect the label-bias analysis' }),
      ),
      h('article', { class: 'overview-brief' },
        h('p', { class: 'overview-section-label', text: 'What the study does not show' }),
        h('h2', { text: 'This is retrospective evidence, not clinical validation.' }),
        h('p', { text: 'The work evaluates historical TCGA-BRCA and METABRIC cohorts. It does not establish prospective performance, clinical benefit, fairness certification, or suitability for individual treatment decisions.' }),
        h('p', { class: 'small muted', text: 'The 5% target-risk threshold was evaluated on held-out sites; it is a research result, not a clinical recommendation.' }),
        h('a', { class: 'overview-inline-link', href: '#/methods', text: 'Read the scope and assumptions' }),
      ),
    ),

    section('overview-sites', 'The six held-out cohorts', 'Each cohort is held out in turn. The model is fitted on the other five and evaluated on the site left out.', siteTable,
      h('p', { class: 'small muted' }, 'Source: TCGA-BRCA through the NCI Genomic Data Commons and five METABRIC cohorts through cBioPortal. Full results and intervals are in ', h('a', { href: 'https://github.com/PRITIDIPADAS/gdc_lens/blob/main/docs/RESULTS.md', target: '_blank', rel: 'noopener', text: 'the results record' }), '.')),

    note('GDC Lens is an open research platform. It is not a medical device, does not provide individual-care recommendations and has not undergone prospective multi-centre validation. Uploaded files are processed locally; the Live GDC page requests public records from the GDC.', 'overview-notice'),
  ));
}
