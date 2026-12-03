import { h, fmt, download } from '../lib/dom.js';
import { section, note, table, preflightPanel } from '../lib/ui.js';
import { figure, xy, SERIES } from '../lib/charts.js';
import { parseCsv, auditSurvivalSubgroups, calibrationBins, splitConformal, calibrationUpdateLab, profileDensitySupport, compareFeatureDistributions, approximateSubgroupPrecisionPlan } from '../lib/external-audit.js';
import { sharedCsvPreflight, retainMissingSubgroups } from '../lib/intake.js';
import { recordPortfolioResult, removePortfolioResult } from '../lib/portfolio.js';
import { createRunManifest } from '../lib/manifest.js';
import { starter, reveal } from '../lib/starter.js';
import { referenceExample } from '../lib/examples.js';

const esc = v => '"' + String(v ?? '').replaceAll('"','""') + '"';
const textField = (label,id,value) => h('label',{class:'field',for:id},h('span',{text:label}),h('input',{id,value,autocomplete:'off'}));
const numberField = (label,id,value,min=1,step=1) => h('label',{class:'field',for:id},h('span',{text:label}),h('input',{id,type:'number',value,min,step}));
async function sha256Text(value) {
  if (!globalThis.crypto?.subtle) return null;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
}
const makeDemo = () => {
  let s=20261209; const rnd=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};
  const pick=a=>a[Math.floor(rnd()*a.length)],out=['patient_id,site,age,age_band,stage,ER,PR,HER2,T,N,risk_36m,time_months,event,split'];
  for(let i=0;i<900;i++){const age=Math.round(30+rnd()*55),stage=pick(['I','II','III']),ER=pick(['pos','pos','pos','neg']),PR=pick(['pos','neg']),HER2=pick(['pos','neg','unk']);const risk=Math.max(.01,Math.min(.85,.06+.002*(age-40)+(stage==='III'?.2:stage==='II'?.09:0)+(ER==='neg'?.08:0)+(rnd()-.5)*.09));const eventTime=-36*Math.log(Math.max(.001,rnd()))/Math.max(.2,risk*2.2),censor=-70*Math.log(Math.max(.001,rnd())),time=Math.min(eventTime,censor),event=eventTime<=censor?1:0;out.push([i+1,'Centre '+(i%10+1),age,age<50?'<50':age<65?'50-64':'65+',stage,ER,PR,HER2,pick(['1','2','3']),pick(['0','1','2']),risk.toFixed(4),time.toFixed(2),event,i%5===0?'calibration':'evaluation'].join(','));}
  return out.join('\n');
};


function calibrationUpdateView(result) {
  const title = 'Calibration update laboratory';
  const description = 'Fit calibration updates on the calibration split, then compare them on a separate evaluation split.';
  if (!result || result.status !== 'FITTED') {
    const reason = result?.reason || 'A separate calibration and evaluation split is needed for this experiment.';
    return section('fairness-calibration-update', title, description,
      note(reason + ' Add a split column containing calibration and evaluation labels. The primary survival metrics remain available independently.'));
  }
  const variants = [
    ['Original predictions', result.evaluation.original],
    ['Intercept-only update', result.evaluation.intercept_only],
    ['Intercept + slope update', result.evaluation.intercept_slope],
  ];
  const metrics = variants.map(([name, x]) => [
    name, fmt.int(x.n), fmt.pct(x.mean_predicted_risk, 1), fmt.pct(x.observed_event_fraction, 1),
    fmt.pts(x.calibration_gap, 1), fmt.num(x.brier, 4),
  ]);
  const csv = [
    ['source_row','observed_event_by_horizon','original_risk','intercept_only_risk','intercept_slope_risk'],
    ...result.predictions.map(x => [x.source_row,x.observed_event_by_horizon,x.original_risk,x.intercept_only_risk,x.intercept_slope_risk]),
  ].map(row => row.map(v => '"' + String(v ?? '').replaceAll('"','""') + '"').join(',')).join('\n');
  const tiles = h('div',{class:'metric-grid'},
    h('div',{class:'metric'},h('span',{text:'Calibration records with known status'}),h('b',{text:fmt.int(result.n_calibration_known)})),
    h('div',{class:'metric'},h('span',{text:'Calibration events / non-events'}),h('b',{text:fmt.int(result.calibration_events)+' / '+fmt.int(result.calibration_nonevents)})),
    h('div',{class:'metric'},h('span',{text:'Evaluation records with known status'}),h('b',{text:fmt.int(result.n_evaluation_known)})),
    h('div',{class:'metric'},h('span',{text:'Evaluation events / non-events'}),h('b',{text:fmt.int(result.evaluation_events)+' / '+fmt.int(result.evaluation_nonevents)})),
    h('div',{class:'metric'},h('span',{text:'Evaluation records censored before horizon'}),h('b',{text:fmt.int(result.n_evaluation_excluded_before_horizon)})),
  );
  const coefficients = h('dl',{class:'kv'},
    h('dt',{text:'Intercept-only logit shift'}),h('dd',{class:'num',text:fmt.num(result.fits.intercept_only_logit_shift,4)}),
    h('dt',{text:'Logistic recalibration intercept'}),h('dd',{class:'num',text:fmt.num(result.fits.logistic_intercept,4)}),
    h('dt',{text:'Logistic recalibration slope'}),h('dd',{class:'num',text:fmt.num(result.fits.logistic_slope,4)}),
    h('dt',{text:'Newton iterations'}),h('dd',{class:'num',text:fmt.int(result.fits.logistic_iterations)}),
  );
  return section('fairness-calibration-update', title, description,
    tiles,
    table(['Prediction version','Evaluation N','Mean predicted','Observed event fraction','Mean prediction gap','Brier score'],metrics,
      {caption:'Performance on evaluation rows only; smaller absolute gap and Brier score indicate closer agreement in this sample.',left:[0]}),
    h('div',{class:'cols-2'},
      h('div',{class:'stack'},h('h3',{text:'Update parameters fitted on calibration rows'}),coefficients),
      h('div',{class:'stack'},h('h3',{text:'Patient-row export'}),h('button',{class:'btn quiet',type:'button',text:'Download held-out update predictions (CSV)',onclick:()=>download('gdc_lens_calibration_update_predictions.csv',csv,'text/csv;charset=utf-8')}))),
    h('p',{class:'small ink2',text:'This is a fixed-horizon known-status sensitivity analysis. It excludes records censored before the selected horizon and does not use IPCW; it is not a replacement for the primary censoring-aware survival audit. Calibration and evaluation rows must be disjoint and exchangeable. An improved score in this sample does not establish deployment benefit.'}));
}

