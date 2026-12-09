import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseCsv } from '../src/lib/external-audit.js';
import fs from 'node:fs';

import {
  preflightResearchRows,
  ipcwThresholdAudit,
  aalenJohansenBrowser,
  causeSpecificCoxBrowser,
  focusedConformalBrowser,
  deterministicTransportStress,
  buildResearchReport,
  reportHtml,
} from '../src/lib/research.js';

function sample(n = 900, centres = 10, seed = 72) {
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const choose = values => values[Math.floor(random() * values.length)];
  const rows = [];
  for (let i = 0; i < n; i++) {
    const age = 30 + Math.floor(random() * 55);
    const er = choose(['pos', 'pos', 'pos', 'neg']);
    const stage = choose(['I', 'II', 'III']);
    const risk = Math.max(.02, Math.min(.9,
      .08 + .002 * (age - 40) + (stage === 'III' ? .18 : stage === 'II' ? .07 : 0) + (er === 'neg' ? .05 : 0)));
    const eventTime = -40 * Math.log(Math.max(.001, random())) / Math.max(.2, risk * 2);
    const censorTime = -75 * Math.log(Math.max(.001, random()));
    const time = Math.min(eventTime, censorTime);
    const event = eventTime <= censorTime ? 1 : 0;
    rows.push({
      patient_id: 'SYN-' + i,
      site: 'Centre-' + (i % centres),
      age, ER: er, stage, risk_36m: risk,
      time_months: time, event,
      cause: event ? choose(['breast_cancer', 'other_cause']) : '',
      p_event_observed: .65 + .3 * random(),
      lpb_10: 8, lpb_20: 14, lpb_30: 20,
    });
  }
  return rows;
}

test('preflight reports unit, horizon status, centres and duplicate rows', () => {
  const rows = [
    { patient_id: 'P1', site: 'A', time_months: 20, event: 1, risk_36m: .2 },
    { patient_id: 'P2', site: 'A', time_months: 12, event: 0, risk_36m: .3 },
    { patient_id: 'P3', site: 'B', time_months: 48, event: 0, risk_36m: .1 },
    { patient_id: 'P4', site: 'B', time_months: 40, event: 1, risk_36m: .4 },
  ];
  const result = preflightResearchRows(rows, { horizon: 36 });
  assert.equal(result.status, 'READY');
  assert.equal(result.time_unit, 'months');
  assert.equal(result.summary.events_by_horizon, 1);
  assert.equal(result.summary.known_horizon_status, 3);
  assert.equal(result.summary.early_censored, 1);
  assert.equal(result.summary.centres, 2);
  const duplicate = preflightResearchRows([rows[0], { ...rows[0] }]);
  assert.equal(duplicate.summary.exact_duplicate_rows, 1);
  assert.equal(duplicate.status, 'REVIEW');
});

test('preflight blocks ambiguous required columns and missing time units', () => {
  const ambiguous = preflightResearchRows([
    { time_months: 12, os_months: 14, event: 1 },
    { time_months: 24, os_months: 26, event: 0 },
  ]);
  assert.equal(ambiguous.status, 'BLOCKED');
  assert.ok(ambiguous.errors.some(x => x.includes('time column')));
  const unknown = preflightResearchRows([{ duration: 12, event: 1 }, { duration: 24, event: 0 }]);
  assert.equal(unknown.status, 'BLOCKED');
  assert.ok(unknown.errors.some(x => x.includes('unit is ambiguous')));
  const explicit = preflightResearchRows([{ duration: 12, event: 1 }, { duration: 24, event: 0 }],
    { timeCol: 'duration', timeUnit: 'months' });
  assert.equal(explicit.status, 'READY');
});

test('preflight validates event-observation propensities', () => {
  const invalid = preflightResearchRows([
    { time_months: 12, event: 1, p_event_observed: 0 },
    { time_months: 24, event: 0, p_event_observed: 1.2 },
  ]);
  assert.equal(invalid.status, 'BLOCKED');
  assert.ok(invalid.errors.some(x => x.includes('propensities lie outside (0,1]')));
});

test('IPCW subgroup audit reports distinct metrics, calibration and cluster uncertainty', () => {
  const result = ipcwThresholdAudit(sample(1200, 10), {
    riskCol: 'risk_36m',
    timeCol: 'time_months',
    eventCol: 'event',
    groupCols: ['ER', 'stage'],
    clusterCol: 'site',
    horizon: 36,
    threshold: .15,
    bootstrapReplicates: 40,
    seed: 9,
  });
  assert.ok(result.groups.length >= 4);
  const group = result.groups.find(x => x.status === 'ESTIMATED' && x.n > 100);
  assert.ok(group);
  assert.deepEqual(Object.keys(group.metrics).sort(),
    ['net_benefit', 'npv', 'ppv', 'sensitivity', 'specificity'].sort());
  assert.ok(group.support.known_horizon > 0);
  assert.equal(group.resampling_unit, 'whole centres');
  assert.ok(group.calibration);
  assert.ok(group.intervals_95.sensitivity);
});

test('Aalen–Johansen retains competing events in the risk set', () => {
  const rows = [
    { time_months: 1, cause: 'breast' },
    { time_months: 2, cause: 'other' },
    { time_months: 3, cause: '0' },
    { time_months: 4, cause: 'breast' },
  ];
  const result = aalenJohansenBrowser(rows, {
    timeCol: 'time_months',
    causeCol: 'cause',
    horizons: [1, 2, 4],
  });
  const at2 = result.cumulative_incidence_at_horizons['2'];
  assert.equal(at2.breast, .25);
  assert.equal(at2.other, .25);
  const last = result.timeline.at(-1);
  const totalIncidence = Object.values(last.cumulative_incidence).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(totalIncidence - (1 - last.event_free_survival)) < 1e-10);
  assert.equal(result.censored, 1);
});

test('focused general-right-censoring calibration selects the largest admissible tau', () => {
  const rows = [
    { time_months: 10, event: 1, p_event_observed: .5, lpb_10: 5, lpb_20: 15, lpb_30: 25 },
    { time_months: 20, event: 1, p_event_observed: .5, lpb_10: 5, lpb_20: 15, lpb_30: 25 },
    { time_months: 30, event: 1, p_event_observed: .8, lpb_10: 5, lpb_20: 15, lpb_30: 25 },
    { time_months: 40, event: 0, p_event_observed: .8, lpb_10: 5, lpb_20: 15, lpb_30: 25 },
    { time_months: 50, event: 1, p_event_observed: .4, lpb_10: 5, lpb_20: 15, lpb_30: 25 },
    { time_months: 60, event: 0, p_event_observed: .4, lpb_10: 5, lpb_20: 15, lpb_30: 25 },
  ];
  const result = focusedConformalBrowser(rows, {
    timeCol: 'time_months',
    eventCol: 'event',
    propensityCol: 'p_event_observed',
    candidateColumns: ['lpb_10', 'lpb_20', 'lpb_30'],
    alpha: .5,
  });
  assert.equal(result.status, 'CALIBRATED');
  assert.equal(result.selected_tau, 20);
  assert.equal(result.n_observed_events, 4);
  assert.ok(result.weight_effective_sample_size > 0);
  assert.ok(result.validity_interpretation.includes('not itself an independently computed finite-sample'));
});

test('transport stress is deterministic and labels small Monte Carlo runs', () => {
  const options = { n: 40, replicates: 2, horizon: 36, seed: 20261210 };
  const first = deterministicTransportStress(options);
  const second = deterministicTransportStress(options);
  assert.deepEqual(first, second);
  assert.equal(first.scenarios.length, 8);
  assert.ok(first.warnings.some(x => x.includes('N_BELOW_100')));
  assert.ok(first.warnings.some(x => x.includes('FEWER_THAN_50')));
  const missing = first.scenarios.find(x => x.scenario === 'missingness shift');
  const baseline = first.scenarios.find(x => x.scenario === 'baseline');
  assert.ok(missing.summary.feature_missingness_fraction.mean > 0);
  assert.equal(baseline.summary.feature_missingness_fraction.mean, 0);
});

test('research report is versioned and excludes patient-level rows and identifiers', () => {
  const rows = [
    { patient_id: 'PRIVATE-PERSON-1', site: 'A', time_months: 12, event: 1, risk_36m: .2 },
    { patient_id: 'PRIVATE-PERSON-2', site: 'B', time_months: 48, event: 0, risk_36m: .1 },
  ];
  const preflight = preflightResearchRows(rows);
  const report = buildResearchReport({
    preflight,
    provenance: { schema: 'gdclens.provenance.v2', input: { sha256: 'a'.repeat(64) } },
    configuration: { horizon_months: 36 },
  });
  const serialized = JSON.stringify(report);
  assert.equal(report.schema, 'gdclens.research_report.v3');
  assert.equal(report.privacy.patient_rows_exported, false);
  assert.ok(!serialized.includes('PRIVATE-PERSON'));
  assert.ok(report.metric_definitions.competing_risks);
  assert.ok(reportHtml(report).includes('gdclens.research_report.v3'));
  assert.ok(reportHtml(report).includes('GDC Lens Research Report'));
});