function renderResults(host, report, conformal, density, featureShift, overallBins, manifest, calibrationLab, precisionPlan) {
  host.replaceChildren();
  const s = report.summary;
  const available = report.groups.filter(g => g.status === 'METRICS_AVAILABLE');
  const describe = status => ({
    METRICS_AVAILABLE: 'Metrics calculated',
    INSUFFICIENT_SUBGROUP_SUPPORT: 'Evidence count not yet sufficient',
    LIMITED_CENSORING_SUPPORT: 'Horizon evidence incomplete',
  }[status] || 'Not calculated');

  const metricsTable = report.groups.map(g => [
    g.group, fmt.int(g.n), fmt.int(g.known_horizon), fmt.int(g.events), fmt.int(g.clusters),
    g.metrics ? fmt.num(g.metrics.uno_c, 3) : '—',
    g.metrics ? fmt.num(g.metrics.td_auc, 3) : '—',
    g.metrics ? fmt.num(g.metrics.brier, 3) : '—',
    g.metrics ? fmt.num(g.metrics.observed_expected_ratio, 3) : '—',
    g.metrics ? fmt.num(g.metrics.net_benefit, 3) : '—',
    describe(g.status),
  ]);
  const summary = section('fairness-results', 'External model evaluation',
    'Subgroup performance, risk-bin calibration, centre-level uncertainty and prediction-set coverage.',
    h('div', { class: 'metric-grid' },
      h('div', { class: 'metric' }, h('span', { text: 'Records analysed' }), h('b', { text: fmt.int(s.n_rows) })),
      h('div', { class: 'metric' }, h('span', { text: 'Independent centres' }), h('b', { text: fmt.int(s.n_centres) })),
      h('div', { class: 'metric' }, h('span', { text: 'Events by horizon' }), h('b', { text: fmt.int(s.events_by_horizon) })),
      h('div', { class: 'metric' }, h('span', { text: 'Known horizon status' }), h('b', { text: fmt.pct(s.known_status_fraction, 1) })),
      h('div', { class: 'metric' }, h('span', { text: 'Early-censored records' }), h('b', { text: fmt.int(s.early_censored) })),
      h('div', { class: 'metric' }, h('span', { text: 'Subgroup comparisons' }), h('b', { text: fmt.int(available.length) })),
    ),
    note('Centre-level hold-out was ' + (report.cluster_predictions_declared_held_out ? 'declared by the operator.' : 'not declared in this run.')),
    table(['Subgroup', 'N', 'Known at horizon', 'Events', 'Centres', 'Uno C', 'AUC', 'Brier', 'O/E', 'Net benefit', 'Analysis'],
      metricsTable, { caption: 'Subgroup survival performance', left: [0, 10] }),
  );

  const calRows = report.groups.flatMap(g => (g.calibration_bins || []).map(b => [
    g.group, 'Bin ' + b.bin, fmt.int(b.n), fmt.int(b.events), fmt.pct(b.mean_predicted, 1),
    fmt.pct(b.observed_km, 1), fmt.pts(b.calibration_gap, 1), fmt.int(b.early_censored),
  ]));
  const overallCalibrationFigure = overallBins?.length ? figure({
    title: 'Predicted risk versus observed mortality',
    caption: 'Each point is an equal-sized risk bin. The diagonal represents agreement between mean predicted risk and observed Kaplan–Meier mortality.',
    draw: (host, w) => xy(host, w, {
      height: 300,
      aria: 'Calibration plot: mean predicted risk versus observed Kaplan-Meier mortality',
      x: { domain: [0, 1], ticks: [0, .25, .5, .75, 1], format: v => fmt.pct(v, 0), label: 'Mean predicted risk' },
      y: { domain: [0, 1], ticks: [0, .25, .5, .75, 1], format: v => fmt.pct(v, 0), label: 'Observed KM mortality' },
      diag: [0, 1],
      series: [{
        name: 'Risk bins', color: SERIES[0], kind: 'points',
        pts: overallBins.map(b => [b.mean_predicted, b.observed_km]),
        whisk: overallBins.map(b => [b.observed_km_lo, b.observed_km_hi]),
        extra: overallBins.map(b => [
          { name: 'Patients', value: fmt.int(b.n) },
          { name: 'Events by horizon', value: fmt.int(b.events) },
          { name: 'Early censored', value: fmt.int(b.early_censored) },
          { name: 'Risk range', value: fmt.pct(b.risk_min, 1) + ' to ' + fmt.pct(b.risk_max, 1) },
        ]),
      }],
    }),
    table: () => ({
      head: ['Bin', 'Patients', 'Events', 'Mean predicted', 'Observed KM', '95% observed interval', 'Prediction minus observed', 'Early censored'],
      rows: overallBins.map(b => ['Bin ' + b.bin, fmt.int(b.n), fmt.int(b.events), fmt.pct(b.mean_predicted, 1), fmt.pct(b.observed_km, 1), fmt.pct(b.observed_km_lo, 1) + ' to ' + fmt.pct(b.observed_km_hi, 1), fmt.pts(b.calibration_gap, 1), fmt.int(b.early_censored)]),
    }),
  }) : null;
  const calibration = section('fairness-calibration', 'Calibration across the risk range',
    'Subgroup risk bins and overall predicted-versus-observed calibration.',
    overallCalibrationFigure,
    calRows.length
      ? table(['Subgroup', 'Risk bin', 'N', 'Events', 'Mean predicted', 'Observed KM', 'Prediction minus observed', 'Early censored'],
          calRows, { caption: 'Subgroup risk-bin calibration', left: [0, 1] })
      : note('Subgroup calibration bins appear when the selected groups have sufficient event and follow-up data.'),
  );

  const ciRows = report.groups.map(g => {
    const ci = g.cluster_bootstrap || {};
    const b = ci.intervals_95 && ci.intervals_95.brier;
    const label = ci.status === 'COMPLETED' ? '95% intervals calculated'
      : ci.status === 'TOO_FEW_CENTRES_FOR_INTERVAL' ? 'Point estimate · ' + ci.n_clusters + ' of ' + ci.minimum_clusters + ' centres'
      : ci.status === 'BOOTSTRAP_REPLICATE_BUDGET_TOO_SMALL' ? 'Increase bootstrap replicates'
      : ci.status === 'BOOTSTRAP_UNSTABLE' ? 'Intervals unstable in requested replicates' : 'Not calculated';
    return [g.group, fmt.int(g.clusters), label, b ? fmt.pct(b.lower, 1) + ' to ' + fmt.pct(b.upper, 1) : '—'];
  });
  const uncertainty = section('fairness-uncertainty', 'Centre-level uncertainty',
    'The bootstrap samples whole centres and preserves the patient mix within each sampled centre.',
    table(['Subgroup', 'Centres', 'Interval status', 'IPCW Brier 95% interval'], ciRows, { caption: 'Centre-level uncertainty', left: [0] }),
  );

  const disparityMetrics = ['brier','observed_expected_ratio','calibration_gap','net_benefit'];
  const disparityRows = (report.within_attribute_contrasts || []).map(item => {
    const formatCI = metric => {
      const interval = item.intervals_95?.[metric];
      return interval ? fmt.num(interval.lower,3)+' to '+fmt.num(interval.upper,3) : 'not estimated';
    };
    const adjustedP = metric => Number.isFinite(item.holm_adjusted_p_values?.[metric])
      ? fmt.num(item.holm_adjusted_p_values[metric],3) : 'not estimated';
    return [
      item.variable, item.comparison, fmt.int(item.target_n)+' / '+fmt.int(item.reference_n),
      fmt.num(item.differences?.brier,3), formatCI('brier'), adjustedP('brier'),
      fmt.num(item.differences?.observed_expected_ratio,3), formatCI('observed_expected_ratio'), adjustedP('observed_expected_ratio'),
      fmt.num(item.differences?.calibration_gap,3), formatCI('calibration_gap'), adjustedP('calibration_gap'),
      fmt.num(item.differences?.net_benefit,3), formatCI('net_benefit'), adjustedP('net_benefit'),
    ];
  });
  const disparityCsv = [
    ['variable','comparison','target_n','reference_n','reference_rule',...disparityMetrics.flatMap(metric=>[metric+'_difference',metric+'_lower_95',metric+'_upper_95',metric+'_bootstrap_p',metric+'_holm_adjusted_p'])],
    ...(report.within_attribute_contrasts || []).map(item=>[
      item.variable,item.comparison,item.target_n,item.reference_n,item.reference_rule,
      ...disparityMetrics.flatMap(metric=>[
        item.differences?.[metric] ?? '',
        item.intervals_95?.[metric]?.lower ?? '',
        item.intervals_95?.[metric]?.upper ?? '',
        item.bootstrap_p_values?.[metric] ?? '',
        item.holm_adjusted_p_values?.[metric] ?? '',
      ]),
    ]),
  ].map(row=>row.map(value=>'"'+String(value??'').replaceAll('"','""')+'"').join(',')).join('\n');
  const disparityButton = h('button',{class:'btn quiet',type:'button',text:'Download multiplicity-adjusted disparity contrasts (CSV)',onclick:()=>download('gdc_lens_subgroup_disparity_contrasts.csv',disparityCsv,'text/csv;charset=utf-8')});
  const disparitySection = section('fairness-disparities','Within-variable subgroup disparity contrasts',
    'Each selected variable is analysed separately. The largest observed category is the deterministic reference. Intersections remain visible in the subgroup atlas but are not mixed into these contrasts.',
    disparityRows.length
      ? table(['Variable','Compared with reference','N target / ref','Brier difference','95% interval','Holm p','O/E difference','95% interval','Holm p','Calibration-gap difference','95% interval','Holm p','Net-benefit difference','95% interval','Holm p'],disparityRows,{caption:'Within-variable subgroup contrasts with multiplicity adjustment',left:[0,1]})
      : note('No within-variable contrast had enough support for estimation. Increase data support or review the selected subgroup dimensions.'),
    note('Bootstrap intervals are nominal 95% percentile intervals, not simultaneous intervals. Holm adjustment is applied to bootstrap p-values separately for each metric across the available within-variable contrasts. This is descriptive model evaluation, not a fairness certification.'),
    disparityButton,
  );

  const curveRows = report.groups.flatMap(group=>(group.decision_curve||[]).map(point=>[
    group.group,fmt.int(group.n),fmt.pct(point.threshold,0),fmt.num(point.net_benefit_model,4),
    fmt.num(point.net_benefit_treat_all,4),fmt.num(point.net_benefit_treat_none,4),
  ]));
  const curveCsv = [
    ['subgroup','n','threshold','net_benefit_model','net_benefit_treat_all','net_benefit_treat_none'],
    ...report.groups.flatMap(group=>(group.decision_curve||[]).map(point=>[
      group.group,group.n,point.threshold,point.net_benefit_model,point.net_benefit_treat_all,point.net_benefit_treat_none,
    ])),
  ].map(row=>row.map(value=>'"'+String(value??'').replaceAll('"','""')+'"').join(',')).join('\n');
  const curveButton = h('button',{class:'btn quiet',type:'button',text:'Download subgroup decision curves (CSV)',onclick:()=>download('gdc_lens_subgroup_decision_curves.csv',curveCsv,'text/csv;charset=utf-8')});
  const decisionCurveSection = section('fairness-decision-curves','Subgroup decision curves',
    'Group-level Kaplan–Meier net benefit is evaluated over a fixed threshold grid. It is shown beside treat-all and treat-none strategies; censoring assumptions apply within each subgroup.',
    curveRows.length
      ? table(['Subgroup','N','Risk threshold','Model net benefit','Treat all','Treat none'],curveRows,{caption:'Subgroup fixed-horizon decision curve values',left:[0]})
      : note('No subgroup decision-curve points are available for this run.'),
    note(report.decision_curve_method || 'Kaplan–Meier fixed-horizon net benefit.'),
    curveButton,
  );

  const precisionRows = (precisionPlan?.groups || []).map(group => [
    group.group,
    group.status === 'APPROXIMATE_BINOMIAL_PRECISION_REFERENCE' ? 'Approximate' : 'Not estimable',
    fmt.int(group.current_patients),
    fmt.int(group.current_known_status),
    fmt.int(group.events),
    fmt.int(group.nonevents),
    fmt.int(group.projected_total_patients),
    group.additional_patients == null ? '—' : fmt.int(group.additional_patients),
    fmt.int(group.projected_centres),
    group.additional_centres == null ? '—' : fmt.int(group.additional_centres),
  ]);
  const precisionCsv = [
    ['subgroup','status','current_patients','known_status','events','nonevents','projected_total_patients','additional_patients','projected_centres','additional_centres'],
    ...(precisionPlan?.groups || []).map(group=>[
      group.group,group.status,group.current_patients,group.current_known_status,group.events,group.nonevents,
      group.projected_total_patients ?? '',group.additional_patients ?? '',group.projected_centres ?? '',group.additional_centres ?? '',
    ]),
  ].map(row=>row.map(value=>'"'+String(value??'').replaceAll('"','""')+'"').join(',')).join('\n');
  const precisionButton = h('button',{class:'btn quiet',type:'button',text:'Download precision-planning table (CSV)',onclick:()=>download('gdc_lens_subgroup_precision_plan.csv',precisionCsv,'text/csv;charset=utf-8')});
  const precisionSection = section('fairness-precision-plan','Approximate subgroup precision planning',
    'A conservative binomial reference for 95% interval half-widths. It uses the worst-case event proportion, the observed known-status and event mix, and an explicit centre design-effect assumption.',
    h('div',{class:'metric-grid'},
      h('div',{class:'metric'},h('span',{text:'Target half-width'}),h('b',{text:fmt.pct(precisionPlan?.target_half_width,1)})),
      h('div',{class:'metric'},h('span',{text:'Required events / subgroup'}),h('b',{text:fmt.int(precisionPlan?.required_events)})),
      h('div',{class:'metric'},h('span',{text:'Required non-events / subgroup'}),h('b',{text:fmt.int(precisionPlan?.required_nonevents)})),
      h('div',{class:'metric'},h('span',{text:'Design effect'}),h('b',{text:fmt.num(precisionPlan?.design_effect,2)})),
      h('div',{class:'metric'},h('span',{text:'Minimum independent centres'}),h('b',{text:fmt.int(precisionPlan?.minimum_independent_centres)})),
    ),
    table(['Subgroup','Planning status','Current N','Known status','Events','Non-events','Projected N','Additional N','Projected centres','Additional centres'],
      precisionRows,{caption:'Approximate subgroup precision planning reference',left:[0]}),
    note('This is not a power calculation and does not promise a particular width for IPCW metrics, calibration, discrimination or centre-bootstrap intervals. It assumes the observed known-status fraction and event/non-event mix remain stable; ICC and average cluster size are operator-supplied. New centres and an external validation cohort are still required to demonstrate transportability.'),
    precisionButton,
  );

  let conformalBody;
  if (conformal && conformal.status === 'FITTED') {
    const coverageTiles = h('div', { class: 'metric-grid' },
      h('div', { class: 'metric' }, h('span', { text: 'Nominal marginal coverage' }), h('b', { text: fmt.pct(conformal.nominal_marginal_coverage, 0) })),
      h('div', { class: 'metric' }, h('span', { text: 'Observed coverage' }), h('b', { text: fmt.pct(conformal.empirical_coverage, 1) })),
      h('div', { class: 'metric' }, h('span', { text: 'Mean set size' }), h('b', { text: fmt.num(conformal.mean_prediction_set_size, 2) })),
      h('div', { class: 'metric' }, h('span', { text: 'Evaluation records' }), h('b', { text: fmt.int(conformal.n_evaluation_with_known_status) })),
    );
    const conformalCsv = [
      ['source_row', 'predicted_risk', 'prediction_set', 'observed_event_by_horizon', 'covered', 'set_size'],
      ...conformal.prediction_sets.map(x => [x.source_row, x.predicted_risk, x.prediction_set, x.observed_event_by_horizon, x.covered, x.set_size]),
    ].map(row => row.map(v => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(',')).join('\n');
    const conformalButton = h('button', { class: 'btn quiet', type: 'button', text: 'Download row-level prediction sets', onclick: () => download('gdc_lens_conformal_prediction_sets.csv', conformalCsv, 'text/csv;charset=utf-8') });
    conformalBody = h('div', { class: 'stack' }, coverageTiles,
      h('p', { class: 'small ink2', text: 'Each evaluation row receives a prediction set. Source row numbers map to the uploaded CSV.' }),
      conformalButton);
  } else {
    conformalBody = h('div', { class: 'stack' },
      h('p', { class: 'ink2', text: 'Known calibration outcomes: ' + fmt.int(conformal?.n_calibration || 0) + ' (' + fmt.int(conformal?.events || 0) + ' events; ' + fmt.int(conformal?.nonevents || 0) + ' non-events).' }),
      h('p', { class: 'small muted', text: 'Split conformal is calculated with at least 50 known calibration outcomes and 10 observations per class.' }));
  }
  const conformalSection = section('fairness-conformal', 'Conformal prediction sets',
    'A separate calibration split sets the prediction threshold; evaluation rows measure coverage.', conformalBody);

  const shiftRows = featureShift?.features?.map(feature => feature.type === 'continuous'
    ? [feature.feature, 'Age mean', fmt.num(feature.training_summary.mean, 1), fmt.num(feature.evaluation_summary.mean, 1), fmt.num(feature.standardized_mean_difference, 3), '—']
    : [feature.feature, 'Category distribution', Object.entries(feature.training_prevalence).map(([k,v]) => k + ': ' + fmt.pct(v, 0)).join('; '),
      Object.entries(feature.evaluation_prevalence).map(([k,v]) => k + ': ' + fmt.pct(v, 0)).join('; '),
      fmt.num(feature.total_variation_distance, 3), fmt.num(feature.jensen_shannon_distance, 3)]);
  const densityBody = density?.error
    ? h('p', { class: 'small ink2', text: 'Training-reference comparison could not be calculated: ' + density.error })
    : density
    ? h('div', { class: 'stack' },
        h('div', { class: 'metric-grid' },
          h('div', { class: 'metric' }, h('span', { text: 'Profiles below training-density reference' }), h('b', { text: fmt.int(density.low) })),
          h('div', { class: 'metric' }, h('span', { text: 'Unseen feature categories' }), h('b', { text: fmt.int(density.unseen) })),
          h('div', { class: 'metric' }, h('span', { text: 'Training reference profiles' }), h('b', { text: fmt.int(density.n_reference) })),
        ),
        featureShift ? table(['Feature', 'Comparison', 'Training', 'Evaluation', 'Age SMD / TVD', 'Jensen–Shannon distance'], shiftRows,
          { caption: 'Feature-level distribution comparison', left: [0,1] }) : null,
        h('p', { class: 'small muted', text: 'Age SMD is a standardized mean difference. Categorical distances compare observed proportions. These are descriptive shift measures, not clinical action thresholds.' }),
      )
    : h('p', { class: 'small ink2', text: 'Add a separate training-reference file to calculate mixed-kernel profile-density comparisons and feature-level distribution distances.' });
  const densitySection = section('fairness-density', 'Training-to-evaluation distribution comparison',
    'Compares the age and clinical-feature distributions in the model-training reference with the evaluation cohort.',
    densityBody);

  const jsonButton = h('button', { class: 'btn', type: 'button', text: 'Download complete JSON report', onclick: () => download('gdc_lens_external_audit.json', JSON.stringify({ manifest, report, subgroup_precision_plan:precisionPlan, overall_calibration_bins: overallBins, conformal, calibration_update: calibrationLab, density, feature_shift: featureShift }, null, 2), 'application/json') });
  const subgroupCsv = [
    ['group', 'columns', 'n', 'known_horizon', 'events', 'nonevents', 'centres', 'status', 'uno_c', 'td_auc', 'brier', 'observed_expected_ratio', 'net_benefit', 'cluster_bootstrap'],
    ...report.groups.map(g => [g.group, g.columns.join(' × '), g.n, g.known_horizon, g.events, g.nonevents, g.clusters, g.status, g.metrics?.uno_c ?? '', g.metrics?.td_auc ?? '', g.metrics?.brier ?? '', g.metrics?.observed_expected_ratio ?? '', g.metrics?.net_benefit ?? '', g.cluster_bootstrap?.status ?? '']),
  ].map(row => row.map(v => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(',')).join('\n');
  const subgroupButton = h('button', { class: 'btn quiet', type: 'button', text: 'Download subgroup CSV', onclick: () => download('gdc_lens_subgroup_metrics.csv', subgroupCsv, 'text/csv;charset=utf-8') });
  const manifestSection = section('fairness-manifest', 'Reproducibility manifest',
    'A compact record of the run configuration and input fingerprint. The original uploaded file and patient rows are not included.',
    h('div', { class: 'panel stack' },
      h('dl', { class: 'kv' },
        h('dt', { text: 'Audit schema' }), h('dd', { text: manifest.schema_version }),
        h('dt', { text: 'Engine' }), h('dd', { text: manifest.engine }),
        h('dt', { text: 'Rows in source' }), h('dd', { text: fmt.int(manifest.input.row_count) }),
        h('dt', { text: 'Input size' }), h('dd', { text: manifest.input.bytes == null ? 'n/a' : fmt.int(manifest.input.bytes) + ' bytes' }),
        h('dt', { text: 'SHA-256' }), h('dd', { class: 'small num', text: manifest.input.sha256 || 'Unavailable in this browser context' }),
        h('dt', { text: 'Training-reference SHA-256' }), h('dd', { class: 'small num', text: manifest.input.training_reference?.sha256 || 'Not supplied' }),
        h('dt', { text: 'Generated (UTC)' }), h('dd', { class: 'small num', text: manifest.generated_at }),
      ),
      h('details', { class: 'adv' }, h('summary', { text: 'Run configuration' }),
        h('div', {}, h('pre', {}, h('code', { text: JSON.stringify(manifest.configuration, null, 2) })))),
    ),
  );
  const exports = section('fairness-export', 'Export this audit',
    'Reports include the configuration, cohort summary, subgroup metrics, calibration bins and row-level prediction sets.',
    h('div', { class: 'row wrap' }, jsonButton, subgroupButton));

  const methods = h('details', { class: 'adv' },
    h('summary', { text: 'Methods, assumptions and interpretation' }),
    h('div', { class: 'stack' },
      h('p', { class: 'small ink2', text: 'Censored before the horizon is not a non-event. IPCW interpretation assumes independent censoring within each subgroup.' }),
      h('p', { class: 'small ink2', text: 'Centre-level intervals are estimated when the minimum number of independent centres is represented.' }),
      h('p', { class: 'small ink2', text: 'Split conformal here is for a binary event-by-horizon endpoint and marginal coverage. It is not event-time or subgroup-conditional coverage.' }),
      h('p', { class: 'small ink2', text: 'Training-density scores are relative to the supplied reference profiles; they are not a probability of clinical safety.' }),
      h('p', { class: 'small ink2', text: 'The held-out-centre declaration is supplied by the operator and cannot be independently verified by the audit.' }),
    ),
  );
  host.append(summary, calibration, disparitySection, decisionCurveSection, precisionSection, calibrationUpdateView(calibrationLab), uncertainty, conformalSection, densitySection, manifestSection, exports, methods);
}

export async function render(root, ctx){
  let rows=null,reference=null,inputMeta=null,referenceMeta=null,preflight=null;
  async function useText(raw,source,message){
    rows=parseCsv(raw);removePortfolioResult('fairness');
    inputMeta={bytes:new TextEncoder().encode(raw).length,source};
    inputMeta.sha256=await sha256Text(raw);
    load.textContent=message+' · '+fmt.int(rows.length)+' records.';
    defaults();
  }
  const loadDemo=()=>useText(makeDemo(),'built-in synthetic demonstration','Synthetic demonstration loaded');
  async function runExample(withGaps){
    let raw=makeDemo();
    if(withGaps){
      const [head,...lines]=raw.split('\n'),er=head.split(',').indexOf('ER');
      raw=[head,...lines.map((line,i)=>{if(i%6)return line;const v=line.split(',');v[er]='';return v.join(',');})].join('\n');
    }
    await useText(raw,'built-in synthetic demonstration',withGaps?'Example with missing receptor values loaded':'Synthetic demonstration loaded');
    const refText=referenceExample();
    reference=parseCsv(refText);
    referenceMeta={bytes:new TextEncoder().encode(refText).length,sha256:await sha256Text(refText),source:'built-in synthetic training reference'};
    status.textContent='Running the audit on the example…';
    await new Promise(resolve=>setTimeout(resolve,30));
    wrap.querySelector('#f-run').click();
  }
  const examples=starter({
    id:'fairness-starter',lede:'One tap loads synthetic predictions plus a synthetic training reference and runs every section.',
    options:[
      {icon:'scales',title:'Full audit',text:'900 predictions from 10 centres: all result sections and exports.',go:'Tap to run',onTap:()=>runExample(false)},
      {icon:'people',title:'Audit with missing values',text:'Some receptor results are blank and stay visible as their own group.',go:'Tap to run',onTap:()=>runExample(true)},
    ],
    raw:async()=>makeDemo(),rawName:'gdc_lens_example_predictions.csv',
    onPaste:async text=>{try{await useText(text,'pasted rows','Pasted rows loaded');reveal(wrap.querySelector('#fairness-input'));}catch(err){rows=null;load.textContent=String(err.message||err);}},
  });
  const wrap=h('div',{class:'wrap'},
    h('div',{class:'page-head'},h('h1',{text:'Map performance across patient groups.'}),
      h('p',{class:'lede',text:'Evaluate an external survival model using subgroup performance, risk-bin calibration, centre-level uncertainty, conformal prediction sets and training-distribution analysis. Files are processed locally in this browser.'})),
    h('p',{class:'small ink2',text:'Research evaluation only. Use de-identified datasets. Uploaded files remain in this browser tab.'}),
    examples,
    section('fairness-input','Prediction file','CSV required: risk probability, follow-up time in months, event (1/0), subgroup and centre columns.',
      h('div',{class:'panel stack'},
        h('label',{class:'field'},h('span',{text:'Prediction CSV'}),h('input',{id:'fairness-file',type:'file',accept:'.csv,text/csv',onchange:async e=>{try{const f=e.target.files[0];if(f){const raw=await f.text();rows=parseCsv(raw);removePortfolioResult('fairness');inputMeta={bytes:f.size,sha256:await sha256Text(raw),source:'user-uploaded CSV'};load.textContent='Loaded '+fmt.int(rows.length)+' rows.';defaults();}}catch(err){rows=null;load.textContent=String(err.message||err);}}})),
        h('div',{class:'row'},h('button',{class:'btn quiet',type:'button',text:'Load 900-row synthetic demonstration',onclick:loadDemo})),
        h('p',{id:'fairness-load',class:'small ink2',role:'status',text:'No file loaded.'}),
        h('div',{id:'fairness-preflight'}))),
    section('fairness-config','Audit configuration','Choose any number of subgroup columns. The audit analyses each selected attribute, every pairwise intersection, and the joint intersection across all selected attributes.',
      h('div',{class:'panel grid2'},
        textField('External model identifier / version','f-model-id',''),
        textField('Prediction risk column','f-risk','risk_36m'),textField('Follow-up time column','f-time','time_months'),
        textField('Event column','f-event','event'),
        h('label',{class:'field'},h('span',{text:'Follow-up time unit'}),h('select',{id:'f-unit',value:'months'},
          h('option',{value:'months',text:'Months'}),h('option',{value:'days',text:'Days'}),h('option',{value:'years',text:'Years'}))),
        textField('Subgroup columns (comma-separated)','f-groups','ER, age_band'),
        textField('Centre / cluster column','f-cluster','site'),textField('Horizon (months)','f-horizon','36'),
        textField('Minimum subgroup N','f-min-n','30'),textField('Minimum events','f-min-e','10'),
        textField('Minimum non-events','f-min-c','10'),textField('Decision threshold','f-dca','.10'),
        numberField('Calibration bins','f-bins','10',2),numberField('Centre bootstrap replicates','f-bootstrap','120',50),
        numberField('Target 95% half-width (e.g. 0.05)','f-precision-halfwidth','0.05',0.005,0.005),
        numberField('Assumed centre ICC','f-precision-icc','0.01',0,0.01),
        numberField('Assumed mean patients per centre','f-precision-cluster-size','50',1,1)),
      h('p',{class:'small ink2',text:'Larger intersection sets create more subgroup comparisons and take longer to calculate. Choose attributes that have a clear research rationale. Precision planning is an approximate binomial reference and does not replace centre-bootstrap uncertainty.'}),
      h('label',{class:'check-row'},h('input',{id:'f-held',type:'checkbox'}),h('span',{text:'Predictions were generated with this centre held out from model training and tuning.'})),
      h('button',{class:'btn primary',id:'f-run',type:'button',text:'Run external-model evaluation',onclick:()=>{
        try{if(!rows)throw new Error('Load a prediction CSV first.');removePortfolioResult('fairness');const cfg={riskCol:document.getElementById('f-risk').value.trim(),timeCol:document.getElementById('f-time').value.trim(),eventCol:document.getElementById('f-event').value.trim(),groupCols:document.getElementById('f-groups').value.split(',').map(x=>x.trim()).filter(Boolean),clusterCol:document.getElementById('f-cluster').value.trim(),horizon:Number(document.getElementById('f-horizon').value),minN:Number(document.getElementById('f-min-n').value),minEvents:Number(document.getElementById('f-min-e').value),minNonevents:Number(document.getElementById('f-min-c').value),dcaThreshold:Number(document.getElementById('f-dca').value),heldOut:document.getElementById('f-held').checked,bootstrapReplicates:Number(document.getElementById('f-bootstrap').value),minClusters:8,calibrationBins:Number(document.getElementById('f-bins').value),planningHalfWidth:Number(document.getElementById('f-precision-halfwidth').value),planningIcc:Number(document.getElementById('f-precision-icc').value),planningMeanClusterSize:Number(document.getElementById('f-precision-cluster-size').value)};if(!Number.isFinite(cfg.horizon)||cfg.horizon<=0)throw new Error('Horizon must be positive.');if(!Number.isInteger(cfg.bootstrapReplicates)||cfg.bootstrapReplicates<50)throw new Error('Use at least 50 centre bootstrap replicates for percentile intervals.');if(!Number.isInteger(cfg.calibrationBins)||cfg.calibrationBins<2||cfg.calibrationBins>rows.length)throw new Error('Calibration bins must be a whole number from 2 through the number of input records.');if(!(cfg.planningHalfWidth>0&&cfg.planningHalfWidth<.5))throw new Error('Precision-planning half-width must be between 0 and 0.5.');if(!(cfg.planningIcc>=0&&cfg.planningIcc<1))throw new Error('Centre ICC must be in [0,1).');if(!(cfg.planningMeanClusterSize>=1))throw new Error('Mean patients per centre must be at least one.');const intake=refreshPreflight();if(intake?.status==='BLOCKED')throw new Error('Resolve the blocked shared CSV preflight before running this audit.');
          const sourceTimeColumn=cfg.timeCol,timeUnit=wrap.querySelector('#f-unit').value,monthColumn='__gdclens_followup_months';
          const timeFactor=timeUnit==='days'?1/30.4375:timeUnit==='years'?12:1;
          const analysisRows=retainMissingSubgroups(rows,cfg.groupCols).map(row=>({...row,[monthColumn]:Number(row[sourceTimeColumn])*timeFactor}));
          cfg.timeCol=monthColumn;
          const report=auditSurvivalSubgroups(analysisRows,cfg);const precisionPlan=approximateSubgroupPrecisionPlan(report,{targetHalfWidth:cfg.planningHalfWidth,intraclusterCorrelation:cfg.planningIcc,meanClusterSize:cfg.planningMeanClusterSize});const overallBins=calibrationBins(analysisRows,cfg,cfg.calibrationBins);let conformal=null;if(analysisRows.some(r=>r.split))conformal=splitConformal(analysisRows,cfg);const calibrationLab=calibrationUpdateLab(analysisRows,cfg);let density=null,featureShift=null;if(reference){try{const d=profileDensitySupport(reference,rows);density={n_reference:reference.length,low:d.filter(x=>x.density_status==='LOW_TRAINING_DENSITY').length,unseen:d.filter(x=>x.density_status==='UNSEEN_CATEGORY').length};featureShift=compareFeatureDistributions(reference,rows);}catch(e){density={error:String(e.message||e),n_reference:reference.length,low:0,unseen:0};}}const runManifest=createRunManifest({
            route:'fairness',engine:'browser-local external survival audit',sourceKind:inputMeta?.source||'unknown',
            sourceBytes:inputMeta?.bytes??null,sourceRows:rows.length,sourceSha256:inputMeta?.sha256??null,
            modelIdentifier:wrap.querySelector('#f-model-id').value.trim()||null,
            configuration:{...cfg,time_column_in_source:sourceTimeColumn,time_unit_in_source:timeUnit,analysis_time_unit:'months',groups:cfg.groupCols,selected_horizon_months:cfg.horizon,training_reference_rows:reference?.length??null,training_reference_sha256:referenceMeta?.sha256??null},
          });
          const manifest={product:'GDC Lens',schema_version:'3.0',engine:'browser-local external survival audit',generated_at:new Date().toISOString(),run_manifest:runManifest,input:{source:inputMeta?.source||'unknown',bytes:inputMeta?.bytes??null,row_count:rows.length,sha256:inputMeta?.sha256??null,training_reference:referenceMeta?{...referenceMeta,row_count:reference.length}:null},configuration:{...cfg,time_column_in_source:sourceTimeColumn,time_unit_in_source:timeUnit,analysis_time_unit:'months',groups:cfg.groupCols,selected_horizon_months:cfg.horizon}};renderResults(results,report,conformal,density,featureShift,overallBins,manifest,calibrationLab,precisionPlan);status.textContent='Evaluation complete. Reports, calibration figures and reproducibility exports are ready.';requestAnimationFrame(()=>reveal(results));
        recordPortfolioResult({
          id:'fairness',route:'fairness',title:'External model subgroup audit',
          summary:{rows_analysed:rows.length,subgroup_results:report.groups?.length ?? null,estimable_subgroups:report.groups?.filter(group=>group.status==='METRICS_AVAILABLE').length ?? null,horizon_months:cfg.horizon,calibration_bins:overallBins.length,bootstrap_replicates:cfg.bootstrapReplicates,held_out_declared:cfg.heldOut,within_variable_contrasts:report.within_attribute_contrasts?.length ?? 0,subgroup_decision_curve_points:report.groups?.reduce((sum,group)=>sum+(group.decision_curve?.length||0),0) ?? 0,holm_adjusted_tests:report.within_attribute_contrasts?.reduce((sum,contrast)=>sum+Object.keys(contrast.holm_adjusted_p_values||{}).length,0) ?? 0},
          metrics:{conformal_available:Boolean(conformal),low_training_density_profiles:density?.low ?? null,unseen_training_categories:density?.unseen ?? null,max_additional_patients_planned:Math.max(0,...precisionPlan.groups.map(group=>group.additional_patients||0)),max_additional_centres_planned:Math.max(0,...precisionPlan.groups.map(group=>group.additional_centres||0))},
          evaluation_summary:{schema:'gdclens.evaluation_summary.v1',kind:'external_model_subgroup_audit',model_identifier:wrap.querySelector('#f-model-id').value.trim()||'External model identifier not supplied',population:'Locally uploaded external-prediction cohort ('+rows.length+' records)',endpoint:'Event by fixed horizon',horizon_months:cfg.horizon,validation_design:'Subgroup and intersectional evaluation; held-out-centre status is operator-declared',censoring_method:'IPCW within each subgroup under the stated independent-censoring assumption',estimates:{subgroup_comparisons:report.groups?.length??0,estimable_subgroups:report.groups?.filter(group=>group.status==='METRICS_AVAILABLE').length??0,within_variable_contrasts:report.within_attribute_contrasts?.length??0,decision_curve_points:report.groups?.reduce((sum,group)=>sum+(group.decision_curve?.length||0),0)??0,bootstrap_replicates:cfg.bootstrapReplicates}},
          evidence_type:'browser-local external model audit',
          run_manifest:runManifest,
          notes:['The held-out-centre flag is operator-declared and is not independently verified.','Missing subgroup values are retained as a separate Missing / not reported category.','Only aggregate run details are retained; patient-level and subgroup-row records are excluded.'],
        });}catch(e){status.textContent=String(e.message||e);}}}),
      h('p',{id:'fairness-status',class:'small ink2',role:'status',text:'No audit run yet.'})),
    section('fairness-reference','Optional training reference','CSV columns: age, T, N, ER, PR, HER2. Only use actual model-training reference data.',
      h('div',{class:'panel stack'},
        h('label',{class:'field'},h('span',{text:'Training-reference CSV'}),h('input',{id:'f-reference',type:'file',accept:'.csv,text/csv',onchange:async e=>{try{const f=e.target.files[0];if(f){const raw=await f.text();reference=parseCsv(raw);referenceMeta={bytes:f.size,sha256:await sha256Text(raw),source:'training-reference CSV'};status.textContent='Training reference loaded · '+fmt.int(reference.length)+' profiles.';}}catch(err){reference=null;status.textContent=String(err.message||err);}}})),
        h('p',{class:'small ink2',text:'The comparison is relative to the model-training reference supplied for this run.'}))),
    h('div',{id:'fairness-output'}),
    h('details',{class:'adv'},h('summary',{text:'Methodology and interpretation'}),h('div',{class:'stack'},
      h('p',{class:'small ink2',text:'Censored before the horizon is not a non-event. IPCW interpretation assumes independent censoring within each subgroup.'}),
      h('p',{class:'small ink2',text:'Centre-level intervals resample whole centres; interval estimation uses the configured minimum independent-centre count.'}),
      h('p',{class:'small ink2',text:'Split conformal estimates marginal coverage for a binary event-by-horizon target on known-status observations. It is not event-time or subgroup-conditional coverage.'}),
      h('p',{class:'small ink2',text:'Training-density scores are relative to the supplied training reference. The held-out-centre declaration is supplied by the operator and cannot be independently verified.'}))),
  );
  const load=wrap.querySelector('#fairness-load'),status=wrap.querySelector('#fairness-status'),results=wrap.querySelector('#fairness-output'),preflightHost=wrap.querySelector('#fairness-preflight');
  function refreshPreflight(){
    if(!rows){preflight=null;preflightHost.replaceChildren();return null;}
    const groupCols=wrap.querySelector('#f-groups').value.split(',').map(x=>x.trim()).filter(Boolean);
    preflight=sharedCsvPreflight(rows,{
      profile:'fairness',riskCol:wrap.querySelector('#f-risk').value.trim(),
      timeCol:wrap.querySelector('#f-time').value.trim(),eventCol:wrap.querySelector('#f-event').value.trim(),
      clusterCol:wrap.querySelector('#f-cluster').value.trim(),groupCols,timeUnit:wrap.querySelector('#f-unit').value,horizon:Number(wrap.querySelector('#f-horizon').value),
    });
    preflightHost.replaceChildren(preflightPanel(preflight,'fairness-shared-preflight'));
    return preflight;
  }
  function defaults(){const keys=Object.keys(rows[0]||{}),choose=(a,d)=>a.find(x=>keys.includes(x))||d;wrap.querySelector('#f-risk').value=choose(['risk_36m','risk','predicted_risk'],'risk_36m');const timeColumn=choose(['time_months','time_days','os_days','followup_days','time_years','os_years','followup_years','time'],'time_months');wrap.querySelector('#f-time').value=timeColumn;wrap.querySelector('#f-unit').value=/(days?|_d)$/i.test(timeColumn)?'days':/(years?|_y)$/i.test(timeColumn)?'years':'months';wrap.querySelector('#f-event').value=choose(['event','outcome'],'event');const suggested=['ER','age_band','stage','HER2','PR'].filter(x=>keys.includes(x)).slice(0,2);wrap.querySelector('#f-groups').value=suggested.join(', ')||keys.filter(x=>![choose(['risk_36m','risk','predicted_risk'],'risk_36m'),timeColumn,choose(['event','outcome'],'event')].includes(x)).slice(0,1).join(', ');wrap.querySelector('#f-cluster').value=choose(['site','centre','center','hospital'],'site');refreshPreflight();}
  root.append(wrap);
  for(const id of ['f-risk','f-time','f-unit','f-event','f-groups','f-cluster','f-horizon']){
    wrap.querySelector('#'+id).addEventListener('change',()=>refreshPreflight());
  }
  if(ctx?.params.get('demo'))ctx.onMounted(()=>runExample(false));
}