test('browser cause-specific Cox separates event causes and estimates covariate hazard ratios', () => {
  let state=20261210;
  const random=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
  const rows=[];
  for(let i=0;i<1800;i++){
    const x=-1+2*random();
    const h1=.012*Math.exp(.55*x),h2=.008*Math.exp(-.25*x);
    const e1=-Math.log(Math.max(.0001,random()))/h1;
    const e2=-Math.log(Math.max(.0001,random()))/h2;
    const censor=-Math.log(Math.max(.0001,random()))/0.012;
    const time=Math.min(e1,e2,censor);
    const event=e1<=e2&&e1<=censor?1:e2<e1&&e2<=censor?1:0;
    const cause=event?(e1<e2?'breast':'other'):'';
    rows.push({time_months:time,event,cause,x,site:'C'+(i%10)});
  }
  const result=causeSpecificCoxBrowser(rows,{timeCol:'time_months',eventCol:'event',causeCol:'cause',covariateCols:['x']});
  assert.equal(result.method,'Cause-specific Cox proportional hazards (Breslow ties)');
  assert.deepEqual(result.results.map(x=>x.cause),['breast','other']);
  assert.ok(result.results.every(x=>x.cause_events>=2));
  const breast=result.results.find(x=>x.cause==='breast').coefficients[0];
  const other=result.results.find(x=>x.cause==='other').coefficients[0];
  assert.ok(breast.hazard_ratio>1,'positive effect for breast-cancer cause');
  assert.ok(other.hazard_ratio<1,'negative effect for competing cause');
  assert.ok(Number.isFinite(breast.hr_95_lower)&&Number.isFinite(breast.hr_95_upper));
  assert.ok(result.interpretation.some(x=>x.includes('not a Fine-Gray')));
});

test('cause-specific Cox rejects censoring codes incorrectly placed in event-cause rows', () => {
  assert.throws(()=>causeSpecificCoxBrowser([
    {time:10,event:1,cause:'0',x:1},
    {time:20,event:0,cause:'',x:2},
  ],{timeCol:'time',eventCol:'event',causeCol:'cause',covariateCols:['x']}),/censoring tokens are not causes/);
});

test('cause-specific Cox rejects missing event causes and nonnumeric covariates', () => {
  assert.throws(()=>causeSpecificCoxBrowser([
    {time:10,event:1,cause:'',x:1},
    {time:20,event:0,cause:'',x:2},
  ],{timeCol:'time',eventCol:'event',causeCol:'cause',covariateCols:['x']}),/non-empty event-cause label/);
  assert.throws(()=>causeSpecificCoxBrowser([
    {time:10,event:1,cause:'breast',x:'high'},
    {time:20,event:0,cause:'',x:'low'},
  ],{timeCol:'time',eventCol:'event',causeCol:'cause',covariateCols:['x']}),/must be numeric/);
});


test('browser cause-specific Cox matches the shared Python parity fixture', () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('../../tests/fixtures/cause_specific_cox_parity.json', import.meta.url), 'utf8'));
  const result = causeSpecificCoxBrowser(fixture.rows, {
    timeCol: 'time_months', eventCol: 'event', causeCol: 'cause', covariateCols: ['x','z'],
  });
  for (const [cause, expected] of Object.entries(fixture.expected)) {
    const fitted = result.results.find(item => item.cause === cause);
    assert.equal(fitted.status, 'FITTED');
    assert.equal(fitted.cause_events, expected.n_events);
    assert.ok(Math.abs(fitted.log_likelihood - expected.log_likelihood) < 1e-6);
    fitted.coefficients.forEach((coefficient,index) => {
      assert.ok(Math.abs(coefficient.log_hazard_ratio - expected.log_hazard_ratio[index]) < 1e-6);
      assert.ok(Math.abs(coefficient.hazard_ratio - expected.hazard_ratio[index]) < 1e-6);
      assert.ok(Math.abs(coefficient.standard_error - expected.standard_error[index]) < 1e-6);
    });
  }
});

test('browser cause-specific Cox matches the shared 700-row Python parity fixture', () => {
  const csv = fs.readFileSync(new URL('../../tests/fixtures/cause_specific_cox_parity.csv', import.meta.url), 'utf8');
  const rows = parseCsv(csv);
  const report = causeSpecificCoxBrowser(rows, {
    timeCol: 'time_months', eventCol: 'status', causeCol: 'status', covariateCols: ['x'],
  });
  assert.deepEqual(report.results.map(result => result.cause), ['breast', 'other']);
  const breast = report.results.find(result => result.cause === 'breast');
  const other = report.results.find(result => result.cause === 'other');
  assert.equal(breast.cause_events, 318);
  assert.equal(other.cause_events, 228);
  assert.ok(Math.abs(breast.coefficients[0].log_hazard_ratio - 0.387322600788) < 2e-6);
  assert.ok(Math.abs(other.coefficients[0].log_hazard_ratio - (-0.297420854861)) < 2e-6);
  assert.ok(Math.abs(breast.coefficients[0].standard_error - 0.050565531337) < 2e-6);
  assert.ok(Math.abs(other.coefficients[0].standard_error - 0.061654847798) < 2e-6);
});
